import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, StyleSheet, Text } from 'react-native';
import { useFieldLabels } from '../components';
import { useTheme } from '../theme';
import { typeScale } from '../theme-tokens';
import { closeNoteView, linkUserOperation, sanitizeNote, saveNote } from '../wallet/notes';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { t, tx } from '../i18n/index';
import { TextField, type TextFieldLook } from '../ui/TextField';

/**
 * Props for the ScrollView of every view that shows a TransactionNoteField
 * (Send, Swap, Staking and Sessions success views, the WalletConnect sent
 * view). React Native's default keyboardShouldPersistTaps ('never')
 * dismisses the keyboard on a tap outside the focused field and the tap
 * does not reach the button, so Done needed two taps while typing a note
 * (finding F6). With 'handled' a tap on a button reaches it; a tap on empty
 * space still dismisses the keyboard.
 */
export const NOTE_VIEW_SCROLL_PROPS = { keyboardShouldPersistTaps: 'handled' } as const;

/**
 * Done on a view with a note field: dismiss the keyboard, then close — one
 * tap (notes.ts closeNoteView). Called inside the button's handler.
 */
export function dismissKeyboardThenClose(close: () => void): void {
  closeNoteView(() => Keyboard.dismiss(), close);
}

/**
 * "Note (private, this phone only)" on the success screens (feature 87,
 * wallet/notes.ts): Send (both success views), Swap (both success views),
 * Sessions (the progress view after an install, a revoke, a test operation
 * or a recurring payment), the WalletConnect sent view, Staking (both
 * success views), Bridge (the sent view), the wallet handle's sent view and
 * the Solana token send's sent view.
 *
 * Saved when the field loses focus, on the keyboard's Done and when the
 * screen goes away; an unchanged text is not saved again. The view around
 * it spreads NOTE_VIEW_SCROLL_PROPS on its ScrollView and wraps its closing
 * button's handler in dismissKeyboardThenClose, so one tap on Done saves and
 * closes. A smart-account
 * note is saved against the UserOperation hash until the bundle
 * transaction's hash arrives, then moved to it (linkUserOperation), so
 * Activity — which lists the bundle transaction — shows it.
 *
 * Moved unchanged from SendScreen.tsx (where it was SuccessNoteField) so
 * the other success views share one implementation; only the style sheet is
 * now this file's own, with the same values as SendScreen's label, input and
 * hint styles.
 */
export function TransactionNoteField({
  network,
  txid,
  userOpHash,
}: {
  /** CAIP-2 id of the network the transaction is on. */
  network: string;
  txid: string | null;
  userOpHash: string | null;
}) {
  useI18n();
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const [text, setText] = useState('');
  const [status, setStatus] = useState<{ kind: 'idle' | 'saved' } | { kind: 'error'; message: string }>({
    kind: 'idle',
  });
  const [savedCount, setSavedCount] = useState(0);
  // What is stored now (cleaned), and the latest inputs for the save on unmount.
  const stored = useRef('');
  const latest = useRef({ text, network, txid, userOpHash });
  useEffect(() => {
    latest.current = { text, network, txid, userOpHash };
  });

  const save = useCallback((onDone?: (outcome: { ok: true } | { ok: false; message: string }) => void) => {
    const { text: value, network: net, txid: tx, userOpHash: op } = latest.current;
    const clean = sanitizeNote(value);
    if (!clean.ok) {
      onDone?.({ ok: false, message: clean.error });
      return;
    }
    if (clean.note === stored.current) return;
    const previous = stored.current;
    stored.current = clean.note;
    saveNote(net, { txid: tx, userOpHash: op }, value).then(
      () => onDone?.({ ok: true }),
      (e: unknown) => {
        stored.current = previous;
        onDone?.({ ok: false, message: e instanceof Error ? e.message : String(e) });
      },
    );
  }, []);
  const saveWithStatus = () =>
    save((outcome) => {
      if (outcome.ok) {
        setStatus({ kind: 'saved' });
        setSavedCount((n) => n + 1);
      } else {
        setStatus({ kind: 'error', message: outcome.message });
      }
    });
  // The screen is left (Done, back): save what was typed.
  useEffect(() => () => save(), [save]);
  // The bundle transaction's hash arrived after a note was saved under the
  // UserOperation hash: move the note to the transaction id.
  useEffect(() => {
    if (!txid || !userOpHash || savedCount === 0) return;
    linkUserOperation(network, userOpHash, txid).catch(() => undefined);
  }, [network, txid, userOpHash, savedCount]);

  return (
    <>
      <TextField
        look={FIELD_LOOK}
        theme={theme}
        field={fieldLabel('note', 'Note (private, this phone only)')}
        value={text}
        onChangeText={(value) => {
          setText(value);
          if (status.kind !== 'idle') setStatus({ kind: 'idle' });
        }}
        onBlur={saveWithStatus}
        onSubmitEditing={saveWithStatus}
        returnKeyType="done"
        submitBehavior="blurAndSubmit"
        placeholder={tx('For example: rent for October')}
        placeholderTextColor={theme.textMuted}
      >
        <T>Note (private, this phone only)</T>
      </TextField>
      {status.kind === 'saved' ? (
        <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: theme.success }]}>
          <T>Note saved.</T>
        </Text>
      ) : null}
      {status.kind === 'error' ? (
        <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: theme.danger }]}>
          {status.message}
        </Text>
      ) : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>{t('activity.note.privacy')}</Text>
    </>
  );
}

// The same values as SendScreen's label, input and hint styles, where this
// field used to live.
const styles = StyleSheet.create({
  label: {
    fontSize: typeScale.footnote.fontSize,
    fontWeight: '600',
    marginTop: 4,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 12,
    paddingHorizontal: 14,
    fontSize: typeScale.body.fontSize,
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
});

/**
 * The look of this file's text fields (src/ui/TextField.tsx): the label and
 * input styles of the stylesheet above, the input filled with the card colour.
 */
const FIELD_LOOK: TextFieldLook = { label: styles.label, input: styles.input, fill: 'card' };

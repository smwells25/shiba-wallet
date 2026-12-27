import React, { useState } from 'react';
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Button, WarningBox, useFieldLabels } from '../components';
import { contactRowSpokenLabel } from '../a11y';
import { useTheme } from '../theme';
import { useI18n } from '../i18n/useI18n';
import {
  LookalikeContactError,
  MAX_CONTACT_NAME_LENGTH,
  addContact,
  lookalikeWarning,
  type Contact,
  type RecipientContactMatch,
} from '../wallet/contacts';
import { tx } from '../i18n/index';
import { T } from '../i18n/T';
import { typeScale } from '../theme-tokens';
import { Screen } from '../ui/Screen';
import type { ScreenLayout } from '../ui/screen-style';
import { TextField, type TextFieldLook } from '../ui/TextField';

/**
 * Shared contact UI for the send flow (phase 6 item 4). The anti-poisoning
 * presentation rules from ../wallet/contacts.ts are enforced here: a
 * matched contact is always rendered as its name TOGETHER with the full
 * address, and a look-alike match is only ever rendered as a warning.
 */

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

/**
 * The recipient's contact status: the name plus the full address for an
 * exact match, the look-alike warning for a near miss, nothing otherwise.
 */
export function RecipientContactNotice({
  match,
  address,
}: {
  match: RecipientContactMatch;
  /** The full recipient address being sent to (always rendered in full). */
  address: string;
}) {
  const theme = useTheme();
  // Re-rendered on a language change; the label comes from the table (pass p28-emu2).
  const { t } = useI18n();
  if (match.kind === 'lookalike') {
    return <WarningBox>{lookalikeWarning(match.contacts)}</WarningBox>;
  }
  if (match.kind !== 'exact') return null;
  return (
    <View style={[styles.contactBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <Text accessibilityLabel={t('contacts.saved')} style={[styles.contactLabel, { color: theme.textMuted }]}>{t('contacts.saved')}</Text>
      <Text style={[styles.contactName, { color: theme.text }]}>{match.contact.name}</Text>
      <Text selectable style={[styles.address, { color: theme.text }]}>
        {address}
      </Text>
    </View>
  );
}

/** Modal list of the active network's contacts; picking fills the recipient. */
export function ContactPicker({
  visible,
  contacts,
  networkLabel,
  onPick,
  onClose,
  onManage,
}: {
  visible: boolean;
  contacts: readonly Contact[];
  networkLabel: string;
  onPick: (contact: Contact) => void;
  onClose: () => void;
  /** Opens the Contacts management screen (omitted: no link shown). */
  onManage?: () => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={[styles.modal, { backgroundColor: theme.background }]}>
        <Text accessibilityRole="header" style={[styles.modalTitle, { color: theme.text }]}>{t('contacts.picker.title', { network: networkLabel })}</Text>
        <Screen layout={LIST}>
          {contacts.length === 0 ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              {t('contacts.picker.none', { network: networkLabel })}
            </Text>
          ) : (
            contacts.map((contact) => (
              <Pressable
                key={contact.address}
                accessibilityRole="button"
                // The row shows the full address; a screen reader hears the
                // name and the short form, "Burn, 0x0000…dEaD", as on the
                // multisig rows (pass p21a: TalkBack read all 42 characters).
                // The recipient is still spoken in full on the confirm screen
                // (RecipientContactNotice), where it is checked.
                accessibilityLabel={contactRowSpokenLabel(contact)}
                accessibilityHint="Uses this contact's address as the recipient"
                onPress={() => onPick(contact)}
                style={({ pressed }) => [
                  styles.contactBox,
                  {
                    backgroundColor: theme.card,
                    borderColor: theme.border,
                    opacity: pressed ? 0.7 : 1,
                  },
                ]}
              >
                <Text style={[styles.contactName, { color: theme.text }]}>{contact.name}</Text>
                <Text style={[styles.address, { color: theme.textMuted }]}>{contact.address}</Text>
              </Pressable>
            ))
          )}
        </Screen>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>The picked address is checked exactly like a typed one. Compare the
          full address on the next screens before you send.</T>
        </Text>
        {onManage ? <Button title="Manage contacts" variant="secondary" onPress={onManage} /> : null}
        <Button title="Close" variant="secondary" onPress={onClose} />
      </View>
    </Modal>
  );
}

/**
 * Unobtrusive "Save as contact" link that expands into an inline name
 * field (Alert.prompt is iOS-only, so the entry is inline). The address is
 * validated again by addContact; a look-alike of an existing contact asks
 * for explicit confirmation before it is saved.
 */
export function SaveContactInline({
  networkId,
  address,
  onSaved,
}: {
  networkId: string;
  address: string;
  onSaved: (contact: Contact) => void;
}) {
  const theme = useTheme();
  useI18n();
  const fieldLabel = useFieldLabels();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (acknowledgeLookalike = false) => {
    setBusy(true);
    setError(null);
    try {
      const contact = await addContact(networkId, name, address, { acknowledgeLookalike });
      setOpen(false);
      setName('');
      onSaved(contact);
    } catch (e) {
      if (e instanceof LookalikeContactError) {
        Alert.alert(tx('Similar to an existing contact'), e.message, [
          { text: tx('Cancel'), style: 'cancel' },
          { text: tx('Save anyway'), style: 'destructive', onPress: () => void save(true) },
        ]);
      } else {
        setError(e instanceof Error ? e.message : tx('Could not save this contact.'));
      }
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={styles.link}>
        <Text style={[styles.linkText, { color: theme.accent }]}><T>Save as contact</T></Text>
      </Pressable>
    );
  }
  return (
    <View style={[styles.contactBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <Text accessibilityLabel={tx('Save as contact')} style={[styles.contactLabel, { color: theme.textMuted }]}><T>Save as contact</T></Text>
      <Text selectable style={[styles.address, { color: theme.text }]}>
        {address}
      </Text>
      <TextField
        look={FIELD_LOOK}
        theme={theme}
        field={fieldLabel('contact-name', 'Contact name')}
        value={name}
        onChangeText={(t) => {
          setName(t);
          setError(null);
        }}
        placeholder={tx('For example Alice')}
        placeholderTextColor={theme.textMuted}
        autoCorrect={false}
        maxLength={MAX_CONTACT_NAME_LENGTH * 2}
      >
        {fieldLabel('contact-name', 'Contact name').text}
      </TextField>
      {error ? <Text style={[styles.hint, { color: theme.danger }]}>{error}</Text> : null}
      <View style={styles.buttonRow}>
        <Button
          title="Save"
          onPress={() => void save()}
          disabled={busy || name.trim() === ''}
          style={styles.flexButton}
        />
        <Button
          title="Cancel"
          variant="secondary"
          onPress={() => {
            setOpen(false);
            setName('');
            setError(null);
          }}
          style={styles.flexButton}
        />
      </View>
    </View>
  );
}

const LIST: ScreenLayout = { gap: 10 };

const styles = StyleSheet.create({
  contactBox: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  contactLabel: {
    fontSize: typeScale.caption.fontSize,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  contactName: {
    fontSize: typeScale.headline.fontSize,
    fontWeight: typeScale.headline.fontWeight,
  },
  address: {
    fontFamily: mono,
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  modal: {
    flex: 1,
    padding: 24,
    paddingTop: 64,
    gap: 16,
  },
  modalTitle: {
    fontSize: typeScale.title2.fontSize,
    fontWeight: typeScale.title2.fontWeight,
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  link: {
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  linkText: {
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
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  flexButton: {
    flex: 1,
  },
});

/**
 * The look of this file's text fields (src/ui/TextField.tsx): the label and
 * input styles of the stylesheet above, the input filled with the background colour.
 */
const FIELD_LOOK: TextFieldLook = { label: styles.hint, input: styles.input, fill: 'background' };

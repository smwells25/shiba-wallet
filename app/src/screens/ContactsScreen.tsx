import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation';
import { Button, WarningBox, screenStyle, useFieldLabels } from '../components';
import { spokenShortAddress } from '../a11y';
import { QrScanner } from '../components/QrScanner';
import { resolveActiveNetworks } from '../config/defaults';
import { useTheme } from '../theme';
import { usePrefs } from '../wallet/PrefsContext';
import { extractScannedAddress } from '../wallet/scan';
import { contactScanRationale } from '../i18n/article';
import { T } from '../i18n/T';
import { t, tx } from '../i18n/index';
import { useI18n } from '../i18n/useI18n';
import {
  LookalikeContactError,
  MAX_CONTACT_NAME_LENGTH,
  addContact,
  deleteContact,
  loadContacts,
  renameContact,
  resetContacts,
  validateContactAddress,
  type Contact,
} from '../wallet/contacts';
import { layout, radius, space, typeScale } from '../theme-tokens';
import { Screen } from '../ui/Screen';
import { Card } from '../ui/Card';
import type { ScreenLayout } from '../ui/screen-style';
import type { CardLayout } from '../ui/card-style';
import { TextField, type FieldInput, type TextFieldLook } from '../ui/TextField';

type Props = NativeStackScreenProps<RootStackParamList, 'Contacts'>;

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

/** One chain section: the slot id (for scanning) and the ACTIVE network. */
interface NetworkSection {
  slot: string;
  networkId: string;
  label: string;
  contacts: Contact[];
}

/**
 * Contacts management (phase 6 item 4): the saved contacts of every
 * ACTIVE network (the Ethereum section is Sepolia while test mode is on,
 * and shows only Sepolia contacts), plus add / rename / delete. Every
 * address is validated by the same engine-backed path the send screen
 * uses before anything is saved (see ../wallet/contacts.ts). Addresses
 * are always shown in full: a contact list that showed names or shortened
 * addresses alone would invite exactly the look-alike confusion that
 * address poisoning relies on.
 */
export function ContactsScreen(_props: Props) {
  useI18n();
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const { sepolia, testNetwork, evmChain } = usePrefs();
  const networks = useMemo(() => resolveActiveNetworks(testNetwork), [testNetwork]);

  const [sections, setSections] = useState<NetworkSection[]>([]);
  const [corrupt, setCorrupt] = useState(false);
  const [unreadable, setUnreadable] = useState(false);

  // Add form.
  const [addSlot, setAddSlot] = useState<string>(networks[0]?.slot ?? '');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  /** The address input, which the name field's "next" key moves to. */
  const addressInput = useRef<FieldInput>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  // Inline rename: the address of the contact being renamed.
  const [renaming, setRenaming] = useState<{ networkId: string; address: string } | null>(null);
  const [renameText, setRenameText] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

  const reload = useCallback(() => {
    let cancelled = false;
    Promise.all(
      networks.map(async ({ slot, network }) => ({
        slot,
        networkId: network.chainId,
        label: network.label,
        load: await loadContacts(network.chainId),
      })),
    ).then(
      (loaded) => {
        if (cancelled) return;
        setSections(
          loaded.map(({ slot, networkId, label, load }) => ({
            slot,
            networkId,
            label,
            contacts: load.contacts,
          })),
        );
        setCorrupt(loaded.some((l) => l.load.corrupt));
        setUnreadable(loaded.some((l) => l.load.unreadable));
      },
      () => {
        if (!cancelled) setSections([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [networks]);

  useEffect(reload, [reload]);

  const addNetwork = networks.find((n) => n.slot === addSlot) ?? networks[0];
  const addNetworkId = addNetwork?.network.chainId ?? '';
  const addressCheck = address.trim() ? validateContactAddress(addNetworkId, address) : null;

  const resetAddForm = () => {
    setName('');
    setAddress('');
    setAddError(null);
  };

  const onAdd = async (acknowledgeLookalike = false) => {
    if (!addNetwork) return;
    setBusy(true);
    setAddError(null);
    try {
      await addContact(addNetworkId, name, address, { acknowledgeLookalike });
      resetAddForm();
      reload();
    } catch (e) {
      if (e instanceof LookalikeContactError) {
        Alert.alert(tx('Similar to an existing contact'), e.message, [
          { text: tx('Cancel'), style: 'cancel' },
          { text: tx('Save anyway'), style: 'destructive', onPress: () => void onAdd(true) },
        ]);
      } else {
        setAddError(e instanceof Error ? e.message : tx('Could not save this contact.'));
      }
    } finally {
      setBusy(false);
    }
  };

  const onRenameSave = async () => {
    if (!renaming) return;
    setRenameError(null);
    try {
      await renameContact(renaming.networkId, renaming.address, renameText);
      setRenaming(null);
      setRenameText('');
      reload();
    } catch (e) {
      setRenameError(e instanceof Error ? e.message : tx('Could not rename this contact.'));
    }
  };

  const onDelete = (contact: Contact) => {
    Alert.alert(
      t('contacts.delete.title', { name: contact.name }),
      `${contact.address}\n\n${tx('This only removes the saved name from this app. Nothing on the blockchain changes.')}`,
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Delete'),
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteContact(contact.networkId, contact.address);
            } catch (e) {
              Alert.alert(tx('Not deleted'), e instanceof Error ? e.message : tx('Could not delete.'));
            }
            reload();
          },
        },
      ],
    );
  };

  const onReset = () => {
    Alert.alert(
      tx('Reset contacts?'),
      tx('The saved contacts could not be read. Resetting replaces them with an empty list on every network. This cannot be undone.'),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Reset'),
          style: 'destructive',
          onPress: async () => {
            await resetContacts();
            reload();
          },
        },
      ],
    );
  };

  const inputStyle = [
    styles.input,
    { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card },
  ];

  return (
    <Screen
      style={screenStyle(theme)}
      layout={CONTENT}
      keyboardShouldPersistTaps="handled"
      // iOS: the focused field of the add form is scrolled above the keyboard
      // and Save contact stays one drag away (see ImportKeyScreen.tsx; seen in
      // the iOS Simulator, pass p29-B). Android ignores the prop.
      automaticallyAdjustKeyboardInsets
    >
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        <T>Named addresses for sending. A contact name is shown only when a
        recipient matches a saved address exactly, and always together with
        the full address. Addresses that merely look similar to a contact
        get a warning instead — a common scam sends you tiny amounts from a
        look-alike address, hoping you copy it later.</T>
        {sepolia ? ` ${t('contacts.intro.testMode', { mode: evmChain.modeLabel, network: evmChain.label })}` : ''}
      </Text>

      {unreadable ? (
        <View style={styles.section}>
          <WarningBox>
            Your saved contacts could not be read (the stored data is damaged
            or from a newer app version). Nothing is shown and nothing will be
            overwritten until you reset the list.
          </WarningBox>
          <Button title="Reset contacts" variant="destructive" onPress={onReset} />
        </View>
      ) : corrupt ? (
        <WarningBox>
          Some saved contacts failed validation and are hidden. They will not
          be used to label any address.
        </WarningBox>
      ) : null}

      {sections.map((section) => (
        <View key={section.networkId} style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{section.label}</Text>
          {section.contacts.length === 0 ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>No contacts.</T></Text>
          ) : (
            section.contacts.map((contact) => {
              const isRenaming =
                renaming?.networkId === contact.networkId && renaming.address === contact.address;
              return (
                <Card
                  key={contact.address}
                  layout={CARD}
                  style={{ backgroundColor: theme.card, borderColor: theme.border }}
                >
                  {isRenaming ? (
                    <>
                      <TextField
                        look={ON_BACKGROUND_FIELD_LOOK}
                        theme={theme}
                        field={fieldLabel(`rename-${contact.address}`, `New name for ${contact.name}`)}
                        value={renameText}
                        onChangeText={(t) => {
                          setRenameText(t);
                          setRenameError(null);
                        }}
                        autoCorrect={false}
                        maxLength={MAX_CONTACT_NAME_LENGTH * 2}
                      >
                        {fieldLabel(`rename-${contact.address}`, `New name for ${contact.name}`).text}
                      </TextField>
                      {renameError ? (
                        <Text style={[styles.error, { color: theme.danger }]}>{renameError}</Text>
                      ) : null}
                    </>
                  ) : (
                    <Text style={[styles.contactName, { color: theme.text }]}>{contact.name}</Text>
                  )}
                  <Text
                    selectable
                    accessibilityLabel={spokenShortAddress(contact.address)}
                    style={[styles.address, { color: theme.textMuted }]}
                  >
                    {contact.address}
                  </Text>
                  <View style={styles.buttonRow}>
                    {isRenaming ? (
                      <>
                        <Button
                          title="Save"
                          accessibilityLabel={t('contacts.rename.saveLabel', { name: contact.name })}
                          onPress={() => void onRenameSave()}
                          style={styles.smallButton}
                        />
                        <Button
                          title="Cancel"
                          accessibilityLabel={t('contacts.rename.cancelLabel', { name: contact.name })}
                          variant="secondary"
                          onPress={() => {
                            setRenaming(null);
                            setRenameError(null);
                          }}
                          style={styles.smallButton}
                        />
                      </>
                    ) : (
                      <>
                        <Button
                          title="Rename"
                          accessibilityLabel={t('contacts.rename.buttonLabel', { name: contact.name })}
                          variant="secondary"
                          disabled={unreadable}
                          onPress={() => {
                            setRenaming({ networkId: contact.networkId, address: contact.address });
                            setRenameText(contact.name);
                            setRenameError(null);
                          }}
                          style={styles.smallButton}
                        />
                        <Button
                          title="Delete"
                          accessibilityLabel={t('contacts.delete.buttonLabel', { name: contact.name })}
                          variant="destructive"
                          disabled={unreadable}
                          onPress={() => onDelete(contact)}
                          style={styles.smallButton}
                        />
                      </>
                    )}
                  </View>
                </Card>
              );
            })
          )}
        </View>
      ))}

      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Add a contact</T></Text>
        <View style={styles.chainRow}>
          {networks.map(({ slot, network }) => (
            <Button
              key={slot}
              title={slot === addSlot ? `✓ ${network.label}` : network.label}
              selected={slot === addSlot}
              variant={slot === addSlot ? 'primary' : 'secondary'}
              onPress={() => {
                setAddSlot(slot);
                setAddError(null);
              }}
              style={styles.chainButton}
            />
          ))}
        </View>
        <TextField
          look={ON_CARD_FIELD_LOOK}
          theme={theme}
          field={fieldLabel('contact-name', 'Contact name')}
          value={name}
          onChangeText={(t) => {
            setName(t);
            setAddError(null);
          }}
          placeholder={tx('For example Alice')}
          placeholderTextColor={theme.textMuted}
          autoCorrect={false}
          maxLength={MAX_CONTACT_NAME_LENGTH * 2}
          returnKeyType="next"
          submitBehavior="submit"
          onSubmitEditing={() => addressInput.current?.focus()}
        >
          {fieldLabel('contact-name', 'Contact name').text}
        </TextField>
        <Text {...fieldLabel('contact-address', t('send.aa.addressLabel', { label: addNetwork?.network.label ?? '' })).label} style={[styles.hint, { color: theme.textMuted }]}>
          {fieldLabel('contact-address', t('send.aa.addressLabel', { label: addNetwork?.network.label ?? '' })).text}
        </Text>
        <View style={styles.addressRow}>
          <TextInput
            ref={addressInput}
            {...fieldLabel('contact-address', t('send.aa.addressLabel', { label: addNetwork?.network.label ?? '' })).input}
            returnKeyType="done"
            value={address}
            onChangeText={(t) => {
              setAddress(t);
              setAddError(null);
            }}
            placeholder={tx('Paste or type the address')}
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={[...inputStyle, styles.flex]}
          />
          <Button
            title="Scan"
            accessibilityLabel={t('contacts.scan.label', { network: addNetwork?.network.label ?? '' })}
            variant="secondary"
            onPress={() => setScannerOpen(true)}
            style={styles.smallButton}
          />
        </View>
        <QrScanner
          visible={scannerOpen}
          rationale={contactScanRationale(addNetwork?.network.label ?? '')}
          onScanned={(data) => {
            setScannerOpen(false);
            // Same conservative extraction as the send screen: only the
            // chosen chain's own URI scheme is stripped, and the result
            // is validated like typed input before anything is saved.
            setAddress(extractScannedAddress(addSlot, data));
            setAddError(null);
          }}
          onClose={() => setScannerOpen(false)}
        />
        {addressCheck && !addressCheck.ok ? (
          <Text style={[styles.error, { color: theme.danger }]}>{addressCheck.error}</Text>
        ) : null}
        {addressCheck?.ok && addressCheck.address !== address.trim() ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {t('contacts.add.savedAs', { address: addressCheck.address })}
          </Text>
        ) : null}
        {addError ? <Text style={[styles.error, { color: theme.danger }]}>{addError}</Text> : null}
        <Button
          title="Save contact"
          onPress={() => void onAdd()}
          disabled={busy || unreadable || name.trim() === '' || !addressCheck?.ok}
        />
      </View>
    </Screen>
  );
}

const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: space.xl };
const CARD: CardLayout = { borderRadius: radius.lg, padding: 14, gap: layout.cardGap };

const styles = StyleSheet.create({
  section: {
    gap: 10,
  },
  sectionTitle: {
    fontSize: typeScale.title3.fontSize,
    fontWeight: typeScale.title3.fontWeight,
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  error: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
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
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
  },
  smallButton: {
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  chainRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chainButton: {
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  addressRow: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
  flex: {
    flex: 1,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: typeScale.body.fontSize,
  },
});

/**
 * The looks of this file's text fields (src/ui/TextField.tsx): the label and
 * input styles of the stylesheet above and the colour the input is filled
 * with, which differs between its forms.
 */
const ON_BACKGROUND_FIELD_LOOK: TextFieldLook = { label: styles.hint, input: styles.input, fill: 'background' };
const ON_CARD_FIELD_LOOK: TextFieldLook = { label: styles.hint, input: styles.input, fill: 'card' };


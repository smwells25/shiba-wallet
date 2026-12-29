// The rows that several requests on the connected-app approval sheet draw:
// the label-and-value row (Field), the rows of one call, the signing
// account's rows, the smart account's signing note and the passkey choice.

import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from '../../components';
import type { EvmChainProfile } from '../../config/evm-chain';
import type { Theme } from '../../theme';
import { spokenRowLabel } from '../../a11y';
import { formatUnits } from '../../wallet/balances';
import type { WcSmartBinding, WcTxParams } from '../../wallet/walletconnect';
import { passkeyRecordForAccount } from '../../wallet/passkeys';
import { passkeyGateNow } from '../../wallet/passkey-native';
import { localize, t, tx } from '../../i18n/index';
import { T } from '../../i18n/T';
import { DetailRow, type DetailRowLook } from '../../ui/DetailRow';
import { monoValueStyle } from '../../ui/detail-row-looks';
import { styles } from './styles';
import type { MessageSigner } from '../../wallet/wc-approval';

/** To / amount / calldata rows for one call. */
export function TxFields({
  tx,
  evmChain,
  theme,
  index,
}: {
  tx: WcTxParams;
  evmChain: EvmChainProfile;
  theme: Theme;
  /** "Call 2 of 3" prefix for batches. */
  index?: { n: number; of: number };
}) {
  const prefix = index ? `${t('staking.aa.call', { n: index.n, count: index.of })} · ` : '';
  return (
    <>
      <Field label={`${prefix}${t('send.row.to')}`} value={tx.to} monoValue theme={theme} />
      <Field
        label={`${prefix}${t('send.row.amount')}`}
        value={`${formatUnits(tx.valueWei, 18, 18)} ${evmChain.displaySymbol}`}
        theme={theme}
      />
      {tx.data.length > 0 ? (
        <Field
          label={`${prefix}${t('wc.tx.calldata', { bytes: tx.data.length })}`}
          value={truncateHex(tx.data)}
          monoValue
          theme={theme}
        />
      ) : null}
    </>
  );
}

/**
 * The note on message/typed-data requests of a smart-account session: the
 * ORIGINAL request is shown above, because Kernel's ERC-1271 wrapper means
 * the owner key itself signs only a hash.
 */
/**
 * Signer choice for a message request on a Kernel smart-account session:
 * shown only when this device installed a passkey on exactly the session's
 * smart account (on its chain) and the passkey gate is open. The account
 * key stays the default.
 */
export function PasskeySignerChoice({
  smart,
  theme,
  signer,
  setSigner,
}: {
  smart: WcSmartBinding;
  theme: Theme;
  signer: MessageSigner;
  setSigner: (s: MessageSigner) => void;
}) {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let cancelled = false;
    if (smart.accountType !== 'kernel-v3.3' || !passkeyGateNow().ok) return;
    passkeyRecordForAccount(smart.chain, smart.address).then(
      (r) => {
        if (!cancelled) setAvailable(r !== null && r.localStatus === 'installed');
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [smart.accountType, smart.chain, smart.address]);
  if (!available) return null;
  return (
    <View style={{ gap: 6 }}>
      <Text accessibilityLabel={tx('Sign with')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Sign with</T></Text>
      <Button
        title={signer === 'owner' ? '✓ Account key (default)' : 'Account key (default)'}
        variant={signer === 'owner' ? 'primary' : 'secondary'}
        onPress={() => setSigner('owner')}
      />
      <Button
        title={signer === 'passkey' ? '✓ This phone’s passkey' : 'This phone’s passkey'}
        variant={signer === 'passkey' ? 'primary' : 'secondary'}
        onPress={() => setSigner('passkey')}
      />
      {signer === 'passkey' ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>The passkey signs as the smart account (ERC-1271 through the WebAuthn validator). A passkey
          prompt follows the approval.</T>
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Who signs a message. On a smart-account connection the dApp receives a
 * signature of the smart account (see SmartSigningNote), so the smart
 * account is the signing account and the owner key, or the passkey when it
 * is chosen, is what signs for it: the rows read like the batch sheet's
 * ("Sending smart account", "Owner (signs)"). On a regular-account
 * connection the account signs itself, and the row is unchanged.
 */
export function SigningAccountRows({
  smart,
  accountLabel,
  messageSigner,
  theme,
}: {
  smart: WcSmartBinding | null;
  accountLabel: string | null;
  messageSigner: MessageSigner;
  theme: Theme;
}) {
  if (!smart) {
    return accountLabel ? <Field label="Signing account" value={accountLabel} theme={theme} /> : null;
  }
  return (
    <>
      <Field label="Signing smart account" value={smart.address} monoValue theme={theme} />
      {accountLabel && messageSigner === 'passkey' ? (
        <Field label="Owner key" value={accountLabel} theme={theme} />
      ) : null}
      {accountLabel && messageSigner !== 'passkey' ? (
        <Field label="Owner (signs)" value={accountLabel} theme={theme} />
      ) : null}
    </>
  );
}

export function SmartSigningNote({ smart, theme }: { smart: WcSmartBinding; theme: Theme }) {
  return (
    <Text style={[styles.hint, { color: theme.textMuted }]}>
      {t('wc.smartSigning.note', {
        address: smart.address,
        wrapped: smart.accountType === 'kernel-v3.3' ? t('wc.smartSigning.wrapped') : '',
      })}
    </Text>
  );
}

export function truncateHex(data: Uint8Array): string {
  const hex = '0x' + [...data.slice(0, 64)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return data.length > 64 ? `${hex}… (+${data.length - 64} bytes)` : hex;
}

export function Field({
  label,
  value,
  monoValue,
  theme,
}: {
  label: string;
  value: string;
  monoValue?: boolean;
  theme: Theme;
}) {
  // The label is translated when it is exactly an English table entry; the value is data and is shown as it is.
  const shownLabel = localize(label);
  // One stop for a screen reader (pass p33-25a finding 5): the row speaks its
  // label and its whole value (a11y.ts spokenRowLabel, never shortened); the
  // selectable value is hidden from screen readers so that it is not a second
  // stop (a selectable Text is clickable, so it would be its own stop), and
  // stays drawn and selectable by touch.
  return (
    <DetailRow
      look={FIELD_LOOK}
      theme={theme}
      rowSpoken={{ accessible: true, accessibilityLabel: spokenRowLabel(shownLabel, value) }}
      label={shownLabel}
      labelSpoken={{ accessibilityLabel: shownLabel }}
      value={value}
      valueSpoken={{ importantForAccessibility: 'no', accessibilityElementsHidden: true }}
      mono={monoValue}
    />
  );
}

/**
 * The look of Field, the sheet's label-and-value row: an upper-case label and a
 * value at weight 600, 3 points between them. The sheet's other rows use the
 * same entries, so the look is made of them. Field shows no second line under its value.
 */
const FIELD_LOOK: DetailRowLook = {
  row: styles.fieldRow,
  divided: true,
  label: styles.fieldLabel,
  value: styles.fieldValue,
  monoValue: [styles.fieldValue, monoValueStyle],
  sub: null,
};

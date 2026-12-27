import React from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { typeScale } from '../theme-tokens';
import { WarningBox } from '../components';
import { useTheme } from '../theme';
import { SET_CODE_WARNING, UPGRADE_RECEIVE_NOTE } from '../wallet/delegation';
import { localize, t } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

/**
 * The EIP-7702 lines of a smart-account confirm screen (phase 8 item 1),
 * for a quote built on the 'kernel-7702' account type. When the operation
 * carries the authorization (the account is still a plain EOA), the user
 * is told plainly that this send also upgrades the account, with the
 * delegate in full; otherwise a one-line note says the account is already
 * upgraded and nothing is delegated by this operation. Renders nothing for
 * other account types.
 */
export function Eip7702QuoteNotice({
  eip7702,
  noun = 'send',
}: {
  eip7702: { upgrade: boolean; delegate: string } | undefined;
  /** "send", "swap" or "operation", for the headline. */
  noun?: string;
}) {
  useI18n();
  const theme = useTheme();
  if (!eip7702) return null;
  if (!eip7702.upgrade) {
    return (
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        {noun === 'send' ? t('delegation.already.send') : noun === 'swap' ? t('delegation.already.swap') : t('delegation.already.other', { noun })}
      </Text>
    );
  }
  return (
    <View style={styles.block}>
      <WarningBox>
        {`${noun === 'send' ? t('delegation.upgrades.send') : noun === 'swap' ? t('delegation.upgrades.swap') : t('delegation.upgrades.other', { noun })} ${localize(SET_CODE_WARNING)}`}
      </WarningBox>
      <Text style={[styles.label, { color: theme.textMuted }]}><T>Delegate (Kernel v3.3 implementation)</T></Text>
      <Text selectable style={[styles.mono, { color: theme.text }]}>
        {eip7702.delegate}
      </Text>
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        <T>Your address stays the same and your recovery phrase still controls it. You can undo the upgrade at any time from Upgrade this account.</T>{' '}
        <T>{UPGRADE_RECEIVE_NOTE}</T>
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    gap: 6,
  },
  label: {
    fontSize: typeScale.footnote.fontSize,
    fontWeight: '600',
  },
  mono: {
    fontFamily: mono,
    fontSize: typeScale.footnote.fontSize,
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
});

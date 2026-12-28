import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { typeScale } from '../theme-tokens';
import { formatUnits } from '../wallet/balances';
import { aaSelfPaidFeeSentence } from '../wallet/aa';
import { useI18n } from '../i18n/useI18n';

/**
 * The smart account's EntryPoint deposit on a self-paid smart-account
 * confirm: a row with the amount, the sentence saying who pays the fee
 * (aa.ts aaSelfPaidFeeSentence) and what the deposit is ('aa.deposit.note').
 * Renders nothing for a sponsored or token-fee operation, or when the
 * quote carries no deposit (none, or it could not be read); screens that
 * show the plain "pays its own gas from its own balance" sentence keep
 * showing it then.
 */
export function AaDepositNote({
  fee,
  deposit,
  sponsored,
  tokenGas = false,
  symbol,
}: {
  fee: bigint;
  deposit: bigint | undefined;
  sponsored: boolean;
  tokenGas?: boolean;
  symbol: string;
}) {
  const theme = useTheme();
  // The label and the note are table entries (phase 23 item 8); the fee
  // sentence comes translated from aaSelfPaidFeeSentence.
  const { t } = useI18n();
  if (sponsored || tokenGas || deposit === undefined || deposit <= 0n) return null;
  const format = (wei: bigint) => `${formatUnits(wei, 18, 18)} ${symbol}`;
  return (
    <View style={[styles.row, { borderColor: theme.border }]}>
      <Text accessibilityLabel={t('aa.deposit.row')} style={[styles.label, { color: theme.textMuted }]}>{t('aa.deposit.row')}</Text>
      <Text selectable style={[styles.value, { color: theme.text }]}>
        {format(deposit)}
      </Text>
      <Text style={[styles.sub, { color: theme.textMuted }]}>
        {`${aaSelfPaidFeeSentence({ fee, deposit }, format)} ${t('aa.deposit.note')}`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 10,
    gap: 4,
  },
  label: {
    fontSize: typeScale.caption.fontSize,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  value: {
    fontSize: typeScale.bodyStrong.fontSize,
    fontWeight: typeScale.bodyStrong.fontWeight,
    fontVariant: ['tabular-nums'],
  },
  sub: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
});

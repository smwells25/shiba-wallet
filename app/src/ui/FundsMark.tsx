import { StyleSheet, Text } from 'react-native';
import { useTheme } from '../theme';
import { useI18n } from '../i18n/useI18n.ts';
import { fundsMarkText } from '../i18n/banner.ts';
import type { FundsScope } from '../config/network-scope.ts';
import { fontWeight, typeScale } from '../theme-tokens.ts';

/**
 * The short mark on a Bitcoin, Dogecoin or Solana card that says whether the
 * card's network is a main network with real funds ("Main network · real
 * funds", in the warning text colour) or a test network ("Test network", in
 * the test-network colour), whatever the Ethereum network is. The caller
 * reads the scope from the network that serves the card
 * (config/network-scope.ts).
 *
 * The mark is not a screen-reader stop of its own: every card draws it inside
 * an accessible element, which either names the spoken form (fundsMarkText
 * with `spoken`) in its label or, having no label, reads its texts together,
 * so a screen reader hears the mark as part of the card. It is not an amount,
 * so "Hide amounts" does not hide it.
 */
export function FundsMark({ scope }: { scope: FundsScope }) {
  const theme = useTheme();
  useI18n();
  return (
    <Text style={[styles.mark, { color: scope === 'main' ? theme.warningText : theme.testnetFill }]}>{fundsMarkText(scope)}</Text>
  );
}

const styles = StyleSheet.create({
  mark: {
    fontSize: typeScale.footnote.fontSize,
    fontWeight: fontWeight.semibold,
  },
});

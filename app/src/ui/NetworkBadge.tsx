import { Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { t } from '../i18n/index';
import { useI18n } from '../i18n/useI18n';
import type { Theme } from '../theme';

/** The look of a network badge: the box and its text. The shared looks are in src/ui/network-badge-looks.ts. */
export interface NetworkBadgeLook {
  readonly badge: StyleProp<ViewStyle>;
  readonly text: StyleProp<TextStyle>;
}

/**
 * The badge a confirm screen shows above what it is about to sign: on a test
 * network "<network> TESTNET — test funds only" on the test-network fill, on
 * a main network "<network> Mainnet — real funds" on the danger surface with
 * a danger border, in the colour for text on that surface (the string
 * table's send.badge.testnet and send.badge.mainnet). `label` is the network's name as the screen gives it.
 *
 * It calls useI18n() itself, so a change of language draws it again at once.
 */
export function NetworkBadge({ look, label, testnet, theme }: { look: NetworkBadgeLook; label: string; testnet: boolean; theme: Theme }) {
  useI18n();
  if (testnet) {
    return (
      <View style={[look.badge, { backgroundColor: theme.testnetFill, borderColor: theme.testnetFill }]}>
        <Text style={[look.text, { color: theme.onTestnetFill }]}>{t('send.badge.testnet', { label })}</Text>
      </View>
    );
  }
  return (
    <View style={[look.badge, { backgroundColor: theme.dangerSurface, borderColor: theme.danger }]}>
      <Text style={[look.text, { color: theme.onDangerSurface }]}>{t('send.badge.mainnet', { label })}</Text>
    </View>
  );
}

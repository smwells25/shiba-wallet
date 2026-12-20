import React, { useSyncExternalStore } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { switchColors } from '../../components';
import { useI18n } from '../../i18n/useI18n';
import { useTheme } from '../../theme';
import {
  agentPurchaseDemoOffered,
  agentPurchaseDemoSwitchedOn,
  setAgentPurchaseDemo,
  subscribeAgentPurchaseDemo,
} from './switch';

/**
 * The switch "Personal-agent demonstration" for Settings → Developer.
 * Rendered only on a network the readiness table allows the demonstration
 * on (test networks only), so it never appears on a main network. Off by
 * default; memory only (switch.ts).
 */
export function AgentPurchaseDemoSwitch({ caip2 }: { caip2: string }) {
  const theme = useTheme();
  const { t } = useI18n();
  const on = useSyncExternalStore(subscribeAgentPurchaseDemo, agentPurchaseDemoSwitchedOn);
  if (!agentPurchaseDemoOffered(caip2)) return null;
  const label = t('readiness.agent-purchase-demo.title');
  return (
    <>
      <View style={styles.toggleRow}>
        <Text
          importantForAccessibility="no"
          accessibilityElementsHidden
          style={[styles.toggleLabel, { color: theme.text, flexShrink: 1, marginRight: 12 }]}
        >
          {label}
        </Text>
        <Switch {...switchColors(theme)}
          accessibilityLabel={label}
          accessibilityRole="switch"
          accessibilityState={{ checked: on }}
          value={on}
          onValueChange={(v) => {
            try {
              setAgentPurchaseDemo(caip2, v);
            } catch {
              // Refused off the test networks; the switch is not shown there.
            }
          }}
        />
      </View>
      <Text style={[styles.hint, { color: on ? theme.testnetFill : theme.textMuted }]}>
        {on ? t('settings.agentDemo.onNote') : t('settings.agentDemo.offNote')}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  toggleLabel: {
    fontSize: 15,
    fontWeight: '600',
  },
  hint: {
    fontSize: 13,
    lineHeight: 19,
  },
});

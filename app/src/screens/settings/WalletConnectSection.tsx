import { Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { EVM_MAINNET } from '../../config/evm-chain';
import { testNetworkLabelsShown } from '../../wallet/custom-networks';
import { useTheme } from '../../theme';
import {
  WC_PROJECT_ID_CLEAR_A11Y_LABEL,
  WC_PROJECT_ID_CLEAR_CONFIRM_MESSAGE,
  WC_PROJECT_ID_CLEAR_CONFIRM_TITLE,
  WC_PROJECT_ID_CLEAR_LABEL,
  clearWcProjectId,
  setWcProjectId,
  wcProjectIdStatusLine,
  type WcProjectIdSetting,
} from '../../wallet/walletconnect';
import { AaField } from './fields';
import { styles } from './styles';
import type { SettingsNavigation } from './types';

/**
 * Settings → WalletConnect: the project id and the link to Connected apps.
 */
export function WalletConnectSection({
  wcProject,
  reloadWcProjectId,
  navigation,
}: {
  wcProject: WcProjectIdSetting | null;
  reloadWcProjectId: () => void;
  navigation: SettingsNavigation;
}) {
  const theme = useTheme();
  const { t, tx } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>WalletConnect</T></Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {`${t('settings.wc.intro', { mainnet: EVM_MAINNET.label, testNetworks: testNetworkLabelsShown() })} `}
          <T>
          Requires a relay project id — create one for free at
          dashboard.reown.com. The id is public app configuration, not a
          secret; no account or personal data from this wallet is involved.
          If a connection was already opened this session, a changed id
          takes effect after the app restarts.
          </T>
        </Text>
        <AaField
          label="Reown / WalletConnect project id"
          placeholder={tx('32-character id from dashboard.reown.com')}
          value={wcProject?.projectId ?? null}
          statusLine={wcProjectIdStatusLine(wcProject)}
          saveLabel="Save"
          // Removing is offered only for an id the user saved: with the
          // built-in id in use there is nothing to remove.
          clearable={wcProject?.source === 'saved'}
          clearControl={{
            label: WC_PROJECT_ID_CLEAR_LABEL,
            accessibilityLabel: WC_PROJECT_ID_CLEAR_A11Y_LABEL,
            confirmTitle: WC_PROJECT_ID_CLEAR_CONFIRM_TITLE,
            confirmMessage: WC_PROJECT_ID_CLEAR_CONFIRM_MESSAGE,
          }}
          onSave={async (draft) => {
            await setWcProjectId(draft);
            reloadWcProjectId();
          }}
          onClear={async () => {
            await clearWcProjectId();
            reloadWcProjectId();
          }}
        />
        <Button
          title="Connected apps"
          variant="secondary"
          onPress={() => navigation.navigate('Connections')}
        />
      </View>
  );
}

// The view shown after a request of a connected app was sent: what was sent
// and the private note field.

import { useEffect } from 'react';
import { BackHandler, Text, View } from 'react-native';
import { ScrollView } from '../ScrollView';
import { Button, WarningBox } from '../../components';
import { NOTE_VIEW_SCROLL_PROPS, TransactionNoteField, dismissKeyboardThenClose } from '../TransactionNoteField';
import { useTheme } from '../../theme';
import { WC_UNKNOWN_DAPP_NAME, type WcSentResult } from '../../wallet/wc-sent';
import { GasStandInNote } from '../PrePromptCheckNote';
import { t, tx } from '../../i18n/index';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { styles } from './styles';

/**
 * The WalletConnect sent view: the hashes of what was sent and the private
 * note field (TransactionNoteField, the same one as on Send, Swap and
 * Sessions). A note for an operation whose bundle transaction is not yet
 * known is kept under the UserOperation hash; Activity finds it through the
 * decoded row (notes.ts findNote). The hardware back button closes the view
 * like Done, which saves a typed note.
 */
export function WcSentView({ result, onDone }: { result: WcSentResult; onDone: () => void }) {
  useI18n();
  const theme = useTheme();
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onDone();
      return true;
    });
    return () => sub.remove();
  }, [onDone]);
  // As the request sheet: a modal view for VoiceOver; the screen behind is hidden by WalletConnectContext.tsx.
  return (
    <View style={styles.backdrop} accessibilityViewIsModal>
      <View style={[styles.card, { backgroundColor: theme.background, borderColor: theme.border }]}>
        <ScrollView key={result.key} contentContainerStyle={styles.content} {...NOTE_VIEW_SCROLL_PROPS}>
          <Text accessibilityRole="header" style={[styles.modalTitle, { color: result.outcomeUnknown ? theme.warningText : theme.success }]}>{result.title}</Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{result.dappName === WC_UNKNOWN_DAPP_NAME ? t('wc.sent.forUnknown') : t('wc.sent.for', { name: result.dappName })}</Text>
          {result.detail ? <Text style={[styles.hint, { color: theme.text }]}>{result.detail}</Text> : null}
          {result.txid ? (
            <>
              <Text accessibilityLabel={tx('Transaction')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Transaction</T></Text>
              <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <Text selectable style={[styles.monoText, { color: theme.text }]}>
                  {result.txid}
                </Text>
              </View>
            </>
          ) : null}
          {result.userOpHash ? (
            <>
              <Text accessibilityLabel={tx('UserOperation hash')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>UserOperation hash</T></Text>
              <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <Text selectable style={[styles.monoText, { color: theme.text }]}>
                  {result.userOpHash}
                </Text>
              </View>
              {/* Pass p28-emu2: one sentence, only when the gas limits came from the estimate checked before approval. */}
              <GasStandInNote userOpHash={result.userOpHash} />
            </>
          ) : null}
          {result.receiptState === 'pending' ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{t('wc.sent.waitingReceipt')}</Text>
          ) : null}
          {result.receiptState === 'timeout' ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{t('send.aa.noReceipt')}</Text>
          ) : null}
          {result.receiptState === 'found' ? (
            result.success === false ? (
              <WarningBox>{t('send.aa.reverted')}</WarningBox>
            ) : (
              <Text style={[styles.simulationOk, { color: theme.success }]}>
                {result.success === true ? t('send.aa.included.succeeded') : t('send.aa.included')}
              </Text>
            )
          ) : null}
          <TransactionNoteField
            key={result.key}
            network={result.network}
            txid={result.txid}
            userOpHash={result.userOpHash}
          />
          <Button title="Done" onPress={() => dismissKeyboardThenClose(onDone)} />
        </ScrollView>
      </View>
    </View>
  );
}

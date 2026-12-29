import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Theme } from '../theme';
import { useI18n } from '../i18n/useI18n.ts';
import { space, typeScale } from '../theme-tokens';
import { Button } from './Button';
import { Notice } from './Notice';

/**
 * The state a send ended in, as the screen knows it, with the words the
 * screen shows for it today (entries of the string table, already in the
 * person's language). The piece decides nothing about an outcome: the screen
 * picks the state and gives its words.
 *
 * - `sent`: handed to the network ("Sent ✓", "Swap sent ✓", or the screen's
 *   own title).
 * - `sentToBundler`: a smart-account operation handed to the bundler and
 *   waiting for its receipt ("Sent to bundler ✓" on Send, "Sent to the
 *   bundler ✓" elsewhere), with the waiting line.
 * - `included`: included on chain and succeeded, with the outcome line.
 * - `reverted`: included on chain but reverted or failed, with the screen's
 *   sentence for it, drawn as a danger notice and announced.
 * - `notKnown`: the wallet does not know whether it was sent (one of the
 *   broadcast.* titles and sentences, which say where to look and not to send
 *   again), drawn as a warning notice and announced. It never says "Not sent",
 *   offers no way to send, and its one button goes back to the form.
 */
export type ResultState =
  | { readonly kind: 'sent'; readonly title: string; readonly onDone: () => void }
  | { readonly kind: 'sentToBundler'; readonly title: string; readonly waiting: string; readonly onDone: () => void }
  | { readonly kind: 'included'; readonly title: string; readonly outcome: string; readonly onDone: () => void }
  | { readonly kind: 'reverted'; readonly title: string; readonly sentence: string; readonly onDone: () => void }
  | { readonly kind: 'notKnown'; readonly title: string; readonly sentence: string; readonly onBack: () => void };

export type ResultViewProps =
  | {
      state: Exclude<ResultState, { kind: 'notKnown' }>;
      theme: Theme;
      /** What the screen shows of the send (its transaction id, explorer link, note, pending list), drawn as given below the state's lines. */
      children?: React.ReactNode;
    }
  | {
      state: Extract<ResultState, { kind: 'notKnown' }>;
      theme: Theme;
      /** Nothing of a send whose outcome is not known is shown but the sentence. */
      children?: never;
    };

/**
 * The end of a send: one view with the five states of ResultState, in
 * today's words. The title is a header. A reverted send's sentence is a
 * danger notice and an outcome that is not known a warning notice, each
 * announced; the other states carry no tone. The button is "Done" in the
 * first four states and "Back" when the outcome is not known.
 */
export function ResultView(props: ResultViewProps) {
  const { state, theme } = props;
  const { t } = useI18n();
  if (state.kind === 'notKnown') {
    return (
      <View style={styles.view}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.warningText }]}>
          {state.title}
        </Text>
        <Notice tone="warning" announce>
          {state.sentence}
        </Notice>
        <Button title={t('send.back')} variant="secondary" onPress={state.onBack} />
      </View>
    );
  }
  return (
    <View style={styles.view}>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.success }]}>
        {state.title}
      </Text>
      {state.kind === 'reverted' ? (
        <Notice tone="danger" announce>
          {state.sentence}
        </Notice>
      ) : null}
      {state.kind === 'sentToBundler' ? <Text style={[styles.line, { color: theme.textMuted }]}>{state.waiting}</Text> : null}
      {state.kind === 'included' ? <Text style={[styles.line, { color: theme.text }]}>{state.outcome}</Text> : null}
      {props.children}
      <Button title={t('send.done')} onPress={state.onDone} />
    </View>
  );
}

const styles = StyleSheet.create({
  view: {
    gap: space.md,
  },
  title: {
    fontSize: typeScale.title1.fontSize,
    fontWeight: typeScale.title1.fontWeight,
    textAlign: 'center',
  },
  line: {
    fontSize: typeScale.callout.fontSize,
    textAlign: 'center',
  },
});

import React, { useCallback, useMemo, useState } from 'react';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { Button, screenStyle } from '../components';
import { useTheme } from '../theme';
import { useWallet } from '../wallet/WalletContext';
import { t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { layout, typeScale } from '../theme-tokens';
import { Screen } from '../ui/Screen';
import type { ScreenLayout } from '../ui/screen-style';

interface Question {
  /** Zero-based position of the word being asked about. */
  index: number;
  correct: string;
  choices: string[];
}

/**
 * Builds a two-question quiz over the mnemonic: for two random positions the
 * user must pick the right word from three choices. Decoys come from the
 * BIP-39 English wordlist. Math.random is fine here — the quiz is a UX
 * check of the user's written backup, not a cryptographic operation.
 */
function makeQuiz(words: string[]): Question[] {
  const positions: number[] = [];
  while (positions.length < 2) {
    const i = Math.floor(Math.random() * words.length);
    if (!positions.includes(i)) positions.push(i);
  }
  positions.sort((a, b) => a - b);
  return positions.map((index) => {
    const correct = words[index];
    const choices = new Set<string>([correct]);
    while (choices.size < 3) {
      choices.add(wordlist[Math.floor(Math.random() * wordlist.length)]);
    }
    return {
      index,
      correct,
      choices: [...choices].sort(() => Math.random() - 0.5),
    };
  });
}

export function ConfirmBackupScreen() {
  useI18n();
  // The phrase (or words of it) is on screen here, so this screen holds its
  // own capture key like the Backup screen, independent of the app-wide
  // Privacy setting (expo-screen-capture keeps a set of keys; see
  // screen-protection.ts).
  usePreventScreenCapture('backup-quiz');
  const theme = useTheme();
  const { pendingMnemonic, confirmCreate } = useWallet();
  const words = useMemo(
    () => (pendingMnemonic ? pendingMnemonic.split(' ') : []),
    [pendingMnemonic],
  );

  const [quiz, setQuiz] = useState<Question[]>(() => (words.length ? makeQuiz(words) : []));
  const [selected, setSelected] = useState<(string | null)[]>([null, null]);
  const [saving, setSaving] = useState(false);

  const verify = useCallback(async () => {
    const allCorrect = quiz.every((q, i) => selected[i] === q.correct);
    if (!allCorrect) {
      Alert.alert(
        tx('Not quite'),
        tx('One of the words is wrong. Check your written backup against the previous screen and try again.'),
      );
      setQuiz(makeQuiz(words));
      setSelected([null, null]);
      return;
    }
    setSaving(true);
    try {
      // Persists the mnemonic to secure storage; the app switches to the
      // main screens automatically when the wallet status becomes ready.
      await confirmCreate();
    } catch (e) {
      setSaving(false);
      Alert.alert(tx('Could not save'), e instanceof Error ? e.message : String(e));
    }
  }, [quiz, selected, words, confirmCreate]);

  return (
    <Screen style={screenStyle(theme)} layout={CONTENT}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}><T>Confirm your backup</T></Text>
      <Text style={[styles.subtitle, { color: theme.textMuted }]}>
        <T>Pick the correct word for each position to prove the backup was
        written down.</T>
      </Text>
      {quiz.map((q, qi) => (
        <View key={q.index} style={styles.question}>
          <Text style={[styles.questionLabel, { color: theme.text }]}>
            {t('backup.confirm.word', { n: q.index + 1 })}
          </Text>
          <View style={styles.choices}>
            {q.choices.map((choice) => {
              const active = selected[qi] === choice;
              return (
                <Pressable
                  key={choice}
                  accessibilityRole="button"
                  onPress={() => {
                    const next = [...selected];
                    next[qi] = choice;
                    setSelected(next);
                  }}
                  style={[
                    styles.choice,
                    {
                      backgroundColor: active ? theme.accent : theme.card,
                      borderColor: active ? theme.accent : theme.border,
                    },
                  ]}
                >
                  <Text style={{ color: active ? theme.onAccent : theme.text, fontWeight: '500' }}>
                    {choice}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
      <Button
        title={saving ? 'Saving…' : 'Confirm'}
        disabled={saving || selected.some((s) => s === null)}
        onPress={verify}
      />
    </Screen>
  );
}

const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: 20 };

const styles = StyleSheet.create({
  heading: {
    fontSize: typeScale.title1.fontSize,
    fontWeight: typeScale.title1.fontWeight,
  },
  subtitle: {
    fontSize: typeScale.body.fontSize,
    lineHeight: 21,
  },
  question: {
    gap: 10,
  },
  questionLabel: {
    fontSize: typeScale.bodyStrong.fontSize,
    fontWeight: typeScale.bodyStrong.fontWeight,
  },
  choices: {
    flexDirection: 'row',
    gap: 10,
  },
  choice: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 12,
    alignItems: 'center',
  },
});

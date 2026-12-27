import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme';

/**
 * The "Connected apps" notice (notices come from WalletConnect and from the
 * in-app browser). 'floating' is the app-wide overlay near the top of the
 * window, drawn by WcSheetHost; 'inline' sits in the hosting screen's own
 * layout and covers nothing (the in-app browser puts it below its bar).
 */
export function ConnectedAppsNotice({
  text,
  onDismiss,
  placement,
}: {
  text: string;
  onDismiss: () => void;
  placement: 'floating' | 'inline';
}) {
  const theme = useTheme();
  return (
    <View
      style={[
        placement === 'floating' ? styles.notice : styles.noticeInline,
        { backgroundColor: theme.card, borderColor: theme.border },
      ]}
      accessibilityLiveRegion="polite"
    >
      <Text accessibilityRole="header" style={[styles.noticeTitle, { color: theme.text }]}>Connected apps</Text>
      <Text style={[styles.noticeText, { color: theme.text }]}>{text}</Text>
      <Pressable accessibilityRole="button" onPress={onDismiss} hitSlop={8}>
        <Text style={[styles.noticeDismiss, { color: theme.accent }]}>Dismiss</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    position: 'absolute',
    top: 56,
    left: 16,
    right: 16,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 6,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  noticeInline: {
    borderBottomWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 4,
  },
  noticeTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  noticeText: {
    fontSize: 14,
    lineHeight: 20,
  },
  noticeDismiss: {
    fontSize: 14,
    fontWeight: '600',
    alignSelf: 'flex-end',
  },
});

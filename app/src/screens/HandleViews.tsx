import React, { useCallback, useSyncExternalStore } from 'react';
import { StyleSheet, Text, View, type TextStyle } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { readEnsPrimaryName, type EnsPrimaryName } from '@shiba-wallet/chains-evm';
import { getEndpoint } from '../config/networks';
import { EVM_CHAIN_ID } from '../wallet/send';
import { simulationTransport } from '../wallet/simulation';
import { callLineTexts, createPrimaryNameCache, primaryNameChainId, primaryNameLine, spokenCallLine } from '../wallet/handle';
import { useI18n } from '../i18n/useI18n';
import type { Theme } from '../theme';
import { radius, typeScale } from '../theme-tokens';
import type { CardLayout } from '../ui/card-style';

/**
 * Views shared by the Handle screen and the name line Home and Receive show
 * (phase 23 item 6). The primary name is read through the Universal
 * Resolver's reverse() (the engine's readEnsPrimaryName: strict decode; the
 * resolver already checked the name resolves back to the address) on
 * Ethereum mainnet and Sepolia only, through the active network's endpoint,
 * with the JSON-RPC error data kept (simulationTransport) so an off-chain
 * name is told apart from a failure. The answers live in memory only and
 * are read again whenever the screen gains focus; a failed read keeps the
 * previous answer (or shows nothing).
 */
export const primaryNames = createPrimaryNameCache(async (caip2, address) => {
  const chainId = primaryNameChainId(caip2);
  if (chainId === null) return { status: 'none' };
  const endpoint = await getEndpoint(EVM_CHAIN_ID);
  if (!endpoint || endpoint.url === null || endpoint.network.chainId !== caip2) throw new Error('No endpoint for this network.');
  return readEnsPrimaryName(simulationTransport(endpoint.url), address, chainId);
});

/**
 * The name line for `address` on `caip2` ("ENS name: alice.eth", a short
 * note for an off-chain or unsupported name, or null), re-read on focus.
 */
export function usePrimaryNameLine(address: string | null, caip2: string): string | null {
  // Re-renders on a language change and on a new answer.
  useI18n();
  return primaryNameLine(usePrimaryName(address, caip2));
}

/** The primary name answer for `address` on `caip2` (null until read, or on a network without names), re-read on focus. */
export function usePrimaryName(address: string | null, caip2: string): EnsPrimaryName | null {
  const answer = useSyncExternalStore(
    primaryNames.subscribe,
    () => (address ? primaryNames.get(caip2, address) : null),
    () => null,
  );
  useFocusEffect(
    useCallback(() => {
      if (address) void primaryNames.refresh(caip2, address);
      return undefined;
    }, [address, caip2]),
  );
  return answer;
}

/**
 * The calls a step sends (full addresses on screen, as on the other confirm
 * screens). One call is shown without a number and several are numbered
 * in the order they run (handle.ts callLineTexts; pass p23-handle finding
 * 4). Spoken, each line keeps the pinned contracts and the owner's resolver
 * in full and says every other address short (spokenCallLine; finding 12).
 * `only`, when given, draws only the lines at those indexes, each numbered as
 * it is among all the step's lines (a confirm draws its approval lines above
 * "Details" and folds the others).
 */
export function CallLines({ lines, theme, resolver = null, only }: { lines: string[]; theme: Theme; resolver?: string | null; only?: readonly number[] }) {
  return (
    <View style={styles.lines}>
      {callLineTexts(lines).map((line, i) =>
        only === undefined || only.includes(i) ? (
          <Text key={`${i}-${line.slice(0, 24)}`} selectable accessibilityLabel={spokenCallLine(line, resolver)} style={[styles.line, { color: theme.text }]}>
            {line}
          </Text>
        ) : null,
      )}
    </View>
  );
}

/**
 * A muted paragraph. `spoken`, when given, is what a screen reader says
 * instead of the visible text (a sentence with its addresses said short,
 * pass p23-handle finding 12).
 */
export function Note({ text, theme, style, spoken }: { text: string; theme: Theme; style?: TextStyle; spoken?: string }) {
  return (
    <Text {...(spoken !== undefined ? { accessibilityLabel: spoken } : {})} style={[styles.note, { color: theme.textMuted }, style]}>
      {text}
    </Text>
  );
}

export const handleCard: CardLayout = { borderRadius: radius.lg, padding: 14, gap: 10 };

export const handleStyles = StyleSheet.create({
  cardTitle: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight },
  /** One name in "Your names" (phase 26 item 1): its title, owner, expiry line and Renew button. */
  nameBlock: { gap: 8 },
});

const styles = StyleSheet.create({
  lines: { gap: 8 },
  line: { fontSize: typeScale.footnote.fontSize, lineHeight: 19 },
  note: { fontSize: typeScale.footnote.fontSize, lineHeight: 19 },
});

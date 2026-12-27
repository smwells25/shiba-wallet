import { StyleSheet } from 'react-native';
import { typeScale } from '../theme-tokens';
import type { NetworkBadgeLook } from './NetworkBadge';

/**
 * The two looks of the network badge (src/ui/NetworkBadge.tsx) that several
 * screens share, each value for value the look those screens drew before the
 * badge was shared; they differ on purpose and are kept apart until the
 * reviewers of the look decide between them:
 *
 *  - `banner`: a box with a radius of 12, a border 1.5 points wide and 12
 *    points of padding, its text centred at the body step and weight 700
 *    (Swap, Send, the dApp approval sheet, and the Staking, Lend, Bridge and
 *    handle confirms);
 *  - `compact`: a box with a radius of 10, a border 1 point wide and 8 by 12
 *    points of padding, its text centred at the footnote step and weight 700
 *    (Passkey, Upgrade account, Sessions and the recovery screens).
 */

const styles = StyleSheet.create({
  bannerBadge: { borderRadius: 12, borderWidth: 1.5, padding: 12, alignItems: 'center' },
  bannerText: { fontSize: typeScale.body.fontSize, fontWeight: '700' },
  compactBadge: { borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  compactText: { fontSize: typeScale.footnote.fontSize, fontWeight: '700', textAlign: 'center' },
});

export const networkBadgeLooks = {
  banner: { badge: styles.bannerBadge, text: styles.bannerText },
  compact: { badge: styles.compactBadge, text: styles.compactText },
} as const satisfies Record<string, NetworkBadgeLook>;

import React, { type ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { behindSheetA11yProps } from '../a11y';
import type { WcSentResult } from '../wallet/wc-sent';
import { ConnectedAppsNotice } from './ConnectedAppsNotice';
import { WcApprovalSheet, WcSentView } from './WcApprovalSheet';

/**
 * What is drawn over the screen for a connected app: the sent view of a
 * transaction, batch or operation just sent for an app (its `onDone` clears
 * it), or the approval sheet for the request or proposal at the head of the
 * queue, with every prop the sheet is drawn with. WalletConnectProvider
 * decides which one, and computes the sheet's props, in its own render.
 */
export type WcSheetHostOverlay =
  | { kind: 'sent'; result: WcSentResult; onDone: () => void }
  | { kind: 'request'; sheet: ComponentProps<typeof WcApprovalSheet> };

/**
 * The drawing of WalletConnectProvider (src/wallet/WalletConnectContext.tsx),
 * which keeps the requests, their handlers and every value drawn here, and
 * renders this host once, around the app's screens, in every state.
 *
 * It holds no state, reads no context and calls no hook, so it is drawn
 * exactly when the provider is, with the values of that render. The screens
 * sit in one view that is always drawn in the same place, so a request never
 * remounts them.
 */
export function WcSheetHost({
  sheetShown,
  visibleNotice,
  inlineNoticeClaims,
  dismissVisibleNotice,
  overlay,
  children,
}: {
  /** Whether the sent view or the approval sheet is drawn over the screen (the provider's sheetShown). */
  sheetShown: boolean;
  /** The "Connected apps" notice to show, or null (the provider's visibleNotice). */
  visibleNotice: { id: number; text: string } | null;
  /** How many focused screens show the notice inline; while any does, it does not float. */
  inlineNoticeClaims: number;
  dismissVisibleNotice: () => void;
  /** The sent view or the approval sheet, or null when neither is drawn. */
  overlay: WcSheetHostOverlay | null;
  /** The app's screens. */
  children: React.ReactNode;
}) {
  return (
    <View style={styles.fill}>
      {/* The screen behind a sheet: while the sent view or the approval
          sheet is shown, nothing in here is reported to a screen reader
          (a11y.ts behindSheetA11yProps), so its focus cannot rest on, or be
          thrown back to, the screen behind, and the test-network banner no
          longer sits between Sign and Reject. This view is always rendered,
          so the screen behind is never remounted by a request, and
          collapsable={false} keeps it a real native view whether or not the
          props are set. It fills the same box as before, so nothing is drawn
          differently. A hardware keyboard can still move the input focus in
          here: no React Native prop blocks a subtree's keyboard focus. */}
      <View style={styles.fill} collapsable={false} {...behindSheetA11yProps(sheetShown)}>
        {children}
      </View>
      {/* Floating over the screen, except while a screen shows it inline
          (the in-app browser, below its bar). */}
      {visibleNotice && inlineNoticeClaims === 0 ? (
        <ConnectedAppsNotice text={visibleNotice.text} onDismiss={dismissVisibleNotice} placement="floating" />
      ) : null}
      {/* The sent view or the sheet, keyed by its request so that each
          request gets a sheet of its own. Which one is the provider's
          choice: the sent view comes first. */}
      {overlay === null ? null : overlay.kind === 'sent' ? (
        <WcSentView key={overlay.result.key} result={overlay.result} onDone={overlay.onDone} />
      ) : (
        <WcApprovalSheet key={overlay.sheet.item.key} {...overlay.sheet} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});

// What every request on the connected-app approval sheet is drawn in: the
// frame (its scrolling content, its title and its footer), the approving
// button and the identity line at the top of the content.

import React, { createContext, useContext, useEffect, useRef } from 'react';
import { AccessibilityInfo, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScrollView } from '../ScrollView';
import { Button, WarningBox, WarningSpeechContext } from '../../components';
import { useTheme, type Theme } from '../../theme';
import {
  approveButtonSpokenLabel,
  createAvailabilityAnnouncer,
  createOpeningFocus,
  sheetOpeningSpokenLabel,
  spokenWarningText,
  type AvailabilityAnnouncer,
  type OpeningFocus,
} from '../../a11y';
import type { ReachObservation } from '../../wallet/approval-reach';
import type { WcDappIdentity } from '../../wallet/walletconnect';
import { localize, t } from '../../i18n/index';
import { useI18n } from '../../i18n/useI18n';
import { ConsentSwitchRow } from '../../ui/ConsentSwitchRow';
import { consentSwitchLooks } from '../../ui/consent-switch-looks';
import { styles, FOOTER_PADDING } from './styles';

/** What the sheet hands every request body for its frame (see ApprovalFrame). */
export interface ApprovalFrameSlots {
  /** The request's key. The scroll view is keyed by it, so every request opens at its top. */
  itemKey: string;
  /** Shown first in the scrolling content. */
  top: React.ReactNode;
  /** Shown last in the footer, under the buttons. */
  after: React.ReactNode;
  /** That an earlier answer is still being carried out, so nothing can be approved yet; shown first in the footer; null otherwise. */
  waitLine: string | null;
  /** Why the approving button cannot be pressed yet, shown above the buttons; null when it can or while measuring. */
  reachLine: string | null;
  /** Hands each measurement of the scroll view to the sheet (wallet/approval-reach.ts). */
  observe: (observation: ReachObservation) => void;
}

/**
 * Marks the part of a request body that belongs in the footer: its buttons,
 * or the busy indicator that replaces them. It must be a direct child of
 * ApprovalFrame, which takes its children out and draws them in the footer;
 * rendered anywhere else it draws nothing.
 */
export const ApprovalFooter: React.FC<{ children: React.ReactNode }> = () => null;

function isApprovalFooter(node: React.ReactNode): node is React.ReactElement<{ children: React.ReactNode }> {
  return React.isValidElement(node) && node.type === ApprovalFooter;
}

/**
 * The layout of every request on the sheet (slice p32-1k): the request's
 * content scrolls, and below it, inside the card and outside the scroll view,
 * a footer holds the line that says why the approving button cannot be
 * pressed yet, the request's buttons (its ApprovalFooter child) and the busy
 * line. The footer is not laid over the content: the card is a column with a
 * maximum height, the scroll view shrinks to the room the footer leaves
 * (React Native's ScrollView has flexShrink 1, react-native 0.86.3
 * Libraries/Components/ScrollView/ScrollView.js styles.baseVertical), so the
 * content's last line can always be scrolled into view above the footer. The
 * footer's bottom padding adds the bottom safe-area inset
 * (react-native-safe-area-context 5.7.0 useSafeAreaInsets), because the app
 * draws edge to edge under Android's navigation bar and iOS's home indicator.
 *
 * The frame draws the request's title, as a heading, first in the content
 * after the frame's top (the origin line and the imported-key notice), and
 * provides it to that first line, which says it when the sheet opens
 * (IdentityBanner; pass p33-25a finding 1).
 *
 * The scroll view reports its own height (onLayout), its content's height
 * (onContentSizeChange, which React Native measures with an onLayout on the
 * content container, ScrollView.js _handleContentOnLayout) and every scroll
 * offset (onScroll with scrollEventThrottle 16, which the type file says
 * disables throttling, ScrollView.d.ts scrollEventThrottle) to the sheet,
 * which decides from them whether the approving button may be pressed.
 */
export function ApprovalFrame({ frame, title, children }: { frame: ApprovalFrameSlots; title: string; children: React.ReactNode }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const parts = React.Children.toArray(children);
  const footer = parts.filter(isApprovalFooter);
  const content = parts.filter((part) => !isApprovalFooter(part));
  const { observe } = frame;
  return (
    <SheetContexts title={title}>
      <ScrollView
        key={frame.itemKey}
        contentContainerStyle={styles.content}
        scrollEventThrottle={16}
        onLayout={(e) => observe({ kind: 'viewport', height: e.nativeEvent.layout.height })}
        onContentSizeChange={(_width, height) => observe({ kind: 'content', height })}
        onScroll={(e) => observe({ kind: 'scroll', offset: e.nativeEvent.contentOffset.y })}
      >
        {frame.top}
        <Text accessibilityRole="header" style={[styles.modalTitle, { color: theme.text }]}>{title}</Text>
        {content}
      </ScrollView>
      <View style={[styles.footer, { borderColor: theme.border, paddingBottom: FOOTER_PADDING + insets.bottom }]}>
        {frame.waitLine !== null ? (
          <Text style={[styles.hint, { color: theme.text }]}>{frame.waitLine}</Text>
        ) : null}
        {frame.reachLine !== null ? (
          <Text style={[styles.hint, { color: theme.text }]}>{frame.reachLine}</Text>
        ) : null}
        {footer.map((part) => (
          <React.Fragment key={part.key}>{part.props.children}</React.Fragment>
        ))}
        {frame.after}
      </View>
    </SheetContexts>
  );
}

/**
 * The request's title, as ApprovalFrame draws it, for the sheet's first line
 * (IdentityBanner), which says it when the sheet opens. Null outside a frame.
 */
const SheetTitleContext = createContext<string | null>(null);

/**
 * What a request's frame provides to everything drawn in it: its title
 * (SheetTitleContext) and that every warning box in it is spoken "Warning: "
 * and its sentence (components.tsx WarningSpeechContext; pass p33-25a
 * finding 4). Neither changes what is drawn.
 */
function SheetContexts({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <SheetTitleContext.Provider value={title}>
      <WarningSpeechContext.Provider value={true}>{children}</WarningSpeechContext.Provider>
    </SheetTitleContext.Provider>
  );
}

/**
 * The approving button of every request on the sheet (Approve connection,
 * Sign, Approve & send, Approve & send batch, Grant & install), drawn in the
 * footer by its body exactly as before: the same title, the same handler and
 * the same `disabled`, which this component passes on untouched. Whether the
 * button may be pressed is decided by the sheet alone (approveLocked, the
 * rule of slice p32-1k, and each body's own conditions), for every user alike.
 *
 * What it adds is for a screen reader (pass p33-25a finding 3). While the
 * button is held back and the footer shows why (the frame's waitLine and
 * reachLine), its spoken label is its title followed by those lines
 * (a11y.ts approveButtonSpokenLabel), and otherwise its title alone, always
 * handed to Button as an explicit label so that a label of an ended hold is
 * replaced and never left on the view (slice p33-25d: pass p33-25c heard a
 * released button still spoken with the reason); its held-back state itself is spoken
 * from accessibilityState disabled, which Button already sets. When it
 * becomes available after such a hold, that is said once
 * (createAvailabilityAnnouncer), queued behind any speech on iOS (the queue
 * option, react-native 0.86.3 RCTAccessibilityManager.mm); Android has no
 * such option (AccessibilityInfo.js announceForAccessibilityWithOptions
 * ignores it there), so whether TalkBack lets the sentence interrupt the
 * item being read is not established offline.
 */
export function ApproveButton({
  frame,
  title,
  onPress,
  disabled,
}: {
  frame: ApprovalFrameSlots;
  title: string;
  onPress: () => void;
  disabled: boolean;
}) {
  const { localize } = useI18n();
  const shownTitle = localize(title);
  const reasons = [frame.waitLine, frame.reachLine];
  const reasonShown = disabled && reasons.some((reason) => reason !== null);
  const spokenLabel = approveButtonSpokenLabel(shownTitle, disabled, reasons);
  const available = t('wc.approve.available', { button: shownTitle });
  const announcer = useRef<AvailabilityAnnouncer | null>(null);
  useEffect(() => {
    const created = createAvailabilityAnnouncer({
      announce: (message) => AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true }),
    });
    announcer.current = created;
    return () => {
      created.dispose();
      if (announcer.current === created) announcer.current = null;
    };
  }, []);
  useEffect(() => {
    announcer.current?.update({ disabled, reasonShown, message: available });
  }, [disabled, reasonShown, available]);
  return (
    <Button
      title={title}
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={spokenLabel}
    />
  );
}

/**
 * WalletConnect Verify result (threat-model N-06; see walletconnect.ts
 * describeVerifyContext), or the in-app browser's first-hand origin
 * (describeBrowserIdentity). Verified origins get a calm line; everything else
 * uses the warning style, and scam / mismatch add the explicit risk switch
 * that unlocks the approve buttons (same pattern as the simulation
 * override).
 */
export function IdentityBanner({
  identity,
  acknowledged,
  setAcknowledged,
  theme,
}: {
  identity: WcDappIdentity;
  acknowledged: boolean;
  setAcknowledged: (v: boolean) => void;
  theme: Theme;
}) {
  useI18n();
  // The sheet's first line, always present, takes the screen reader's focus
  // once when the sheet opens (pass p33-25a finding 1). It is one stop whose
  // spoken label says what opened and then the line itself, in full
  // ("New request: Sign typed data. Warning: ..."), so nothing above the
  // title is passed over. The focus is sent after the line's layout and a
  // settle delay (a11y.ts createOpeningFocus), as an accessibility "focus"
  // event (Android TYPE_VIEW_FOCUSED, iOS a layout-changed notification).
  const title = useContext(SheetTitleContext);
  const lineRef = useRef<View>(null);
  const opening = useRef<OpeningFocus | null>(null);
  useEffect(() => {
    const controller = createOpeningFocus({
      send: () => {
        if (lineRef.current) AccessibilityInfo.sendAccessibilityEvent(lineRef.current, 'focus');
      },
      schedule: (run, ms) => setTimeout(run, ms),
      cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    });
    opening.current = controller;
    return () => {
      controller.dispose();
      if (opening.current === controller) opening.current = null;
    };
  }, []);
  const warningLine = identity.status !== 'verified' && identity.status !== 'browser';
  // Spoken as drawn: the warning box shows the sentence through localize, the two plain lines as they are.
  const lineSpoken = warningLine ? spokenWarningText(localize(identity.message)) : identity.message;
  return (
    <>
      <View
        ref={lineRef}
        accessible
        accessibilityLabel={title !== null ? sheetOpeningSpokenLabel(title, lineSpoken) : lineSpoken}
        collapsable={false}
        onLayout={() => opening.current?.laidOut()}
      >
        {identity.status === 'verified' ? (
          <Text style={[styles.simulationOk, { color: theme.success }]}>{identity.message}</Text>
        ) : identity.status === 'browser' ? (
          // In-app browser (feature 79): a first-hand origin, stated plainly.
          // Neither the success colour (it says nothing about the site's
          // honesty) nor a warning (nothing is wrong with the request's origin).
          <Text style={[styles.simulationOk, { color: theme.text }]}>{identity.message}</Text>
        ) : (
          <WarningBox>{identity.message}</WarningBox>
        )}
      </View>
      {identity.siweGate ? <WarningBox>{identity.siweGate}</WarningBox> : null}
      {identity.requiresAcknowledgement ? (
        <ConsentSwitchRow
          look={consentSwitchLooks.standard}
          theme={theme}
          value={acknowledged}
          onValueChange={setAcknowledged}
          accessibilityLabel={t('wc.identity.approveAnyway')}
          textKey="wc.identity.approveAnyway"
        />
      ) : null}
    </>
  );
}

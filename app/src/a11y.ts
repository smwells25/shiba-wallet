/**
 * Pure helpers for what screen readers say (pass p20c, TalkBack findings).
 * No React Native imports, so scripts/check-devmode.mjs and the other
 * offline checks can load this file directly.
 *
 * Localisation (phase 22 item 6): the fixed words go through the string
 * table (./i18n), so a spoken label follows Settings → Language; in English
 * every function returns exactly what it did before.
 */
import { localize, t } from './i18n/index.ts';

/**
 * The spoken name of a text link: its visible text without the decorative
 * arrow and check mark ("Send ↗" → "Send", "Passkey ✓" → "Passkey"), so the
 * name a screen reader says is the text a sighted person sees (WCAG 2.2
 * success criterion 2.5.3 "Label in Name"); anything more goes in the hint.
 */
export function spokenLinkText(text: string): string {
  return localize(text.replace(/\s*[↗✓]\s*/g, ' ').replace(/\s+/g, ' ').trim());
}

/**
 * An address as the wallet shows it and as a screen reader should say it:
 * "0x772e…F44F" (the first six and last four characters). TalkBack read the
 * full 42 characters of a multisig address (pass p20c finding 5).
 */
export function spokenShortAddress(address: string): string {
  return address.length > 14 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

/**
 * The one spoken label of a Home token row (pass p20c finding 3): the
 * symbol, the row's second line, then the balance, in that order on every
 * row (TalkBack read the badge's symbol as a separate item, and wstETH's
 * balance before its Send link). The Send action follows as the row's
 * action, not as a separate element.
 */
export function tokenRowSpokenLabel(p: { symbol: string; subtitle: string; balance: string }): string {
  return `${p.symbol}, ${p.subtitle.replace(/ · /g, ', ')}. ${p.balance}`;
}

/**
 * A token symbol for speech, with its full name when the wallet knows one
 * that differs ("Liquid staked Ether 2.0 (stETH)"): TalkBack spelled
 * "STETH" and "WSTETH" letter by letter (pass p20c finding 6).
 */
export function spokenTokenName(symbol: string, name: string | null | undefined): string {
  const n = (name ?? '').trim();
  return n !== '' && n.toLowerCase() !== symbol.toLowerCase() ? `${n} (${symbol})` : symbol;
}

/**
 * The spoken label of a source link: the site's name, not the raw URL
 * ("https: 2 Slashapp.uniswap.org"). `https://docs.lido.fi/guides/x` →
 * "docs.lido.fi". An unparseable string is returned unchanged.
 */
export function spokenSiteName(url: string): string {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:@]+)/i.exec(url.trim());
  return m ? m[1]!.toLowerCase().replace(/^www\./, '') : url;
}

/**
 * The spoken label of an Apps site card (pass p20c finding 10): the host,
 * then what activating it does.
 */
export function appSiteCardSpokenLabel(origin: string): string {
  return `${spokenSiteName(origin)}, opens in the wallet's browser`;
}

/** The account switcher's line under an imported account's row. */
export const SWITCHER_IMPORTED_LINE = 'Imported key, Ethereum only — not backed up by your recovery phrase';

/**
 * The spoken label of a recovery-phrase or imported account's row in the
 * account switcher (pass p20c finding 5): the name, the short address the
 * row shows and, for an imported key, the row's warning line. The selected
 * row's ✓ is not part of it — "selected" comes from accessibilityState.
 */
export function switcherRowSpokenLabel(account: { name: string; evmAddress: string | null; imported?: boolean }): string {
  const parts = [account.name];
  if (account.evmAddress) parts.push(spokenShortAddress(account.evmAddress));
  if (account.imported) parts.push(SWITCHER_IMPORTED_LINE);
  return parts.join(', ');
}

/**
 * A saved contact's row as a screen reader says it: the name, then the short
 * address ("Burn, 0x0000…dEaD"); the row itself shows the full address
 * (pass p21a: TalkBack read all 42 characters of the Burn contact).
 */
export function contactRowSpokenLabel(contact: { name: string; address: string }): string {
  return `${contact.name}, ${spokenShortAddress(contact.address)}`;
}

/**
 * A sentence with every full Ethereum address in it shortened for speech
 * ("Balances of your regular account 0x772e…F44F"); TalkBack read the
 * 42-character address on the Staking screen (pass p20c finding 6).
 */
export function withShortAddresses(text: string): string {
  return text.replace(/0x[0-9a-fA-F]{40}\b/g, (a) => spokenShortAddress(a));
}

/**
 * The spoken label of a payload QR code (recovery records, guardian
 * approvals, multisig requests, approvals and records, the multisig
 * address): "QR code: Multisig signing request — part 1 of 2".
 */
export function payloadQrSpokenLabel(caption: string, label?: string): string {
  return `QR code: ${label ?? caption}`;
}

/**
 * The start of an Activity row's spoken label (pass p20c finding 12): the
 * transaction's sentence; or, for the second row of the same transaction
 * (a token transfer and its native leg are listed as two rows), "Same
 * transaction as the row above." instead of the same sentence again; or
 * the loading label while the sentence may still arrive.
 *
 * `sentenceAbove` (pass p24-solfix2 finding A) is the sentence of the row
 * above when it belongs to the same transaction. When this row has a
 * sentence of its OWN that differs from it — a Solana token transfer's rent
 * row ("In the same transaction, 0.00148844 test SOL also left this account
 * besides the network fee…") under its token row — the row says so and then
 * reads that sentence, which was visible but never spoken. Without
 * `sentenceAbove`, or with the same sentence, the lead is exactly as before.
 */
/**
 * The visible mask Hide amounts puts in place of an amount — exactly what
 * config/prefs.ts maskAmount returns (pinned equal in check-activity; this
 * module stays free of React Native imports, so it does not import prefs).
 */
export const AMOUNT_MASK = '••••';

/**
 * A text as a screen reader should hear it when Hide amounts has masked an
 * amount INSIDE it (pass p24-solhist finding 1). The visible mask "••••" is
 * four U+2022 BULLET characters, and TalkBack spoke a sentence such as
 * "Sent •••• USDC to 9WMg…471n" as "Sent 4 Bullet USDC to 9WMg…471n". Each
 * mask is spoken as the wording the row's own amount already uses under
 * Hide amounts, in parentheses: "Sent (amount hidden) USDC to 9WMg…471n".
 * Only the spoken form changes; the visible text keeps its "••••". A text
 * with no mask is returned unchanged.
 */
export function spokenMaskedText(text: string): string {
  if (!text.includes(AMOUNT_MASK)) return text;
  return text.split(AMOUNT_MASK).join(`(${t('activity.amountHidden')})`);
}

/**
 * The props that make a <Text> speak its masked amounts in words (phase 24
 * follow-up to pass p24-solhist finding 1): `{ accessibilityLabel }` with
 * the text through spokenMaskedText when the text holds the Hide-amounts
 * mask, else an empty object, so a Text with no mask keeps no label of its
 * own and is read exactly as before. Spread it on a Text whose visible
 * content can hold a mask: `<Text {...maskedSpokenProps(line)}>{line}</Text>`.
 * Pass the string exactly as the Text shows it. The visible text never
 * changes. Where a Text already builds an accessibilityLabel from the same
 * string, call spokenMaskedText on that label instead.
 */
export function maskedSpokenProps(text: string): { accessibilityLabel?: string } {
  return text.includes(AMOUNT_MASK) ? { accessibilityLabel: spokenMaskedText(text) } : {};
}

export function activityRowSpokenLead(p: {
  sentence: string | null;
  loading: boolean;
  sameAsAbove: boolean;
  loadingLabel: string;
  sentenceAbove?: string | null;
}): string {
  // Compared as shown (with any mask), spoken with the mask in words.
  if (p.sameAsAbove) {
    const own = p.sentence !== null && p.sentence !== '' && p.sentenceAbove !== undefined && p.sentence !== p.sentenceAbove;
    return own ? `${t('activity.row.sameAsAbove')} ${spokenMaskedText(p.sentence as string)}. ` : `${t('activity.row.sameAsAbove')} `;
  }
  if (p.sentence) return `${spokenMaskedText(p.sentence)}. `;
  return p.loading ? `${p.loadingLabel}. ` : '';
}

/**
 * The network fee as an Activity row speaks it (pass p24-solfix2 finding A:
 * the row shows "fee 0.000005 test SOL" but its label never said it): the
 * row's visible words — "fee", the amount, the coin — or "fee hidden" under
 * Hide amounts; '' for a row with no fee.
 */
export function activityRowSpokenFee(p: { fee: string | null; symbol: string; hidden: boolean }): string {
  if (p.fee === null) return '';
  return p.hidden ? t('activity.row.feeHidden') : `${t('activity.row.fee')} ${p.fee} ${p.symbol}`;
}

/**
 * The style of a field label that is present for screen readers but not
 * drawn (pass p20d finding 1): the "visually hidden" pattern — a 1×1 box
 * clipping its text, with transparent text. Since pass p21e it is in the
 * layout flow, directly above its field (see the comment in the style).
 *
 * Why not opacity 0, zero size or display "none": Android resolves a
 * field's accessibilityLabelledBy by searching the native view hierarchy
 * for the view whose nativeID matches (RN 0.86.3
 * ReactAccessibilityDelegate.kt:91–97 → ReactFindViewUtil.kt findView,
 * :48–62, which walks every child whatever its visibility) and hands that
 * view to AccessibilityNodeInfo.setLabeledBy, so the label must exist as a
 * native view — a Text always forms one (ConcreteViewShadowNode.h:73 sets
 * FormsView and ParagraphShadowNode.h:42–57 keeps it, so Fabric never
 * flattens it away), and nativeID is stored on it by
 * BaseViewManager.setNativeId (:309–314). What TalkBack then does with the
 * labelling view is Android's and TalkBack's code, not React Native's: RN
 * maps display "none" to View.INVISIBLE (SurfaceMountingManager.kt:863–864), and a
 * view that is invisible, fully transparent (alpha 0, BaseViewManager.setOpacity
 * :268–271 sets View.alpha) or of zero size may be treated as not shown to
 * the user. Keeping alpha 1, a real 1×1 size and VISIBLE is the
 * conservative choice; the text is hidden by the clip and the transparent
 * colour instead. (Pass p21a confirmed on the emulator that a field
 * labelled by such a view reads "Edit box for <label>". Pass p21b showed
 * that marking the view importantForAccessibility "no" loses that name, so
 * the view keeps the default importance and reads as the field's caption —
 * components.tsx HiddenFieldLabel.)
 */
export const HIDDEN_FIELD_LABEL_STYLE = {
  // In the layout flow, NOT absolutely positioned (pass p21e finding B2a):
  // an absolute node sat at its View's top-left, i.e. INSIDE the field's
  // bounds, and TalkBack then read it AFTER the field. In the flow, as the
  // first child of a plain View holding only it and the field, it is a 1×1
  // line ABOVE the field (the field moves down by that one point), so both
  // the view order and the on-screen position put it first.
  width: 1,
  height: 1,
  overflow: 'hidden',
  color: 'transparent',
} as const;

/**
 * When a refusal box should take the screen reader's focus (pass p20d
 * finding 2). The pass found the focus moved for a refusal shown at once
 * (the Review button stays on screen) but not for one shown after the
 * asynchronous review: while the review runs the form replaces Review with
 * a spinner, the screen reader's focus is lost with it, and a focus event
 * sent the moment the box is committed is overtaken by the screen reader
 * placing its focus again. So the focus is sent only after the box has
 * been laid out (its onLayout), and then after a short settle delay
 * (ANNOUNCE_FOCUS_SETTLE_MS, a judgement, not a documented figure), never
 * at commit time. A text change on a box that is already laid out (a second
 * refusal with other figures; the size may not change, so no new onLayout)
 * schedules the focus at once.
 *
 * Pure (no React Native): `send` moves the focus, `schedule` / `cancel`
 * wrap setTimeout, so the checks drive it with fakes.
 */
export const ANNOUNCE_FOCUS_SETTLE_MS = 250;

export interface AnnounceFocus {
  /** The box's spoken text is now `text` (null: the box is gone). */
  textChanged(text: string | null): void;
  /** The box has been laid out (its onLayout ran). */
  laidOut(): void;
  /** The box unmounts: nothing more is sent. */
  dispose(): void;
}

export function createAnnounceFocus(deps: {
  send: () => void;
  schedule: (run: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  settleMs?: number;
}): AnnounceFocus {
  const settle = deps.settleMs ?? ANNOUNCE_FOCUS_SETTLE_MS;
  let text: string | null = null;
  let laidOutOnce = false;
  let pending = false;
  let handle: unknown = null;
  let disposed = false;
  const clear = () => {
    if (handle !== null) deps.cancel(handle);
    handle = null;
  };
  const fire = () => {
    clear();
    pending = false;
    handle = deps.schedule(() => {
      handle = null;
      if (!disposed && text !== null) deps.send();
    }, settle);
  };
  return {
    textChanged(next) {
      if (disposed || next === text) return;
      text = next;
      if (next === null) {
        pending = false;
        laidOutOnce = false;
        clear();
        return;
      }
      if (laidOutOnce) fire();
      else pending = true;
    },
    laidOut() {
      if (disposed) return;
      laidOutOnce = true;
      if (pending && text !== null) fire();
    },
    dispose() {
      disposed = true;
      clear();
    },
  };
}

/**
 * The hint of a chain card's Send link on Home (pass p20d finding 6): the
 * coin as the wallet names it on that network — "Sends test ETH" on a test
 * network, never a hard-coded "ETH".
 */
export function sendLinkHint(displaySymbol: string): string {
  return t('home.link.send.hint', { symbol: displaySymbol });
}

/**
 * The Send link of a Solana token row on Home (and its button on the Solana
 * tokens screen), naming the network (pass p24-unblock finding 5: the
 * Ethereum token row and the Solana token row both read "Send USDC", so a
 * screen reader — and the pass's driver — could not tell which network a
 * link sends on). `networkLabel` is the network's own name
 * (spl-tokens.ts solanaNetworkLabel: "Solana" or "Solana devnet").
 */
export function solanaTokenSendLinkText(symbol: string, networkLabel: string): string {
  return t('home.solanaToken.send', { symbol, network: networkLabel });
}

/** The hint of that link: "Sends USDC on Solana devnet". */
export function solanaTokenSendLinkHint(symbol: string, networkLabel: string): string {
  return t('home.solanaToken.send.hint', { symbol, network: networkLabel });
}

/**
 * iOS ONLY since pass p21e (finding B2c): on Android the switcher's polite
 * live region already speaks the line when it appears on open (the sizes
 * are reset on open, so it always appears after the first measurement), and
 * this announcement repeated it; AccountSwitcher.tsx uses it only where no
 * live region exists (VoiceOver).
 *
 * "More accounts below — scroll the list." spoken ONCE each time the account
 * switcher opens with rows below the fold (pass p21a finding 7). The
 * always-mounted live region under the list (AccountSwitcher.tsx) was not
 * spoken when the switcher opened — its content arrives with the new
 * window, so TalkBack reports it only as part of the window-state event —
 * nor when the expander opened (the overflow state does not change); it was
 * spoken only when the line reappeared after scrolling back up. The live
 * region stays for that reappearance; this adds one announcement per open.
 *
 * The decision is taken at the first MEASURED state after `opened()` (the
 * list's height and its content's height both known): with overflow, one
 * announcement is scheduled after SWITCHER_OVERFLOW_ANNOUNCE_DELAY_MS, and
 * sent only if the list still overflows and is still open then; without
 * overflow, nothing — and nothing later in the same open either (the
 * expander or a scroll changing the overflow is the live region's job).
 * The delay is a judgement, not a documented figure: it lets the screen
 * reader's own reading of the newly opened window start first.
 *
 * Pure (no React Native): `announce` is
 * AccessibilityInfo.announceForAccessibility in the app, a counter in the
 * checks; `schedule` / `cancel` wrap setTimeout.
 */
export const SWITCHER_OVERFLOW_ANNOUNCE_DELAY_MS = 500;

export interface OverflowAnnouncer {
  /** The switcher opened: the next measured state decides. */
  opened(): void;
  /** The latest sizes: `measured` once both heights are known. */
  update(state: { measured: boolean; overflows: boolean }): void;
  /** The switcher closed: a scheduled announcement is dropped. */
  closed(): void;
  /** The component unmounts. */
  dispose(): void;
}

export function createOverflowAnnouncer(deps: {
  message: string;
  announce: (message: string) => void;
  schedule: (run: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  delayMs?: number;
}): OverflowAnnouncer {
  const delay = deps.delayMs ?? SWITCHER_OVERFLOW_ANNOUNCE_DELAY_MS;
  let deciding = false;
  let overflowsNow = false;
  let handle: unknown = null;
  let disposed = false;
  const clear = () => {
    if (handle !== null) deps.cancel(handle);
    handle = null;
  };
  const close = () => {
    deciding = false;
    overflowsNow = false;
    clear();
  };
  return {
    opened() {
      close();
      deciding = !disposed;
    },
    update({ measured, overflows }) {
      overflowsNow = measured && overflows;
      if (!deciding || !measured) return;
      deciding = false;
      if (!overflows) return;
      handle = deps.schedule(() => {
        handle = null;
        if (!disposed && overflowsNow) deps.announce(deps.message);
      }, delay);
    },
    closed: close,
    dispose() {
      disposed = true;
      close();
    },
  };
}

/**
 * The accessibility props of the part of the window that lies behind a sheet
 * drawn over it (pass p33-25a findings 1, 2 and 6). The WalletConnect
 * approval sheet and its sent view are positioned views inside the app's own
 * window, not a separate native window (WcApprovalSheet.tsx explains why), so
 * a screen reader could reach every element of the screen behind them: focus
 * stayed behind when a sheet opened, was thrown back there while the sheet
 * scrolled, and the test-network banner sat between Sign and Reject.
 *
 * While a sheet is shown, the view that holds the screen behind it is marked
 * so that neither it nor any of its descendants is reported to a screen
 * reader: on Android `importantForAccessibility: 'no-hide-descendants'`
 * (react-native 0.86.3 BaseViewManager.java setImportantForAccessibility maps
 * it to View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS), on iOS
 * `accessibilityElementsHidden` (RCTViewComponentView.mm sets the native
 * accessibilityElementsHidden). Both keys are always returned, so taking the
 * sheet away sets them back explicitly ('auto' and false), and the view is
 * the same element whether or not a sheet is shown, so the screen behind is
 * never remounted. Nothing is drawn differently.
 *
 * This does not stop a hardware keyboard from moving the input focus behind
 * the sheet: Android's keyboard focus follows View.isFocusable and a
 * ViewGroup's descendantFocusability, which no React Native prop sets.
 */
export function behindSheetA11yProps(sheetShown: boolean): {
  importantForAccessibility: 'no-hide-descendants' | 'auto';
  accessibilityElementsHidden: boolean;
} {
  return sheetShown
    ? { importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true }
    : { importantForAccessibility: 'auto', accessibilityElementsHidden: false };
}

/**
 * A warning as a screen reader says it on the approval sheet (pass p33-25a
 * finding 4: no warning box was announced as a warning): "Warning: " and the
 * sentence exactly as shown, with any Hide-amounts mask in words. The same
 * spoken prefix the risk lines and the spending-limit lines already use
 * ('spoken.warning'). It is a word in the string table rather than
 * accessibilityRole "alert": on Android that role only sets the role
 * description to React Native's own resource string "Alert"
 * (ReactAccessibilityDelegate.kt setRole, values/strings.xml
 * alert_description), which follows the phone's language and not the app's,
 * and on iOS React Native adds a spoken word only for the checkbox and radio
 * roles (RCTViewComponentView.mm accessibilityValue) and its older view
 * manager maps "alert" to UIAccessibilityTraitNone (RCTViewManager.m).
 * Nothing of the sentence is left out.
 */
export function spokenWarningText(text: string): string {
  return spokenMaskedText(t('spoken.warning', { text }));
}

/**
 * The one spoken label of a label-and-value row on the approval sheet (pass
 * p33-25a finding 5: every row was two stops): the label, then the value in
 * full, with any Hide-amounts mask in words. The value is NEVER shortened
 * here: for a person who cannot see the screen this is the only text there
 * is, so a payee, a token contract, an amount, a digest or a message is
 * spoken whole, exactly as drawn.
 */
export function spokenRowLabel(label: string, value: string): string {
  return `${label}: ${spokenMaskedText(value)}`;
}

/**
 * The spoken label of a request's approving button while it is held back
 * (pass p33-25a finding 3): its visible title, then every line the sheet's
 * footer shows to say why ('wc.wait.earlier', 'wc.reach.end', 'wc.reach.top',
 * 'wc.reach.both'), in the footer's order. When the button can be pressed or
 * no such line is shown, the label is the plain title, given explicitly and
 * never left out (slice p33-25d, from pass p33-25c): on Android React Native
 * 0.86.3 does not clear a view's content description when its label is
 * taken away (BaseViewManager.java updateViewContentDescription sets the
 * description only when it has something to set), so a button released
 * without a label of its own went on being spoken with the reason of the
 * hold that had ended. The
 * held-back state itself is the button's accessibilityState disabled
 * (components.tsx Button), which React Native turns into
 * AccessibilityNodeInfo.isEnabled false on Android
 * (ReactAccessibilityDelegate.kt setState) and the not-enabled trait on iOS.
 *
 * In the label rather than accessibilityHint: on Android React Native 0.86.3
 * hands a hint to the node as its tooltip text
 * (ReactAccessibilityDelegate.kt onInitializeAccessibilityNodeInfo,
 * `info.tooltipText = accessibilityHint`), and whether TalkBack speaks a
 * tooltip, and when, is TalkBack's own behaviour, not established here.
 */
export function approveButtonSpokenLabel(
  title: string,
  disabled: boolean,
  reasons: readonly (string | null)[],
): string {
  if (!disabled) return title;
  const shown = reasons.filter((r): r is string => r !== null && r !== '');
  return shown.length === 0 ? title : `${title}. ${shown.join(' ')}`;
}

/**
 * Says once that a request's approving button can now be pressed (pass
 * p33-25a finding 3: nothing was said when it became available). It speaks
 * only after the button was held back WITH a reason on screen, so a request
 * that fits without scrolling, whose button becomes available at the first
 * measurement, opens without the sentence; every later release after a
 * hold with a reason is said again (a warning that appears takes the button
 * away and says why, slice p32-1k; reaching the end again releases it).
 *
 * Pure (no React Native): `announce` is
 * AccessibilityInfo.announceForAccessibilityWithOptions in the app, a list in
 * the checks. It decides nothing about the button: what it is told is the
 * button's state as the sheet already computed it.
 */
export interface AvailabilityAnnouncer {
  /** The button's state after a render: held back or not, a reason shown or not, and the sentence to say. */
  update(state: { disabled: boolean; reasonShown: boolean; message: string }): void;
  /** The button unmounts (the busy indicator replaced it, or the request left the sheet). */
  dispose(): void;
}

export function createAvailabilityAnnouncer(deps: { announce: (message: string) => void }): AvailabilityAnnouncer {
  let armed = false;
  let disposed = false;
  return {
    update({ disabled, reasonShown, message }) {
      if (disposed) return;
      if (disabled) {
        if (reasonShown) armed = true;
        return;
      }
      if (!armed) return;
      armed = false;
      deps.announce(message);
    },
    dispose() {
      disposed = true;
      armed = false;
    },
  };
}

/**
 * The spoken label of the first line of a request sheet (pass p33-25a finding
 * 1: a sheet opened without a word): "New request: Sign typed data." and the
 * line itself, so the one utterance a screen reader makes when its focus is
 * moved there on opening says what opened and is still the first line of the
 * sheet. The first line is always the request's origin line (the verified
 * origin, the in-app browser's site or the unverified-origin warning), which
 * comes above the title; focus goes to it and not to the title so that
 * nothing above the title is passed over.
 */
export function sheetOpeningSpokenLabel(title: string, line: string): string {
  return t('wc.sheet.opening', { title, line });
}

/**
 * When a request sheet moves the screen reader's focus to its first line
 * (pass p33-25a finding 1). Once per request: after the line has been laid
 * out (its onLayout) and a settle delay (ANNOUNCE_FOCUS_SETTLE_MS, the same
 * judgement as createAnnounceFocus, not a documented figure), never at commit
 * time, and never again for the same request, whatever re-renders follow.
 *
 * Pure (no React Native): `send` is AccessibilityInfo.sendAccessibilityEvent
 * with "focus" in the app (react-native 0.86.3: Android
 * FabricUIManager.java sendAccessibilityEventFromJS maps "focus" to
 * AccessibilityEvent.TYPE_VIEW_FOCUSED; iOS RCTMountingManager.mm posts
 * UIAccessibilityLayoutChangedNotification with the view), and `schedule` /
 * `cancel` wrap setTimeout.
 */
export interface OpeningFocus {
  /** The line has been laid out (its onLayout ran). */
  laidOut(): void;
  /** The sheet unmounts: nothing more is sent. */
  dispose(): void;
}

export function createOpeningFocus(deps: {
  send: () => void;
  schedule: (run: () => void, ms: number) => unknown;
  cancel: (handle: unknown) => void;
  settleMs?: number;
}): OpeningFocus {
  const settle = deps.settleMs ?? ANNOUNCE_FOCUS_SETTLE_MS;
  let scheduled = false;
  let disposed = false;
  let handle: unknown = null;
  return {
    laidOut() {
      if (disposed || scheduled) return;
      scheduled = true;
      handle = deps.schedule(() => {
        handle = null;
        if (!disposed) deps.send();
      }, settle);
    },
    dispose() {
      disposed = true;
      if (handle !== null) deps.cancel(handle);
      handle = null;
    },
  };
}

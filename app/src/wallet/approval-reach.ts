/**
 * Whether the whole of a WalletConnect request has been on screen
 * (components/WcApprovalSheet.tsx, slice p32-1k).
 *
 * WHY. The approval sheet keeps Sign and Reject (and every other request's
 * buttons) in a footer below its scrolling content, so that a warning that
 * appears while the sheet is open cannot push Reject off the screen (pass
 * p32-1h, finding 1). Until then the buttons were the last thing in the
 * scrolling content, so nobody could approve a request without having
 * scrolled past every line and warning of it. This module keeps that
 * property: the approving button may be pressed only once the content's end
 * has been on screen during this request (at once when the content fits
 * without scrolling). Reject is never held back by it.
 *
 * CONTENT THAT CHANGES WHILE THE SHEET IS OPEN. Several parts of the sheet
 * appear or change after it opened, in different places: the typed-data card
 * and the Sign-In with Ethereum card near the top gain or lose warnings as
 * their clock moves (wallet/approval-clock.ts) and when the recipient lookups
 * answer; the payment line of wallet_sendCalls near the top changes with the
 * same clock; the fee rows, the balance-change preview, the risk warnings and
 * the spending-limit notice lower down arrive after the quote and its
 * lookups; a re-quote adds a note above the fee rows; choosing the smart
 * account or a passkey adds lines in the middle. The sheet can see only the
 * height of its content, not where the change was, so a change that adds a
 * warning above the part on screen looks the same as one below it. Therefore
 * every change of the content's height clears what has been seen, keeps only
 * what is on screen at that moment, and the approving button waits again
 * until the record reaches both the content's top and its end. Moving through
 * the content is continuous (a scroll, a fling or a screen reader's page
 * step), so a record that reaches from the top to the end has had every part
 * of the content on screen in between. A change that keeps the height (a
 * text replaced by another of the same height) cannot be seen this way.
 *
 * This module is plain TypeScript with no React or React Native import, so
 * that the check scripts can test the rule under Node. Heights and offsets
 * are in layout points, as React Native reports them.
 */

/**
 * How close to an edge of the content counts as having reached it. The
 * sheet's content container has a padding of 24 points on every side
 * (styles.content in WcApprovalSheet.tsx), so a viewport whose bottom is
 * within 25 points of the content's end shows the last line whole, give or
 * take one point of rounding. It is this wide because a screen reader that
 * moves to the last element scrolls only until that element is visible, not
 * into the padding below it.
 */
export const REACH_EDGE_SLACK = 25;

/**
 * A change of the content's height up to this size is rounding, not new
 * content. The smallest line the sheet adds (a 13-point hint with a 19-point
 * line height and the 14-point gap) is far larger.
 */
export const REACH_CHANGE_TOLERANCE = 2;

/** What the sheet knows about one request's content and what of it has been on screen. */
export interface ReachState {
  /** The request this record belongs to (the queue item's key). */
  readonly key: string;
  /** The content's height (padding included), or null while unknown or after a nonsense measurement. */
  readonly contentHeight: number | null;
  /** The last valid content height, against which a change is measured. */
  readonly lastValidContentHeight: number | null;
  /** The height of the scroll view's visible area, or null while unknown or after a nonsense measurement. */
  readonly viewportHeight: number | null;
  /** The last reported scroll offset (a new scroll view starts at 0). */
  readonly offset: number;
  /** The highest and lowest content positions on screen since the record was last cleared, or null. */
  readonly seenTop: number | null;
  readonly seenBottom: number | null;
}

/** One measurement from the scroll view. */
export type ReachObservation =
  /** The scroll view's own layout height (onLayout). */
  | { readonly kind: 'viewport'; readonly height: number }
  /** The content container's height (onContentSizeChange). */
  | { readonly kind: 'content'; readonly height: number }
  /** The scroll offset (onScroll). */
  | { readonly kind: 'scroll'; readonly offset: number };

/** Why the approving button cannot be pressed yet, or null when it can. */
export type ReachMissing = 'measuring' | 'end' | 'top' | 'both';

export interface ReachStatus {
  readonly allowed: boolean;
  readonly missing: ReachMissing | null;
}

/** A new request: nothing measured, nothing seen, the scroll view at its top. */
export function startReach(key: string): ReachState {
  return {
    key,
    contentHeight: null,
    lastValidContentHeight: null,
    viewportHeight: null,
    offset: 0,
    seenTop: null,
    seenBottom: null,
  };
}

/** A height that can describe something on screen: a finite number above zero. */
function validHeight(value: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * The record after one measurement. A record that belongs to another request
 * is discarded first, so a new request always starts unread.
 */
export function observeReach(state: ReachState, key: string, observation: ReachObservation): ReachState {
  let next: ReachState = state.key === key ? state : startReach(key);
  switch (observation.kind) {
    case 'viewport':
      next = { ...next, viewportHeight: validHeight(observation.height) ? observation.height : null };
      break;
    case 'content': {
      if (!validHeight(observation.height)) {
        next = { ...next, contentHeight: null };
        break;
      }
      const before = next.lastValidContentHeight;
      const changed = before !== null && Math.abs(observation.height - before) > REACH_CHANGE_TOLERANCE;
      next = {
        ...next,
        contentHeight: observation.height,
        lastValidContentHeight: observation.height,
        // Something was added, removed or replaced somewhere in the content:
        // only what is on screen now counts as seen (recorded below).
        ...(changed ? { seenTop: null, seenBottom: null } : {}),
      };
      break;
    }
    case 'scroll':
      if (typeof observation.offset !== 'number' || !Number.isFinite(observation.offset)) return next;
      next = { ...next, offset: observation.offset };
      break;
  }
  return recordVisible(next);
}

/** Adds what is on screen now to the record, when both heights are known. */
function recordVisible(state: ReachState): ReachState {
  const content = state.contentHeight;
  const viewport = state.viewportHeight;
  if (content === null || viewport === null) return state;
  // The scroll view never shows less than its top or more than its end (an
  // iOS bounce reports offsets beyond either edge, and a scroll view whose
  // content shrank shows its new end before the new offset is reported). The
  // bottom may lie past the end when the content is shorter than the view.
  const top = Math.min(Math.max(state.offset, 0), Math.max(content - viewport, 0));
  const bottom = top + viewport;
  const seenTop = state.seenTop === null ? top : Math.min(state.seenTop, top);
  const seenBottom = state.seenBottom === null ? bottom : Math.max(state.seenBottom, bottom);
  if (seenTop === state.seenTop && seenBottom === state.seenBottom) return state;
  return { ...state, seenTop, seenBottom };
}

/**
 * Whether the approving button of request `key` may be pressed: the record
 * belongs to that request, both heights are valid now, and since the last
 * change the record reaches from the content's top to its end.
 */
export function reachStatus(state: ReachState, key: string): ReachStatus {
  if (
    state.key !== key ||
    state.contentHeight === null ||
    state.viewportHeight === null ||
    state.seenTop === null ||
    state.seenBottom === null
  ) {
    return { allowed: false, missing: 'measuring' };
  }
  const topSeen = state.seenTop <= REACH_EDGE_SLACK;
  const endSeen = state.seenBottom >= state.contentHeight - REACH_EDGE_SLACK;
  if (topSeen && endSeen) return { allowed: true, missing: null };
  return { allowed: false, missing: topSeen ? 'end' : endSeen ? 'top' : 'both' };
}

/** Two statuses that draw the same footer. */
export function sameReachStatus(a: ReachStatus, b: ReachStatus): boolean {
  return a.allowed === b.allowed && a.missing === b.missing;
}

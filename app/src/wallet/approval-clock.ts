/**
 * The clock of the WalletConnect approval sheet (components/WcApprovalSheet.tsx).
 *
 * Several parts of the sheet show text that depends on the current time: the
 * typed-data card ("Usable before 2026-12-21 01:24 UTC (in 5 min)", the
 * warning that an authorization's window has already passed, the purchase
 * card of the personal-agent demonstration), the Sign-In with Ethereum card
 * ("Expires ... (in 5 min)", the expired and not-yet-valid warnings) and the
 * payment line of the wallet_sendCalls annotators. A request can stay on the
 * sheet for minutes, so each of these reads the time again while it is shown
 * (slice p32-1g: a typed-data card left open three minutes still said "in 5
 * min" for a time two minutes away).
 *
 * This module is plain TypeScript with no React or React Native import, so
 * that the check scripts can drive it under Node with fake timers.
 */

/**
 * How often the sheet reads the time again while a request is shown.
 *
 * The relative times are given in whole minutes (or hours, or days), so a
 * reading at most five seconds old shows the same text as an exact one
 * except within five seconds of a change. The warnings that depend on the
 * time (a window or an approval that has just ended, an authorization that
 * has just become usable) appear or go at most five seconds late. These
 * texts are informational: none of them decides by itself whether a
 * request may be signed, and the time recorded for a signed request is
 * read when it is signed, not from this clock. Since slice p32-1k they
 * can still take the approving button away for a moment: a warning that
 * appears or goes changes the height of the sheet's content, and the
 * sheet then asks the user to scroll through the request again
 * (wallet/approval-reach.ts; seen on the emulator in pass p32-1l). Five
 * seconds is also the interval the payment line used before this module
 * existed, so the sheet keeps one rhythm.
 */
export const APPROVAL_SHEET_CLOCK_MS = 5_000;

/** The time source and the timer functions; replaced by fakes in the checks. */
export interface ClockTimers {
  now: () => number;
  setInterval: (run: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
}

const SYSTEM_TIMERS: ClockTimers = {
  now: () => Date.now(),
  setInterval: (run, ms) => setInterval(run, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

/**
 * Calls `onTick` with the current time in milliseconds since the epoch
 * every `intervalMs`, and returns the function that stops it. Shaped for an
 * effect: `useEffect(() => startApprovalClock(setNowMs), [])` starts the
 * clock when the component is shown and stops it when the component goes
 * away (another request, or the sheet closed). It does not call `onTick`
 * at once: the component's first value comes from its own state
 * initializer.
 */
export function startApprovalClock(
  onTick: (nowMs: number) => void,
  intervalMs: number = APPROVAL_SHEET_CLOCK_MS,
  timers: ClockTimers = SYSTEM_TIMERS,
): () => void {
  const handle = timers.setInterval(() => onTick(timers.now()), intervalMs);
  return () => timers.clearInterval(handle);
}

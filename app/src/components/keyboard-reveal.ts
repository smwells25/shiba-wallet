/**
 * Where a scroll view should scroll so that the focused text field is fully
 * visible again once the Android keyboard has opened (slice p29-O). Pure, so
 * the offline checks can run it; src/components/ScrollView.tsx measures the
 * field and the scroll view and calls it.
 *
 * Why it is needed, as measured in Expo Go on the Android emulator (pass
 * p29-emu2, slice p29-O): the window resizes for the keyboard, and a scroll
 * view inside a native-stack screen gets its new height in two steps, first
 * the height of the whole stack (the screen's header still counted, 147 px
 * on that device) and a moment later the real height under the header.
 * Android's ScrollView.onSizeChanged (AOSP android14-release
 * core/java/android/widget/ScrollView.java 1794-1810) starts a smooth scroll
 * that brings the focused field into the first, too tall, height; at the
 * second size change the field is, part-way through that animation, outside
 * the old visible area, so onSizeChanged does not scroll again and the
 * animation ends with the field as far below the visible area as the header
 * is tall: behind the TESTNET banner and the top of the keyboard.
 */

/** Extra room left between the field and the edge of the visible area, in dp. */
export const KEYBOARD_REVEAL_MARGIN = 8;

/**
 * How long to wait after the keyboard opened, or after the scroll view's
 * last size change while it is open, before measuring. Longer than the
 * 250 ms of Android's own smooth scroll (OverScroller's default duration),
 * so the native scroll has finished and the measurements are final.
 */
export const KEYBOARD_SETTLE_MS = 350;

/** Measurements in dp, as React Native's measure callbacks report them. */
export type RevealMeasurements = {
  /** The field's top inside the scroll view's content (measureLayout). */
  fieldTop: number;
  /** The field's height. */
  fieldHeight: number;
  /** The field's top in window coordinates (measureInWindow). */
  fieldWindowTop: number;
  /** The scroll view's own top in window coordinates (measureInWindow). */
  viewportWindowTop: number;
  /** The scroll view's visible height (measureInWindow). */
  viewportHeight: number;
};

/**
 * The content offset to scroll to, or null when the field is already fully
 * visible (then nothing is done, so a field that Android placed correctly is
 * left where it is). A field below the visible area ends KEYBOARD_REVEAL_MARGIN
 * above its bottom; a field above it, or one taller than the visible area,
 * starts KEYBOARD_REVEAL_MARGIN below its top.
 */
export function keyboardRevealOffset(m: RevealMeasurements): number | null {
  const values = [m.fieldTop, m.fieldHeight, m.fieldWindowTop, m.viewportWindowTop, m.viewportHeight];
  if (!values.every(Number.isFinite) || m.viewportHeight <= 0 || m.fieldHeight <= 0) return null;
  // The current content offset, read from where the field shows on screen.
  const scrolled = m.fieldTop - (m.fieldWindowTop - m.viewportWindowTop);
  const visibleBottom = scrolled + m.viewportHeight;
  const fieldBottom = m.fieldTop + m.fieldHeight;
  // Half a dp of tolerance for rounding between pixels and dp.
  const hiddenBelow = fieldBottom - visibleBottom > 0.5;
  const hiddenAbove = scrolled - m.fieldTop > 0.5;
  if (!hiddenBelow && !hiddenAbove) return null;
  if (hiddenAbove || m.fieldHeight + 2 * KEYBOARD_REVEAL_MARGIN > m.viewportHeight) {
    return Math.max(0, m.fieldTop - KEYBOARD_REVEAL_MARGIN);
  }
  return fieldBottom + KEYBOARD_REVEAL_MARGIN - m.viewportHeight;
}

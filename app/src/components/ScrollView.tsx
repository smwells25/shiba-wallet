import React from 'react';
import { Platform, ScrollView as NativeScrollView, TextInput, type LayoutChangeEvent, type ScrollViewProps } from 'react-native';
import { KEYBOARD_SETTLE_MS, keyboardRevealOffset } from './keyboard-reveal';

/**
 * The app's ScrollView: React Native's own on iOS and web, and on Android
 * the same component with one addition, so a focused text field does not end
 * up hidden once the keyboard has opened (slice p29-O; pass p29-emu2 found
 * the field behind the TESTNET banner in 11 of 19 forms). Every screen and
 * component imports ScrollView from here instead of from react-native
 * (check-notes.mjs enforces it), so the JSX and every prop stay as they were.
 *
 * The Android addition. When the keyboard opens, the window resizes and the
 * scroll view becomes shorter; Android then scrolls the focused field into
 * view itself, but it measures against a height that still includes the
 * screen's header and so leaves the field just below the visible area (the
 * measurements and the reason are in keyboard-reveal.ts). Each time the
 * scroll view's own layout changes while a field inside it has focus, this
 * component waits until the layout and Android's own scroll have settled,
 * measures the field and the scroll view, and scrolls only if the field is
 * not fully visible. A field in another scroll view is left alone: React
 * Native's measureLayout reports a failure when the field is not inside the
 * scroll view it is measured against. With the keyboard closed and no field
 * focused it does nothing, and it changes no layout.
 *
 * iOS is unaffected: there the export below is React Native's ScrollView
 * itself (Platform.OS, https://reactnative.dev/docs/0.86/platform), and the
 * iOS keyboard handling of slice p29-B (automaticallyAdjustKeyboardInsets on
 * the forms) is a prop passed through unchanged.
 */
const AndroidScrollView = React.forwardRef<NativeScrollView, ScrollViewProps>(function AndroidScrollView(
  { onLayout, ...props },
  forwardedRef,
) {
  const scrollView = React.useRef<NativeScrollView | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const setRef = React.useCallback(
    (instance: NativeScrollView | null) => {
      scrollView.current = instance;
      if (typeof forwardedRef === 'function') forwardedRef(instance);
      else if (forwardedRef) forwardedRef.current = instance;
    },
    [forwardedRef],
  );

  const revealFocusedField = React.useCallback(() => {
    timer.current = null;
    const view = scrollView.current;
    const host = view?.getNativeScrollRef();
    const field = TextInput.State.currentlyFocusedInput();
    if (!view || !host || !field) return;
    field.measureLayout(
      host,
      (_x, fieldTop, _width, fieldHeight) => {
        host.measureInWindow((_vx, viewportWindowTop, _vw, viewportHeight) => {
          field.measureInWindow((_fx, fieldWindowTop) => {
            const y = keyboardRevealOffset({ fieldTop, fieldHeight, fieldWindowTop, viewportWindowTop, viewportHeight });
            if (y !== null) view.scrollTo({ y, animated: true });
          });
        });
      },
      // The focused field is not inside this scroll view.
      () => undefined,
    );
  }, []);

  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const handleLayout = React.useCallback(
    (event: LayoutChangeEvent) => {
      onLayout?.(event);
      if (TextInput.State.currentlyFocusedInput() == null) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(revealFocusedField, KEYBOARD_SETTLE_MS);
    },
    [onLayout, revealFocusedField],
  );

  return <NativeScrollView {...props} ref={setRef} onLayout={handleLayout} />;
});

export const ScrollView: typeof NativeScrollView =
  Platform.OS === 'android' ? (AndroidScrollView as unknown as typeof NativeScrollView) : NativeScrollView;
// The instance type under the same name, as React Native's ScrollView class
// provides it, so `useRef<ScrollView>` in the screens keeps working.
// eslint-disable-next-line @typescript-eslint/no-redeclare -- a value and its instance type share the name on purpose (see above).
export type ScrollView = NativeScrollView;

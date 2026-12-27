import { useCallback, useId } from 'react';
import { Text } from 'react-native';
import { HIDDEN_FIELD_LABEL_STYLE } from '../a11y';
import { localizeIn } from '../i18n/index.ts';
import { useI18n } from '../i18n/useI18n.ts';

/**
 * What a screen reader needs to name a text field (pass p20c finding 1).
 *
 * TalkBack read every field's PLACEHOLDER (or, once filled, its value) and
 * never its visible label, even where an accessibilityLabel was set: React
 * Native gives the placeholder to Android as the EditText's hint
 * (ReactEditText.kt setPlaceholder, `hint = placeholder`, :563–568) and its
 * own accessibility code notes that an EditText's text wins over a content
 * description (ReactAccessibilityDelegate.kt :964–965). Android's way to
 * name a field after a visible label is "labeled by": TextInput passes
 * accessibilityLabelledBy to the native view (TextInput.js :729–730, :770),
 * BaseViewManager stores it (BaseViewManager.java :315–327) and the
 * delegate calls AccessibilityNodeInfo.setLabeledBy with the view whose
 * nativeID matches (ReactAccessibilityDelegate.kt :91–97). The typing says
 * "When the assistive technology focuses on the component with this
 * props, the text is read aloud" (ViewAccessibility.d.ts :221–227,
 * Android only). accessibilityLabel stays the name for VoiceOver on iOS.
 * accessibilityHint becomes the Android tooltip (ReactAccessibilityDelegate.kt
 * :86–89) and the iOS hint.
 */
export interface FieldA11y {
  accessibilityLabel: string;
  accessibilityLabelledBy?: string;
  accessibilityHint?: string;
}

/** The field props for a label; `labelId` is the nativeID of the visible label, when there is one. */
export function fieldA11y(label: string, opts: { labelId?: string; hint?: string } = {}): FieldA11y {
  return {
    accessibilityLabel: label,
    ...(opts.labelId !== undefined ? { accessibilityLabelledBy: opts.labelId } : {}),
    ...(opts.hint !== undefined ? { accessibilityHint: opts.hint } : {}),
  };
}

/**
 * Ties visible labels to their fields: `field(key, label, hint?)` returns
 * the props for the label's <Text> (a nativeID unique to this mounted
 * screen, from React's useId, so a second copy of the same screen further
 * down the stack cannot be found instead — Android looks the id up from the
 * window's root view, depth first, and takes the first match —
 * ReactAccessibilityDelegate.kt :93, ReactFindViewUtil.kt :48–60) and for the
 * <TextInput>. `key` only has to be unique within the component (for
 * example `guardian-${i}-weight`). Adds no view, so the layout is unchanged.
 */
export interface FieldLabel {
  /** The visible label text (render it inside the label's <Text>). */
  text: string;
  /** Spread on the visible label's <Text>. */
  label: { nativeID: string };
  /** Spread on the <TextInput>. */
  input: FieldA11y;
}

export function useFieldLabels(): (key: string, label: string, hint?: string) => FieldLabel {
  const base = useId();
  // Localisation (phase 22 item 6): a label or hint that is exactly an
  // English table entry is used in the chosen language, for the visible
  // label and the field's spoken name alike; call sites keep their English.
  const { language } = useI18n();
  return useCallback(
    (key: string, englishLabel: string, englishHint?: string): FieldLabel => {
      const label = localizeIn(language, englishLabel);
      const hint = englishHint === undefined ? undefined : localizeIn(language, englishHint);
      const nativeID = `field-${base}-${key}`;
      return {
        text: label,
        label: { nativeID },
        input: fieldA11y(label, { labelId: nativeID, ...(hint !== undefined ? { hint } : {}) }),
      };
    },
    [base, language],
  );
}

/**
 * A field's label for screen readers when the layout has no visible label
 * for it (pass p20d finding 1). TalkBack ignores a text field's
 * accessibilityLabel whenever the field has a placeholder or text (see
 * FieldA11y above), so a field needs a label VIEW to be "labelled by"; this
 * is that view, present in the native hierarchy (so Android's nativeID
 * lookup finds it) but not drawn: a11y.ts HIDDEN_FIELD_LABEL_STYLE (a 1×1
 * clipped box with transparent text — not opacity 0, zero size or display
 * "none", which may count as not shown to the user). Since pass p21e it is
 * IN the layout flow: a 1-point line directly above its field.
 *
 * A swipe stop that reads as the field's caption (pass p21b finding 1):
 * pass p21a made the 1×1 node importantForAccessibility "no" so it would
 * not be an extra TalkBack stop, and the emulator then showed that TalkBack
 * 14.2 does NOT read a not-important labelling node — the field read "Name.
 * Edit box" instead of "…Edit box for Contact name". The field's name
 * matters more than the extra stop, so the node is back at the default
 * importance (RN 0.86.3 BaseViewManager.java:472–483 maps only "no" /
 * "no-hide-descendants" to a lowered importance; without the prop the view
 * keeps Android's auto importance, and a Text with text is a speaking
 * node — ReactAccessibilityDelegate.kt:826–830). To make the stop harmless
 * it now behaves like a visible label: its accessibilityLabel is the SAME
 * text as the field's name, so TalkBack reads "Contact name", then "Name.
 * Edit box for Contact name", as it does for a field with a caption on
 * screen. The labelled-by lookup is unchanged
 * (ReactAccessibilityDelegate.kt:91–97 → ReactFindViewUtil.kt:47–62 match
 * the nativeID only). Still hidden from VoiceOver
 * (accessibilityElementsHidden, iOS only), which names the field by its
 * accessibilityLabel instead.
 *
 * Order: TalkBack orders by position as well as by the view tree. Pass p21a
 * found an absolutely positioned label read at its PARENT's top-left
 * ("Contact name" before the network chips above the field); pass p21e
 * found one anchored at the field's own top-left — inside the field's
 * bounds — read AFTER the field ("Paste the multisig record. Edit box for
 * Paste the multisig record", then "Paste the multisig record"). So the
 * label is now in the flow, and every call site renders it as the FIRST
 * child of a PLAIN View (no style, so no gap or row direction) that holds
 * it and, IMMEDIATELY after it, the field it names: its bounds are a 1×1
 * box above the field's, never inside them (the check-devmode source scan
 * fails otherwise). Most fields now have a visible caption instead (pass
 * p21b); the ones that keep a hidden label are the paste boxes whose
 * placeholder is their only visible description, so the placeholder stays
 * equal to the label and TalkBack still says the name more than once there
 * (pass p21e; changing the placeholder would leave sighted users without
 * the description — a visible caption is the alternative).
 *
 * Usage, with the same key and text as the field:
 *   <View>
 *     <HiddenFieldLabel field={fieldLabel('key', 'Label')} />
 *     <TextInput {...fieldLabel('key', 'Label').input} … />
 *   </View>
 * Prefer a visible label (the label's <Text> spreading `.label`) wherever
 * the design has room for one.
 */
export function HiddenFieldLabel({ field }: { field: FieldLabel }) {
  return (
    <Text {...field.label} accessibilityLabel={field.text} accessibilityElementsHidden style={HIDDEN_FIELD_LABEL_STYLE}>
      {field.text}
    </Text>
  );
}

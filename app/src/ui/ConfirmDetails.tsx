import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Theme } from '../theme';
import { useI18n } from '../i18n/useI18n.ts';
import { fontWeight, lineHeight, space, typeScale } from '../theme-tokens';
import { DetailRow, type DetailRowLook, type DetailRowSpoken } from './DetailRow';

/**
 * One line folded under "Details": a label-and-value row (drawn by DetailRow,
 * with the look the screen gives), a plain sentence, or a heading over the
 * lines that follow it.
 *
 * A sentence is drawn muted by default. `tone: 'text'` keeps a sentence that
 * a screen draws in the text colour today in that colour inside the fold, and
 * `selectable: true` lets its text be selected and copied, as a call line can
 * be today. A heading is drawn with the header role, so a screen reader can
 * still move to it by heading once the fold is open.
 *
 * WHY THIS IS DATA AND NOT ELEMENTS. The standing decision on the one confirm
 * layout (H-28 in docs/OPEN_ITEMS.md) is that nothing that warns, asks for an
 * action or names a risk to funds, keys or privacy is ever folded behind
 * "Details". The disclosure therefore takes only texts, never an element or
 * a component, so a notice, a consent switch, a simulation override or any
 * other control cannot be handed to it or drawn inside it. The union is
 * closed and lives here: a later change that needs another kind of line in
 * the fold (a link, a copy control) adds a kind to this type on purpose, and
 * scripts/check-confirm-pieces.mjs holds that no kind carries an element, a
 * component or a function. What that check cannot see is a warning sentence
 * passed as plain text; that stays the reviewers' and the screens' care.
 */
export type ConfirmDetailItem =
  | {
      readonly kind: 'row';
      readonly label: string;
      readonly value: string;
      readonly sub?: string | null;
      readonly mono?: boolean;
      readonly rowSpoken?: DetailRowSpoken;
      readonly labelSpoken?: DetailRowSpoken;
      readonly valueSpoken?: DetailRowSpoken;
      readonly subSpoken?: DetailRowSpoken;
    }
  | {
      readonly kind: 'line';
      readonly text: string;
      readonly spoken?: DetailRowSpoken;
      readonly selectable?: boolean;
      readonly tone?: 'muted' | 'text';
    }
  | {
      readonly kind: 'heading';
      readonly text: string;
      readonly spoken?: DetailRowSpoken;
    };

export type ConfirmDetailsProps = {
  /** The folded lines, in the order they are drawn. */
  items: readonly ConfirmDetailItem[];
  theme: Theme;
  /** The look of the rows, as for DetailRow (src/ui/detail-row-looks.ts). */
  look: DetailRowLook;
};

/**
 * The "Details" disclosure at the foot of a confirm: closed when the confirm
 * is drawn, opened and closed again by its control, and holding only the
 * lines it is given (ConfirmDetailItem). Whether it is open is not
 * remembered.
 *
 * The control is a button for a screen reader, named "Details", whose state
 * says whether it is expanded; its touch target is at least 48 by 48 dp. The
 * arrow beside the word is decoration and is hidden from a screen reader.
 */
export function ConfirmDetails({ items, theme, look }: ConfirmDetailsProps) {
  const [open, setOpen] = useState(false);
  const { t } = useI18n();
  const label = t('confirm.details');
  return (
    <View style={styles.block}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={label}
        onPress={() => setOpen((was) => !was)}
        style={styles.control}
      >
        <Text accessibilityElementsHidden importantForAccessibility="no" style={[styles.controlText, { color: theme.accent }]}>
          {open ? '▾' : '▸'}
        </Text>
        <Text style={[styles.controlText, { color: theme.accent }]}>{label}</Text>
      </Pressable>
      {open ? items.map((item, i) => detailItem(item, i, theme, look)) : null}
    </View>
  );
}

/** One folded line, drawn by its kind. */
function detailItem(item: ConfirmDetailItem, i: number, theme: Theme, look: DetailRowLook) {
  switch (item.kind) {
    case 'row':
      return (
        <DetailRow
          key={i}
          look={look}
          theme={theme}
          label={item.label}
          value={item.value}
          sub={item.sub ?? null}
          mono={item.mono ?? false}
          rowSpoken={item.rowSpoken}
          labelSpoken={item.labelSpoken}
          valueSpoken={item.valueSpoken}
          subSpoken={item.subSpoken}
        />
      );
    case 'line':
      return (
        <Text
          key={i}
          {...item.spoken}
          {...(item.selectable === true ? { selectable: true } : {})}
          style={[styles.line, { color: item.tone === 'text' ? theme.text : theme.textMuted }]}
        >
          {item.text}
        </Text>
      );
    case 'heading':
      return (
        <Text key={i} accessibilityRole="header" {...item.spoken} style={[styles.heading, { color: theme.textMuted }]}>
          {item.text}
        </Text>
      );
    default: {
      const unknown: never = item;
      throw new Error(`Unknown kind of detail line: ${JSON.stringify(unknown)}`);
    }
  }
}

const styles = StyleSheet.create({
  block: {
    gap: space.sm,
  },
  control: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minWidth: 48,
    minHeight: 48,
  },
  controlText: {
    fontSize: typeScale.body.fontSize,
    fontWeight: typeScale.bodyStrong.fontWeight,
  },
  line: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: lineHeight.footnote,
  },
  heading: {
    fontSize: typeScale.footnote.fontSize,
    fontWeight: fontWeight.semibold,
    marginTop: space.xs,
  },
});

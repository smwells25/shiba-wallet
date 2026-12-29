import type { Theme } from '../theme';
import { ConsentSwitchRow, type ConsentSwitchRowLook } from './ConsentSwitchRow';

export type SimulationOverrideProps = {
  look: ConsentSwitchRowLook;
  theme: Theme;
  /** Whether the user chose to go on although the pre-flight simulation failed; held by the screen. */
  value: boolean;
  onValueChange: (value: boolean) => void;
  /** Passed on to ConsentSwitchRow, which no longer speaks it (the row is named by its sentence). */
  accessibilityLabel: string;
};

/**
 * The consent row shown under a failed pre-flight simulation: the switch and
 * the sentence "Send anyway (I understand it will probably fail)" (the string
 * table's send.anyway). It is a ConsentSwitchRow with that sentence and
 * nothing more: the screen keeps the state, shows the row only when the
 * simulation failed, holds its button back while the switch is off and
 * resets the state for each new quote.
 */
export function SimulationOverride({ look, theme, value, onValueChange, accessibilityLabel }: SimulationOverrideProps) {
  return (
    <ConsentSwitchRow
      look={look}
      theme={theme}
      value={value}
      onValueChange={onValueChange}
      accessibilityLabel={accessibilityLabel}
      textKey="send.anyway"
    />
  );
}

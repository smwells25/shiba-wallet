import { confirmStyles } from './confirm-styles';
import type { TextFieldLook } from './TextField';

/**
 * The look of the text fields of the confirm and form screens of Staking,
 * Lend, Bridge and the wallet handle (src/ui/TextField.tsx): the label and
 * input styles of their shared stylesheet (confirm-styles.ts), the input
 * filled with the card colour. It lives beside that stylesheet so that the
 * four screens share one look, as they share the stylesheet.
 */
export const confirmFieldLook: TextFieldLook = { label: confirmStyles.label, input: confirmStyles.input, fill: 'card' };

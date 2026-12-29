/**
 * The app's one way to the system clipboard: the only file under src that
 * imports expo-clipboard (check-key-import.mjs holds the rule). It re-exports
 * the two functions of expo-clipboard 57.0.2 that the app uses, unchanged:
 * the callers get the package's own functions, so every argument, option,
 * result and failure is the package's, and nothing is added here. A new use
 * of the clipboard therefore shows up as a new importer of this file.
 *
 * What goes through it: addresses, request links and ownership proofs that
 * the user copies; a revealed imported key and a subscription key, which are
 * copied through createClipboardAutoClear (wallet/subscriptions.ts) so that
 * the copy is overwritten with an empty string after
 * SUBSCRIPTION_KEY_CLIPBOARD_CLEAR_MS or when the view closes; and what the
 * Import key screen, the watch-address field and the ownership-proof screen
 * paste. expo-clipboard has no call that empties the clipboard and no option
 * that marks a copy as sensitive (build/Clipboard.d.ts; SetStringOptions
 * carries only inputFormat), which is why the wallet overwrites instead.
 */
export { getStringAsync, setStringAsync } from 'expo-clipboard';

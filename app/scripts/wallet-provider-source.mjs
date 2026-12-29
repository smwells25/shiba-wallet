// A helper for the checks that read the wallet provider's source (not a
// suite). The provider is src/wallet/WalletContext.tsx composed of the hooks
// and the module-level helpers under src/wallet/wallet-provider/; a check that
// holds a statement of the provider as text reads all of them, so a statement
// that moves from one of these files to another stays held.
//
// WALLET_PROVIDER_FILES lists them in a fixed order: the context's file, the
// module-level helpers, then the hooks in the order the provider calls them.
// walletProviderText() joins their texts in that order. It throws when a file
// under the folder is not in the list (or one in the list is missing), so a
// new hook file cannot leave the text the checks read.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_ROOT } from './source-query.mjs';

export const WALLET_PROVIDER_FOLDER = 'src/wallet/wallet-provider/';

export const WALLET_PROVIDER_FILES = Object.freeze([
  'src/wallet/WalletContext.tsx',
  'src/wallet/wallet-provider/rows.ts',
  'src/wallet/wallet-provider/signing.ts',
  'src/wallet/wallet-provider/useWalletListeners.ts',
  'src/wallet/wallet-provider/useLaunchLoader.ts',
  'src/wallet/wallet-provider/useLockActions.ts',
  'src/wallet/wallet-provider/useWalletCreation.ts',
  'src/wallet/wallet-provider/useAccountActions.ts',
  'src/wallet/wallet-provider/useWipe.ts',
]);

/** The files under the provider's folder that the list does not name, and the listed files that do not exist. */
export function walletProviderFileProblems(root = APP_ROOT) {
  const dir = join(root, WALLET_PROVIDER_FOLDER);
  const present = existsSync(dir) ? readdirSync(dir).map((f) => `${WALLET_PROVIDER_FOLDER}${f}`) : [];
  return [
    ...present.filter((f) => !WALLET_PROVIDER_FILES.includes(f)).map((f) => `${f} is not in WALLET_PROVIDER_FILES`),
    ...WALLET_PROVIDER_FILES.filter((f) => !existsSync(join(root, f))).map((f) => `${f} does not exist`),
  ];
}

/**
 * The provider's source: every file of WALLET_PROVIDER_FILES, in that order,
 * joined by a blank line. `read(rel)` gives a file's text (by default from the
 * app folder; a check passes its own reader to read a mutated tree).
 */
export function walletProviderText(read = (rel) => readFileSync(join(APP_ROOT, rel), 'utf8'), root = APP_ROOT) {
  const problems = walletProviderFileProblems(root);
  if (problems.length > 0) throw new Error(`the wallet provider's files: ${problems.join('; ')}`);
  return WALLET_PROVIDER_FILES.map((rel) => read(rel)).join('\n');
}

// Whether the app's lock overlay is up, for what reads it outside the gate
// (the WalletConnect provider holds every approval while it is). The value is
// provided by LockGate (components/LockGate.tsx) and by nothing else; it lives
// here so that a provider of the wallet can read it without importing a file
// that draws.

import { createContext, useContext } from 'react';

/**
 * Whether the lock overlay is currently up. Consumers that can surface
 * sensitive, actionable UI on their own — the app-level WalletConnect
 * approval sheet — read this and render nothing while it is true, so no
 * approval can be seen or acted on behind (or, for native windows such as
 * RN Modal, above) the lock screen. Defaults to false outside the gate.
 */
export const LockStateContext = createContext<{ locked: boolean }>({ locked: false });

export function useAppLock(): { locked: boolean } {
  return useContext(LockStateContext);
}

// Explicit .ts extensions: this module is imported by
// scripts/check-agent-purchase-app.mjs under Node's type stripping, which
// resolves relative specifiers literally.
import { assertFeatureAllowed, isFeatureAllowed } from '../../config/readiness.ts';

/**
 * The switch "Personal-agent demonstration" (Settings → Developer), part of
 * the removable demonstration module app/src/demo/agent-purchase/.
 *
 * Off by default and held in memory only: nothing is written to storage, so
 * every start of the app begins with it off. It may be turned on only where
 * the readiness table allows the row 'agent-purchase-demo' (test networks
 * only); assertFeatureAllowed refuses anything else. Even when it is on,
 * the purchase card and the payment line do something only on a network the
 * readiness table allows, so on a main network they do nothing.
 *
 * When a change takes effect: from the next request sheet. A sheet that is
 * already open keeps the card it computed, and Settings cannot be reached
 * while a sheet is open. Turning the switch off also forgets every approval
 * the payment line remembered.
 */

export const AGENT_PURCHASE_DEMO_FEATURE = 'agent-purchase-demo';

let switchedOn = false;
const listeners = new Set<() => void>();
const offHandlers = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // Display refresh only.
    }
  }
}

/** Whether the switch is on (on any network). */
export function agentPurchaseDemoSwitchedOn(): boolean {
  return switchedOn;
}

/** True where the switch may be offered: a network the readiness table allows the row on. */
export function agentPurchaseDemoOffered(caip2: string): boolean {
  return isFeatureAllowed(AGENT_PURCHASE_DEMO_FEATURE, caip2);
}

/** True when the card and the line may act for a request on `caip2`: the switch is on and the network allows it. */
export function agentPurchaseDemoActive(caip2: string): boolean {
  return switchedOn && agentPurchaseDemoOffered(caip2);
}

/**
 * Turns the switch on or off. Turning it on is refused (FeatureNotAllowedError)
 * on a network the readiness table does not allow it on, and the switch
 * stays as it was. Turning it off always works and forgets every
 * remembered approval.
 */
export function setAgentPurchaseDemo(caip2: string, on: boolean): void {
  if (on) assertFeatureAllowed(AGENT_PURCHASE_DEMO_FEATURE, caip2);
  if (switchedOn === on) return;
  switchedOn = on;
  if (!on) {
    for (const handler of [...offHandlers]) {
      try {
        handler();
      } catch {
        // Forgetting is best effort; nothing else depends on it.
      }
    }
  }
  notify();
}

/** For React's useSyncExternalStore. Returns the unsubscribe function. */
export function subscribeAgentPurchaseDemo(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Runs `handler` each time the switch is turned off. Returns the function that removes it. */
export function onAgentPurchaseDemoOff(handler: () => void): () => void {
  offHandlers.add(handler);
  return () => {
    offHandlers.delete(handler);
  };
}

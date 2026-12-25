// Explicit .ts extensions: this module is imported by
// scripts/check-agent-purchase-app.mjs under Node's type stripping, which
// resolves relative specifiers literally.
import { isFeatureAllowed } from '../../config/readiness.ts';

/**
 * The one gate of the personal-agent purchase card and payment line, part of
 * the removable module app/src/demo/agent-purchase/.
 *
 * The card and the line act for a request exactly when the readiness table
 * allows the row 'agent-purchase-demo' on the request's network. That row is
 * 'testnet-only', so they act on the test networks and on no main network;
 * everywhere else the card's summariser and the line's annotator answer
 * null, and the wallet shows the generic typed-data card and no line, as
 * with the module removed.
 *
 * There is no switch and no setting (slice p32-7b, the Chairperson's
 * decision of 2026-12-25; before it, an in-memory switch in Settings →
 * Developer had to be on as well). Nothing is held here: each request is
 * checked against the table when its sheet is computed.
 */

export const AGENT_PURCHASE_DEMO_FEATURE = 'agent-purchase-demo';

/** True when the card and the line may act for a request on `caip2`: the readiness table allows the row there. */
export function agentPurchaseDemoActive(caip2: string): boolean {
  return isFeatureAllowed(AGENT_PURCHASE_DEMO_FEATURE, caip2);
}

// Explicit .ts extensions: this module is imported by
// scripts/check-agent-purchase-app.mjs under Node's type stripping, which
// resolves relative specifiers literally.
import { createPersonalAgentProtocol } from '@shiba-wallet/chains-evm';
import { registerTypedDataSummarizer } from '../../wallet/typed-data-summary.ts';
import { registerSendCallsAnnotator, registerWcEventObserver } from '../../wallet/wc-extensions.ts';
import { createApprovalCardSummarizer } from './approval-card.ts';
import { createAgentPurchaseMemory } from './payment-line.ts';
import { agentPurchaseDemoActive } from './gate.ts';

/**
 * Registers the personal-agent purchase card and payment line with the
 * wallet's extension points. Imported once, for this side effect only, from
 * App.tsx between the "demo:agent-purchase" markers: deleting that import
 * (and the rest of the marked lines) removes the module, and the wallet then
 * behaves exactly as with nothing registered.
 *
 * Both the card and the line stay silent on any network the readiness table
 * does not allow the row 'agent-purchase-demo' on (gate.ts; test networks
 * only). There is no switch.
 */

const protocol = createPersonalAgentProtocol();
const memory = createAgentPurchaseMemory(protocol, agentPurchaseDemoActive);

registerTypedDataSummarizer(createApprovalCardSummarizer(protocol, agentPurchaseDemoActive));
registerSendCallsAnnotator(memory.annotator);
registerWcEventObserver(memory.observer);

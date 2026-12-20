// Explicit .ts extensions: this module is imported by
// scripts/check-agent-purchase-app.mjs under Node's type stripping, which
// resolves relative specifiers literally.
import { createPersonalAgentProtocol } from '@shiba-wallet/chains-evm';
import { registerTypedDataSummarizer } from '../../wallet/typed-data-summary.ts';
import { registerSendCallsAnnotator, registerWcEventObserver } from '../../wallet/wc-extensions.ts';
import { createApprovalCardSummarizer } from './approval-card.ts';
import { createAgentPurchaseMemory } from './payment-line.ts';
import { agentPurchaseDemoActive, onAgentPurchaseDemoOff } from './switch.ts';

/**
 * Registers the personal-agent demonstration with the wallet's extension
 * points. Imported once, for this side effect only, from App.tsx between
 * the "demo:agent-purchase" markers: deleting that import (and the rest of
 * the marked lines) removes the demonstration, and the wallet then behaves
 * exactly as with nothing registered.
 *
 * Both the card and the line stay silent while the switch is off and on any
 * network the readiness table does not allow the demonstration on.
 */

const protocol = createPersonalAgentProtocol();
const memory = createAgentPurchaseMemory(protocol, agentPurchaseDemoActive);

registerTypedDataSummarizer(createApprovalCardSummarizer(protocol, agentPurchaseDemoActive));
registerSendCallsAnnotator(memory.annotator);
registerWcEventObserver(memory.observer);
onAgentPurchaseDemoOff(memory.forgetAll);

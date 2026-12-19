import type { Call } from '../smart-account.js';
import type {
  AgentPaymentProtocol,
  AgentPaymentProtocolId,
  AgentTypedData,
  PaymentMatchContext,
  PurchaseTerms,
  SigningRequestContext,
} from './types.js';

/**
 * The agent-payment protocol registry, keyed by module id (the D3 pattern
 * of docs/ARCHITECTURE.md section 7, as bridge/registry.ts applies it to
 * bridges). It holds modules and answers lookups. It never makes a network
 * request and never chooses a protocol for anyone.
 */

const PROTOCOL_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;

const REQUIRED_METHODS = ['readSigningRequest', 'matchesPayment', 'buildWalletRequests', 'handBack', 'verify'] as const;

export class AgentPaymentRegistryError extends Error {
  override name = 'AgentPaymentRegistryError';
}

export class AgentPaymentRegistry {
  private readonly modules = new Map<AgentPaymentProtocolId, AgentPaymentProtocol>();

  /** Adds a module. Refuses a malformed id, a duplicate id, a missing label and a missing method. */
  register(module: AgentPaymentProtocol): void {
    if (typeof module.id !== 'string' || !PROTOCOL_ID.test(module.id)) {
      throw new AgentPaymentRegistryError(
        `An agent-payment protocol id must be 2 to 40 lower-case letters, digits or hyphens; got ${JSON.stringify(module.id)}.`,
      );
    }
    if (this.modules.has(module.id)) {
      throw new AgentPaymentRegistryError(`An agent-payment protocol with id ${module.id} is already registered.`);
    }
    if (typeof module.label !== 'string' || module.label.trim() === '') {
      throw new AgentPaymentRegistryError(`Protocol ${module.id} must have a label; nothing was registered.`);
    }
    for (const method of REQUIRED_METHODS) {
      if (typeof module[method] !== 'function') {
        throw new AgentPaymentRegistryError(`Protocol ${module.id} has no ${method} method; nothing was registered.`);
      }
    }
    this.modules.set(module.id, module);
  }

  has(id: AgentPaymentProtocolId): boolean {
    return this.modules.has(id);
  }

  /** The module registered under `id`, or undefined. */
  get(id: AgentPaymentProtocolId): AgentPaymentProtocol | undefined {
    return this.modules.get(id);
  }

  /** The module registered under `id`; throws when none is. */
  require(id: AgentPaymentProtocolId): AgentPaymentProtocol {
    const module = this.modules.get(id);
    if (!module) throw new AgentPaymentRegistryError(`No agent-payment protocol is registered with id ${id}.`);
    return module;
  }

  /** Every module, in registration order. */
  list(): AgentPaymentProtocol[] {
    return [...this.modules.values()];
  }

  /**
   * Asks every module whether it recognises a typed-data request. Returns
   * the terms of the one module that does, or null when none does. Throws
   * when two modules both claim the request, because then neither reading
   * can be trusted to be the one the sender meant.
   */
  readSigningRequest(request: AgentTypedData, context: SigningRequestContext): PurchaseTerms | null {
    let found: PurchaseTerms | null = null;
    for (const module of this.modules.values()) {
      const terms = module.readSigningRequest(request, context);
      if (terms === null) continue;
      if (found !== null) {
        throw new AgentPaymentRegistryError(
          `Two agent-payment protocols (${found.protocol} and ${module.id}) both recognise this request; none is used.`,
        );
      }
      found = terms;
    }
    return found;
  }

  /** Asks the module that read `terms` whether `calls` pay them exactly. False when that module is not registered. */
  matchesPayment(terms: PurchaseTerms, calls: readonly Call[], context: PaymentMatchContext): boolean {
    const module = this.modules.get(terms.protocol);
    return module ? module.matchesPayment(terms, calls, context) : false;
  }
}

export function createAgentPaymentRegistry(modules: AgentPaymentProtocol[] = []): AgentPaymentRegistry {
  const registry = new AgentPaymentRegistry();
  for (const module of modules) registry.register(module);
  return registry;
}

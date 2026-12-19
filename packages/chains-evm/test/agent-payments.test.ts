import { describe, expect, it } from 'vitest';
import {
  AgentPaymentRegistry,
  AgentPaymentRegistryError,
  createAgentPaymentRegistry,
  termsTokenAddress,
  type AgentPaymentProtocol,
  type AgentTypedData,
  type PurchaseTerms,
} from '../src/index.js';

/**
 * The seam alone, with stand-in modules: it must work with no protocol
 * module present, because the protocol modules can be removed.
 */

const TOKEN = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

function terms(protocol: string): PurchaseTerms {
  return {
    protocol,
    chain: 'eip155:11155111',
    asset: `eip155:11155111/erc20:${TOKEN}`,
    amount: 1n,
    payee: TOKEN,
    payer: TOKEN,
    validAfter: null,
    expiresAt: null,
    reference: null,
  };
}

function standIn(id: string, recognises: (request: AgentTypedData) => boolean = () => false): AgentPaymentProtocol {
  return {
    id,
    label: `Stand-in ${id}`,
    readSigningRequest: (request) => (recognises(request) ? terms(id) : null),
    matchesPayment: (t, calls) => t.protocol === id && calls.length === 1,
    buildWalletRequests: () => [],
    handBack: () => ({ headers: {} }),
    verify: async () => ({ valid: false, reason: 'stand-in' }),
  };
}

const request: AgentTypedData = { domain: { name: 'x' }, types: { A: [] }, primaryType: 'A', message: {} };

describe('agent-payment registry', () => {
  it('holds modules by id, lists them in registration order, and finds them', () => {
    const registry = createAgentPaymentRegistry([standIn('one'), standIn('two')]);
    expect(registry.list().map((m) => m.id)).toEqual(['one', 'two']);
    expect(registry.has('one')).toBe(true);
    expect(registry.get('three')).toBeUndefined();
    expect(registry.require('two').label).toBe('Stand-in two');
    expect(() => registry.require('three')).toThrow(/No agent-payment protocol is registered with id three/);
  });

  it('refuses a duplicate id, a malformed id, a missing label and a missing method', () => {
    const registry = new AgentPaymentRegistry();
    registry.register(standIn('one'));
    expect(() => registry.register(standIn('one'))).toThrow(AgentPaymentRegistryError);
    expect(() => registry.register(standIn('one'))).toThrow(/already registered/);
    for (const id of ['', 'a', 'Upper', 'under_score', '-lead', 'x'.repeat(41)]) {
      expect(() => registry.register(standIn(id)), id).toThrow(/2 to 40 lower-case/);
    }
    expect(() => registry.register({ ...standIn('blank'), label: ' ' })).toThrow(/must have a label/);
    const { verify: _verify, ...incomplete } = standIn('partial');
    expect(() => registry.register(incomplete as AgentPaymentProtocol)).toThrow(/no verify method/);
    expect(registry.list().map((m) => m.id)).toEqual(['one']);
  });

  it('asks every module to read a request, and refuses a request two modules claim', () => {
    const none = createAgentPaymentRegistry([standIn('one'), standIn('two')]);
    expect(none.readSigningRequest(request, { signer: TOKEN })).toBeNull();
    const one = createAgentPaymentRegistry([standIn('one'), standIn('two', () => true)]);
    expect(one.readSigningRequest(request, { signer: TOKEN })?.protocol).toBe('two');
    const both = createAgentPaymentRegistry([standIn('one', () => true), standIn('two', () => true)]);
    expect(() => both.readSigningRequest(request, { signer: TOKEN })).toThrow(/both recognise this request/);
  });

  it('sends a payment match to the module that read the terms, and says no for an unknown one', () => {
    const registry = createAgentPaymentRegistry([standIn('one'), standIn('two')]);
    const call = { to: TOKEN, value: 0n, data: new Uint8Array() };
    const ctx = { sender: TOKEN, now: 0 };
    expect(registry.matchesPayment(terms('one'), [call], ctx)).toBe(true);
    expect(registry.matchesPayment(terms('three'), [call], ctx)).toBe(false);
  });

  it('reads the token address of ERC-20 terms, and nothing else', () => {
    expect(termsTokenAddress(terms('one'))).toBe(TOKEN);
    expect(termsTokenAddress({ ...terms('one'), asset: `eip155:1/erc20:${TOKEN}` })).toBeNull();
    expect(termsTokenAddress({ ...terms('one'), asset: 'eip155:11155111/slip44:60' })).toBeNull();
    expect(termsTokenAddress({ ...terms('one'), asset: 'not an asset id' })).toBeNull();
  });
});

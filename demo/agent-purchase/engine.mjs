// The one place where the demonstration reaches the wallet's engine.
//
// The demonstration is plain Node (.mjs files, no build step of its own). It
// imports the engine's BUILT output by relative path, the way
// examples/demo.mjs does, so it adds no dependency to the app or the engine.
// The folder's package file lists one dependency only, Anthropic's software
// kit, which the model brain alone loads (agent/brains/anthropic-client.mjs);
// nothing here needs it. Build the engine first with `npm run build` at the
// repository root (the test runner does this before every run).
//
// Everything the shop and the agent know about the two protocols comes
// through here, from the engine's agent-payment modules
// (packages/chains-evm/src/agent-payments/). The demonstration adds no
// protocol rules of its own.

export * from '../../packages/chains-evm/dist/index.js';
export {
  ChainRegistry,
  HdKeyring,
  evmAccountFromPrivateKey,
  evmKeyProvider,
  isValidEvmPrivateKey,
  toChecksumAddress,
} from '../../packages/core/dist/index.js';

import { toBytes as engineToBytes } from '../../packages/chains-evm/dist/index.js';
import { toChecksumAddress as coreToChecksumAddress } from '../../packages/core/dist/index.js';

/** An address string in its EIP-55 form; throws on anything that is not 20 bytes of hex. */
export function checksum(address) {
  if (typeof address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error(`${JSON.stringify(address)} is not an address (0x and 40 hex digits).`);
  }
  return coreToChecksumAddress(engineToBytes(address));
}

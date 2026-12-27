/**
 * The key half of chain support. The core package contains only the offline,
 * deterministic part of a chain integration (key derivation, addresses and a
 * signing callback) so it stays pure and auditable. Network behaviour
 * (balances, fees, building and broadcasting transactions, ERC-4337 bundler
 * traffic) lives in one package per chain family (@shiba-wallet/chains-evm,
 * @shiba-wallet/chains-utxo, @shiba-wallet/chains-solana), each with its own
 * API. A common adapter interface for that network half is planned and not
 * built (docs/ARCHITECTURE.md section 4.4).
 */

export type Curve = 'secp256k1' | 'ed25519';

/** An account derived from the wallet seed for one chain. */
export interface DerivedAccount {
  /** CAIP-2 chain identifier, e.g. "eip155:1", "bip122:000000000019d6689c085ae165831e93", "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp". */
  chainId: string;
  /** Full BIP-32 / SLIP-0010 derivation path used. */
  path: string;
  publicKey: Uint8Array;
  address: string;
  /**
   * Signs a chain-appropriate digest or message with the account's private
   * key. What the input means (tx hash, UserOperation hash, raw message) is
   * defined by the chain's ChainKeyProvider.
   */
  sign(digest: Uint8Array): Uint8Array;
}

/**
 * The offline key/address half of a chain integration. Implementations must
 * be pure: no I/O, fully deterministic from the seed.
 */
export interface ChainKeyProvider {
  /** CAIP-2 identifier of the chain (or chain family reference chain). */
  chainId: string;
  /** SLIP-44 coin type used in the BIP-44 path. */
  coinType: number;
  curve: Curve;
  /** Human-readable name, e.g. "Ethereum". */
  name: string;
  /** Returns the derivation path for an account/address index pair. */
  derivationPath(account: number, addressIndex: number): string;
  /** Derives one account from the 64-byte BIP-39 seed. */
  deriveAccount(seed: Uint8Array, account: number, addressIndex: number): DerivedAccount;
}

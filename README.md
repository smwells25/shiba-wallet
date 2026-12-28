# Shiba Wallet (working title)

A non-custodial mobile cryptocurrency wallet whose defining feature is
**Account Abstraction** (ERC-4337, with EIP-7702 as the EOA on-ramp), with
first-class support for Bitcoin, Solana, Dogecoin, and chain support
designed to scale to thousands of chains and any fungible or non-fungible
asset.

## Non-negotiable principles

1. **Non-custodial.** Keys are generated, stored, and used only on the
   user's device. No server ever sees key material. The core library
   enforces this by construction: key handling code performs no I/O at all.
2. **One seed phrase recovers everything.** The wallet is hierarchical
   deterministic (BIP-39 / BIP-32 / BIP-44, SLIP-0010 for ed25519 chains).
   Every asset — including counterfactual ERC-4337 smart accounts, whose
   addresses derive deterministically from the seed-derived owner key — is
   recoverable from a single mnemonic.
3. **No lock-in, ever.** Each chain family has a key provider in core and
   its own engine package, keyed by CAIP-2 identifiers; assets are CAIP-19
   identifiers; EVM networks are data entries; bundlers, paymasters and
   indexers are injected transports configured by URL, and price, swap and
   NFT services sit behind provider interfaces. A common chain adapter
   layer is planned (docs/ARCHITECTURE.md section 4.4).

## Proven on live networks

Every transaction below was built and signed entirely by this repository's
code and accepted by real public networks. The status of all 100 features,
with the evidence for each, is in `docs/FEATURE_UNIVERSE.md` section 15; the
lines below are a few of its rows.

- **Ethereum Sepolia, ERC-4337**: a counterfactual SimpleAccount was
  deployed at the exact address the engine predicted offline, via
  EntryPoint v0.7 (one self-bundled `handleOps` transaction, then a
  UserOperation through a commercial bundler with a successful receipt).
  From the app itself: a Kernel v3.3 smart-account send through a bundler
  (2026-10-01), and a new account's first send deploying its Kernel
  account at the predicted address (2026-10-03) (features 13 and 14).
- **Ethereum Sepolia, EIP-7702**: from the app, an upgrade carried in a
  UserOperation and a revocation by a self-paid type-0x04 transaction,
  both confirmed on-chain (2026-10-01; feature 23).
- **Ethereum Sepolia, session keys**: from the app, a session granted, a
  test operation signed by the session key alone, and the session revoked
  (2026-10-03; feature 18).
- **Ethereum Sepolia, EOA**: EIP-1559 transactions confirmed.
- **Bitcoin testnet3**: P2WPKH spends accepted, including a two-input
  consolidation.
- **Solana devnet**: a System transfer finalized, with the network's
  returned signature matching the locally computed transaction id.
- **Dogecoin**: live Blockbook reads (balances, UTXOs, classified
  history) on mainnet and testnet, and one mainnet self-send (block
  6399309, 2026-10-03) built by the app's own send code, run from the
  demonstration script `scripts/testnet/doge-mainnet-demo.mjs`; it has not
  yet been broadcast from the app's Send screen (feature 32). The signing
  path is byte-identical to bitcoinjs-lib in tests.

## Repository layout

| Path | Contents |
|---|---|
| `docs/FEATURE_UNIVERSE.md` | The complete feature landscape (100 features) with an investment-tiered prioritization |
| `docs/ARCHITECTURE.md` | System architecture: layers, key management, Account Abstraction design, chain support, threat model, ADRs |
| `docs/AA_STACK.md` | EntryPoint/account/bundler selection and the on-chain factory verification procedure |
| `packages/core` | Wallet engine: BIP-39 mnemonics, BIP-32/SLIP-0010 derivation, chain key providers, chain registry, CAIP-19 asset registry, history model |
| `packages/chains-evm` | ERC-4337 (EntryPoint v0.7 UserOperations, counterfactual accounts, bundler + ERC-7677 paymaster clients, smart-account orchestration), EIP-1559 signing, EIP-712 typed data, ERC-20 helpers and transfer logs, transfers-indexer history, eth_call simulation with revert decoding, swap-quote interface with a 0x v2 adapter |
| `packages/chains-utxo` | Bitcoin/Dogecoin transaction building and signing (BIP-143 and legacy sighash), coin selection with verified dust rules, Esplora and Blockbook transports and history providers |
| `packages/chains-solana` | Message compilation and signing, System and SPL token transfers (PDA/ATA derivation), RPC client, history provider |
| `packages/prices` | Price layer: the `PriceProvider` interface, exact fiat-value arithmetic, a caching and rate-limit wrapper, the keyless CoinGecko adapter and price history |
| `app/` | Expo app: onboarding with quiz-verified backup, balances (native + ERC-20), send flows (native, token, experimental ERC-4337 path), per-chain activity, WalletConnect v2, biometric gating |
| `scripts/testnet/` | Live smoke tests: per-chain self-sends and the ERC-4337 deployment/bundler run, plus the one Dogecoin mainnet demonstration (`doge-mainnet-demo.mjs`, dry run by default; see docs/THREAT_MODEL.md section 7.5) |
| `scripts/ci/` | The test runner (`run.mjs`), the suite registry (`suites.mjs`) and the offline guard |
| `scripts/githooks/` | The pre-commit secret scan |
| `scripts/audit/` | `verify-pins.mjs`, a read-only check of every contract address the wallet pins (docs/AUDIT_SCOPE.md section 5.7) |
| `scripts/prototypes/` | Prototypes kept outside the app and the engine packages |
| `demo/` | A removable demonstration with its own checks (docs/PERSONAL_AGENT_DEMO.md) |
| `AGENTS.md` | Persistent project state: status, decisions, phase plans, and the honestly recorded untested remainder |

## Development

Requires Node.js ≥ 20 (the team uses 24.x via nvm).

```sh
npm ci                    # workspace dependencies (engine packages)
(cd app && npm ci)        # the mobile app has its own dependency tree
npm test                  # everything, offline (what CI runs)
```

API keys and the development wallet live only in the git-ignored
`.dev-wallet/` directory; nothing sensitive is tracked.

### Tests, CI and the pre-commit hook

`npm test` runs `scripts/ci/run.mjs` in offline mode: the engine build and
vitest for all five packages, every offline app script suite (network and
`.dev-wallet/` blocked), `expo lint` with zero warnings allowed,
`tsc --noEmit` over each engine package's sources and tests and over the
app, and an Android bundle export as a smoke test. It prints pass and fail
counts per step. `npm run test:live` adds the live suites for
local use. GitHub Actions (`.github/workflows/ci.yml`) runs the same
offline command on every push and pull request, after a secret scan of the
whole tree; it uses no secrets.

Enable the pre-commit secret scan once per clone:

```sh
npm run hooks:install     # runs: git config core.hooksPath scripts/githooks
```

See [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) for every command, option
and scan rule.

## Testing philosophy

Cryptographic and protocol correctness is never asserted from memory.
Every derivation and encoding path is validated against official test
vectors (BIP-84, SLIP-0010, the EIP-712 specification example) or
cross-checked byte-for-byte against independent implementations
(ethers.js, bitcoinjs-lib, @solana/web3.js, @solana/spl-token,
ed25519-hd-key), and consensus-critical constants are verified against
upstream sources (Bitcoin Core and Dogecoin chain parameters,
eth-infinitism account-abstraction contracts, Solana program sources)
with the source cited in a comment where the constant lands. External
API shapes (Esplora, Blockbook, Solana RPC, Alchemy transfers, 0x
quotes) are verified against their documentation, probed live where
possible, and exercised through injected fakes in tests. Cryptographic
primitives come exclusively from the audited `@noble`/`@scure`
libraries; this project implements protocols, never primitives.

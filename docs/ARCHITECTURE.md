# System Architecture

> Implementation status and open risks are tracked in docs/THREAT_MODEL.md; where that document and this one differ, section 8 of the threat model lists the discrepancies and the code is the reference.


**Status:** Draft for engineering review
**Audience:** Engineers building and maintaining the wallet. No prior context is assumed.
**Related documents:** section 7 of this document (the Architecture Decision Records D1–D9; a separate `docs/DECISIONS.md` was planned and never created), `docs/FEATURE_UNIVERSE.md` (feature landscape for leadership), `docs/THREAT_MODEL.md`, `AGENTS.md` (project state) and `docs/HISTORY.md` (phases 1–12).

This document describes the architecture of a non-custodial mobile cryptocurrency wallet whose defining feature is Account Abstraction (ERC-4337 and EIP-7702) on EVM chains, with first-class support for Bitcoin, Solana, and Dogecoin, and chain support (a key provider per chain family in core, one engine package per family, CAIP identifiers) designed to scale to thousands of assets.

Two invariants govern every design choice in this document:

1. **Non-custodial invariant.** All of the user's own key material is generated, stored, and used exclusively on the user's device. The user's own key material is the recovery phrase, every key derived from it, and every imported private key (D9). No server, no vendor, and no component outside the device ever receives any of these, or anything from which one of them can be derived. A session key (section 3.4) is not the user's own key material: it is made outside the seed tree (D1), the account accepts it only within a grant that the account's contracts enforce, it expires and can be revoked, and it may be held by another party. The preferred form is that the other party makes its own key and the wallet installs a grant for that key's address, so that no private key the wallet made leaves the phone; and the wallet is to say on screen what a grant does not limit, the total amount above all. The subscription hand-over of feature 69 exports a session private key that the wallet made on the phone (`buildSubscriptionKeyExport` in `app/src/wallet/subscriptions.ts`); it stays as built, with its statement on screen (`SUBSCRIPTION_KEY_WARNING` in the same file, and the caveats of `describeSubscription` in `packages/chains-evm/src/kernel-subscription.ts`).

   *Amended on 2026-12-19.* Until then this invariant read: "All key material is generated, stored, and used exclusively on the user's device. No server, no vendor, and no component outside the device ever receives a seed, a private key, or anything from which one can be derived." That wording did not say which keys it covered, and the subscription hand-over of feature 69, built in phase 12, already gave a merchant a session private key made on the phone without the invariant being amended (`docs/PERSONAL_AGENT_THREATS.md`, section 10, item 1). The reading above is the Chairperson's decision of 2026-12-19 on requirement 1, recorded in `AGENTS.md` ("Key decisions", the entry "Requirement 1 and session keys") and in `docs/phases/phase-31.md` ("Where the phase comes from", answer 3). The phase 31 record lists a third condition with the decision: test networks only until the audit conditions are met. Session-key grants are refused today on every network other than a test network (`app/src/config/readiness.ts`, row `session-keys`; `prepareSessionInstall` in `app/src/wallet/sessions.ts` calls `assertFeatureAllowed('session-keys', …)` before any request).
2. **Flexibility invariant.** Every capability must be addable, replaceable, or removable without rewriting the core. Chains, signers, account implementations, and infrastructure providers are all pluggable behind stable interfaces.

---

## 1. System overview

The system is organized in four layers. Each layer depends only on the layer directly below it, and every cross-layer dependency is an interface, not a concrete implementation.

```
┌─────────────────────────────────────────────────────────────────────┐
│  Mobile app shell (React Native)                                    │
│  UI, navigation, biometric prompts, QR scanning, deep links,        │
│  WalletConnect session UI, push notifications                       │
│  Platform bridges: iOS Keychain / Secure Enclave,                   │
│                    Android Keystore / StrongBox                     │
├─────────────────────────────────────────────────────────────────────┤
│  Wallet engine (pure TypeScript, UI-agnostic; see the notes below)  │
│  ┌──────────┐ ┌───────────────┐ ┌───────────────┐ ┌──────────────┐  │
│  │ Keyring  │ │ Asset registry│ │ Tx pipeline   │ │ AA engine    │  │
│  │ BIP-39/  │ │ CAIP-2/19 ids │ │ build → sign  │ │ UserOps,     │  │
│  │ 32/44    │ │ SLIP-44 map   │ │ → broadcast   │ │ paymasters,  │  │
│  │ SLIP-0010│ │               │ │               │ │ session keys │  │
│  └──────────┘ └───────────────┘ └───────────────┘ └──────────────┘  │
│  ┌────────────────────────────────────────────────────────────────┐ │
│  │ Chain key-provider registry (CAIP-2 chain id / SLIP-44)        │ │
│  └────────────────────────────────────────────────────────────────┘ │
├─────────────────────────────────────────────────────────────────────┤
│  Chain family packages (one package per chain family)               │
│  ┌───────────────────┐ ┌───────────────────┐ ┌───────────────────┐  │
│  │ chains-evm        │ │ chains-utxo       │ │ chains-solana     │  │
│  │ EVM txs +         │ │ shared UTXO code: │ │ ed25519,          │  │
│  │ ERC-4337 smart    │ │ Bitcoin, Dogecoin │ │ SPL tokens        │  │
│  │ accounts, 7702    │ │ (and future forks)│ │                   │  │
│  └───────────────────┘ └───────────────────┘ └───────────────────┘  │
├─────────────────────────────────────────────────────────────────────┤
│  Networks and external infrastructure (untrusted)                   │
│  Chain RPC nodes · ERC-4337 bundlers · Paymaster services ·         │
│  Block explorers / indexers · Price feeds                           │
└─────────────────────────────────────────────────────────────────────┘
```

Layer responsibilities:

- **Mobile app shell (React Native).** Presentation and platform integration only. It renders state provided by the wallet engine, collects user intent, and owns the two things that genuinely require native code: secure storage (Keychain/Keystore) and biometric gating. It contains no cryptography and no chain logic. Because the engine is pure TypeScript (decision D2), the same engine can later back a browser extension or a CLI without modification.
- **Wallet engine (`@shiba-wallet/core` and the family packages).** `@shiba-wallet/core` owns the keyring (mnemonic handling and HD derivation), one key provider per chain family, the key-provider registry, the CAIP-19 asset registry and the shared history model. It has no React, no React Native and no Node-specific dependencies; its only external code is the audited `@scure`/`@noble` cryptography suite. The transaction and Account Abstraction machinery lives in the family packages (section 4), the smart-account engine in `@shiba-wallet/chains-evm`.
- **Chain family packages.** One package per chain family (`chains-evm`, `chains-utxo`, `chains-solana`), each with its own API for transports, transactions and history; they share the narrow interfaces listed in section 4.1, not one common adapter interface. Bitcoin and Dogecoin share the UTXO package's functions, parameterized by network. A common adapter interface is planned, not built (section 4.4).
- **Networks.** Everything past the device boundary. All of it is treated as untrusted: RPC nodes, bundlers, paymasters, and indexers can lie, censor, or go offline, and the design must degrade safely when they do (section 5).

The trust boundary sits between the chain family packages and the network layer. Everything above the boundary runs on-device and may handle secrets under the keyring's rules; everything below it sees only public data and signed artifacts.

---

## 2. Key management

### 2.1 One seed, everything (decision D1)

The wallet is a hierarchical deterministic (HD) wallet. A single BIP-39 mnemonic is the root of every asset the wallet will ever hold — including the owner key of every ERC-4337 smart account (section 3). The user backs up one phrase; that phrase recovers Bitcoin, Ethereum EOAs, Ethereum smart accounts, Solana, Dogecoin, and any chain added in the future.

The derivation chain is:

```
BIP-39 mnemonic (12 or 24 words)
        │  + optional BIP-39 passphrase
        ▼  PBKDF2-HMAC-SHA512 (per BIP-39)
64-byte seed
        │
        ▼  HMAC-SHA512("Bitcoin seed") per BIP-32   (secp256k1 chains)
        ▼  HMAC-SHA512("ed25519 seed") per SLIP-0010 (ed25519 chains)
Master extended private key
        │
        ▼  BIP-44 / SLIP-44 paths (hardened at the account level)
Per-asset, per-account private keys
```

**Generation.** New mnemonics use `@scure/bip39` with entropy from the platform CSPRNG (`crypto.getRandomValues`, backed by the OS). Default is 12 words (128 bits of entropy); 24 words is offered for users who want it. The engine never implements its own entropy source or wordlist handling.

**Import.** Imported mnemonics are validated (wordlist membership and checksum) before acceptance. An optional BIP-39 passphrase ("25th word") is supported for both generation and import; the UI must make clear that a passphrase-derived wallet is unrecoverable without the passphrase.

**Libraries.** All derivation uses `@scure/bip32`, `@scure/bip39`, `@noble/curves`, and `@noble/hashes` — audited, dependency-free, and validated in our test suite against the official BIP-32/BIP-39 test vectors. Hand-rolled primitives are prohibited (section 5.4).

### 2.2 Derivation paths per asset

Paths follow BIP-44 structure `m / purpose' / coin_type' / account' / change / address_index`, with SLIP-44 registered coin types. The concrete defaults:

| Asset | Path | Curve | Notes |
|---|---|---|---|
| Bitcoin (native SegWit, default) | `m/84'/0'/0'/0/x` | secp256k1 | BIP-84, P2WPKH `bc1q…` addresses |
| Bitcoin (legacy, import compatibility) | `m/44'/0'/0'/0/x` | secp256k1 | BIP-44, P2PKH addresses |
| Ethereum / all EVM chains | `m/44'/60'/0'/0/x` | secp256k1 | One key namespace for every EVM chain; the CAIP-2 chain id, not the path, distinguishes networks |
| Solana | `m/44'/501'/x'/0'` | ed25519 | SLIP-0010; all segments hardened (see below). Account 0 gives `m/44'/501'/0'/0'`, matching the dominant ecosystem convention |
| Dogecoin | `m/44'/3'/0'/0/x` | secp256k1 | BIP-44, P2PKH addresses |

Notes on the table:

- Bitcoin defaults to BIP-84 native SegWit for lower fees; the BIP-44 legacy path is retained so imported wallets created elsewhere are discoverable. Account discovery on import follows the BIP-44 gap-limit convention (scan addresses, stop after 20 consecutive unused).
- EVM chains deliberately share the coin type 60 key namespace. Deriving per-chain keys for EVM networks would break the ecosystem-wide expectation that one address works across all EVM chains, and would break counterfactual smart-account address portability (section 3.1).
- Solana uses ed25519, which BIP-32 does not support. Derivation follows SLIP-0010, under which ed25519 supports **only hardened** derivation — hence every path segment carries `'`. Additional Solana accounts increment the third segment, the BIP-44 account field (`m/44'/501'/0'/0'`, `m/44'/501'/1'/0'`, …), matching Phantom's documented convention (`m/44'/501'/{index}'/0'`) so imports round-trip cleanly.
- Each chain family's key provider (`ChainKeyProvider`, section 4.1) declares its own derivation path (its `derivationPath` function) and curve, so the keyring stays generic: it derives what a key provider asks for and applies no chain-specific logic itself.
- Multiple user-facing accounts ("Account 1", "Account 2", …) map onto these templates as recorded in ADR D8 (section 7): EVM increments the address index, Solana, Bitcoin and Dogecoin increment the hardened account level.

### 2.3 Hardened vs. non-hardened derivation, and why it matters

BIP-32 defines two child-derivation modes:

- **Non-hardened** (index < 2³¹): the child public key can be computed from the parent *extended public key* alone. This enables watch-only wallets — an xpub can generate the whole address sequence without any private material. The cost is a known weakness: anyone who obtains the parent extended public key **and any one non-hardened child private key** can reconstruct the parent private key (the chain code in the xpub lets them reverse the derivation arithmetic), and from it every sibling key.
- **Hardened** (index ≥ 2³¹, written with `'`): derivation mixes in the parent *private* key, so child keys cannot be derived from the xpub, and the reconstruction attack above is impossible across a hardened boundary.

Our policy, per requirement 2 and BIP-44 itself: **`purpose`, `coin_type`, and `account` are always hardened; only `change` and `address_index` may be non-hardened** (and on ed25519 chains even those are hardened, as SLIP-0010 requires).

Why hardened account-level derivation protects sibling assets: suppose a single Ethereum private key leaks — say through a compromised dApp interaction — and an attacker also obtains an extended public key the wallet exported for watch-only or balance-indexing purposes. If the tree were non-hardened all the way up, that pair could be walked back up to the master key and then down into the Bitcoin, Solana, and Dogecoin branches: one leaked key would drain every asset. With hardening at `coin_type'` and `account'`, the reconstruction stops at the hardened boundary. The blast radius of a leaked key is at most the non-hardened subtree it belongs to — one account of one asset — never the siblings and never the master. Each asset, and each account within an asset, lives in its own cryptographic compartment.

Practical corollary: the wallet may only ever export extended public keys from **below** the hardened account level (e.g. the xpub at `m/84'/0'/0'`), and any such export must be treated as privacy-sensitive (it reveals all addresses in that account) even though it is not, by itself, key material.

### 2.4 Secure storage on mobile

The recovery phrase exists in exactly two places: encrypted at rest in platform secure storage, and transiently in memory during derivation or signing (memory rules in section 5.5). The invariant, restated because it is the product: **the phrase never leaves the device.** There is no cloud sync of key material, no server-side backup, and no telemetry that could carry it. Anything that would transmit the phrase off-device is a design violation, not a configuration option.

This section describes what the app actually does (rewritten in phase 9 to close threat-model finding N-01; an earlier version described a custom Secure Enclave envelope that was never built). All storage goes through `expo-secure-store` 57.0.4, and every read and write of key material goes through one module, `app/src/wallet/storage.ts`.

**Two storage classes.** The phrase is kept in one of two forms:

- *Protected* (the default whenever the phone can support it): stored with `expo-secure-store`'s `requireAuthentication: true`. On **Android** the phrase is encrypted with an AES-256-GCM key in the Android Keystore that is created with `setUserAuthenticationRequired(true)` and no validity window, so the key can be used only through the system biometric prompt, once per operation; writes and reads each show the prompt. The prompt accepts strong (class 3) biometrics only and offers no PIN fallback, so a phone with no enrolled strong biometric cannot use this class. On **iOS** the item is a Keychain item with the accessibility class `WhenUnlockedThisDeviceOnly` and the access-control flag `biometryCurrentSet`; reading it requires Face ID or Touch ID (creating it does not prompt). Whether the Android key is StrongBox- or TEE-backed is decided by the platform and has not yet been verified on a real phone.
- *Standard*: the same package without `requireAuthentication`, with `WhenUnlockedThisDeviceOnly` on iOS. The phrase is encrypted at rest and never migrated by OS backups, but code running inside the app can read it without any prompt while the phone is unlocked. This is the fallback for phones without strong biometrics, for Expo Go on iOS (which lacks the `NSFaceIDUsageDescription` entry the protected class needs; the `expo-secure-store` config plugin in `app.json` adds it to development and store builds), and for any platform refusal.

**The invalidation rule, and why it matters.** Both platforms permanently invalidate a protected item when the enrolled biometrics change: on Android when a fingerprint or face is added or all are removed, or when the screen lock is turned off; on iOS when a finger is added or removed or Face ID is re-enrolled. After that, this phone can never read the protected phrase again, and the user must restore from the written backup. The app detects this (the read returns nothing), says so in plain words instead of treating the wallet as missing, and never overwrites the protected entry silently. Because this trades "malware cannot read the phrase silently" for "a biometric change locks the phone out of the wallet", the policy is a single switch (`PHRASE_PROTECTION_POLICY` in `storage.ts`: `automatic`, `opt-in` or `off`), currently `opt-in`: the phrase stays in standard secure storage until the user chooses "Protect with biometrics" in Settings, where the trade-off is explained, because moving every existing install's phrase silently into a regime that a fingerprint change can lock would be too surprising. The choice is recorded for leadership and `automatic` remains one constant away.

**Moving existing installs.** A new wallet's phrase is written in standard storage first and then moved. Existing installs move at their first approval after the update. The move is a state machine that can be interrupted at any step without losing the phrase: write the protected copy, read it back and compare, record "protected" in a small meta entry, and only then delete the standard copy. A failure at any step deletes the incomplete protected copy and keeps the standard one; if deleting the standard copy fails, the next protected read compares the two and deletes it only if they are identical. Every outcome is recorded and shown in Settings (`storageProtection()`), including the platform's own error text.

**Launch without a prompt.** Because opening a protected phrase always shows the system prompt, the app keeps each account's public addresses and derivation paths (no key material) in standard secure storage and draws the Home screen from them. The phrase is opened only for an operation that needs it: signing, revealing the phrase, or creating a new account's addresses.

**Biometric gating policy.** Each sensitive action (send, signature, WalletConnect approval, seed reveal, smart-account change, unlocking the auto-lock screen) first calls the app-level prompt `requireLocalAuth` (`biometric.ts`). When the phrase is protected, that prompt *is* the system prompt that opens the phrase, and the opened phrase is held for at most 30 seconds, for one use, by the signing call that follows, so the user sees one prompt per operation. In that case the approval is biometric-only. When the phrase is in standard storage, the app-level prompt is the `expo-local-authentication` prompt with the OS passcode as fallback, and phones without enrolled biometrics proceed without a prompt (documented in `biometric.ts`); for those phones the OS lock screen is the only protection. There is no wallet-level passcode: the recorded decision in `lock.ts` is that a JavaScript PIN pad would be weaker than the OS credential. Session private keys (section 3.4) follow the phrase: a new one is stored in the protected class when the phrase is protected; keys created earlier stay where they were until revoked or expired.

**Imported keys (ADR D9).** A private key the user imports is not derived from the phrase and is not backed up by it. It is stored in its own `expo-secure-store` entries with the phrase's class and protection, moved into the protected class together with the phrase when the user opts in, and labelled everywhere as not covered by the recovery phrase.

**Backup.** Backup is the BIP-39 phrase itself, shown once at onboarding (and on explicit re-reveal behind a fresh authentication) for the user to record offline. Screenshots are blocked on the backup and reveal screens (`FLAG_SECURE` on Android via `expo-screen-capture`, proven on the emulator; iOS behaviour unverified on a device). The Import screen does not yet block screenshots (threat-model N-04). Any future encrypted-cloud-backup feature must encrypt with a key derived from a user secret on-device, so the ciphertext alone is useless to the storage provider — but no such feature exists in the current design.

---

## 3. Account Abstraction design

Account Abstraction is the product differentiator: smart contract accounts on EVM chains, with gas sponsorship, batching, session keys, and on-chain recovery. The design goal is that AA feels native while never compromising the two invariants — in particular, the single seed phrase must recover smart accounts exactly as it recovers plain keys.

### 3.1 Counterfactual smart accounts from the seed (decision D4)

An ERC-4337 smart account is a contract, and contracts are not derived from seeds. The bridge is deterministic deployment:

1. The **owner EOA key** derives from the seed at the standard Ethereum path (`m/44'/60'/0'/0/x`). This key is never used as a transaction sender for the smart account; it is the account's *signer/owner*.
2. A fixed, audited **account factory contract** deploys account instances via `CREATE2`. Under `CREATE2`, the deployed address is a pure function of `(factory address, salt, init code hash)` — it does not depend on who sends the deployment or when.
3. The **salt** is deterministic: the wallet uses the account index (0, 1, 2, …). The init code embeds the owner EOA address.

Therefore the smart account address is a pure function of *(seed, derivation index, factory address, account implementation)*. The wallet can compute it — and display it, and receive funds at it — before the contract exists on-chain. This is a **counterfactual** account. The contract is deployed lazily: the first UserOperation from the account carries the factory call (the `factory`/`factoryData` fields of the UserOperation), and the EntryPoint deploys the account and executes the operation in one atomic step. Gas for that deployment can itself be sponsored by a paymaster, so a brand-new user can transact with zero ETH.

**Recovery consequence (this is the crux):** a user who restores from their seed phrase on a new device re-derives the same owner EOA, and the wallet recomputes the same `CREATE2` inputs, producing the same smart account address — whether or not the account was ever deployed. One seed phrase recovers plain EOAs *and* smart accounts, satisfying decision D1 with no extra backup artifact. The wallet persists (and can rediscover from public chain data) the tuple `(factory, implementation, salt)` per account; these are public parameters, not secrets, so storing them in ordinary app storage or re-deriving them from the wallet's known defaults is safe.

Because the same factory can be deployed at the same address on every EVM chain (factories are themselves deployed via deterministic-deployment proxies), the user gets the **same smart account address on every EVM chain**, matching the cross-chain address expectation users have from EOAs.

**Version pinning caveat:** the counterfactual address is only stable if the factory address and init code hash are stable. Upgrading to a new account implementation or factory changes the computed address for *not-yet-deployed* accounts. The wallet therefore records which `(factory, implementation)` pair each account was created under, and recovery must check known historical pairs when rediscovering accounts. New account versions apply to newly created accounts; existing accounts upgrade through their own upgrade mechanism (section 3.5), never by silently recomputing addresses.

### 3.2 UserOperation lifecycle

ERC-4337 moves the transaction lifecycle off the protocol's native transaction pool and into an account-level object called a **UserOperation**, executed through a singleton **EntryPoint** contract. The flow through our stack:

```
User intent (e.g. "send 50 USDC", or a batch)
   │
   ▼ 1. BUILD  (wallet engine / chains-evm)
UserOperation draft:
  sender            = smart account address (counterfactual or deployed)
  nonce             = read from EntryPoint (2D nonce: key ‖ sequence)
  factory/factoryData = present only if account not yet deployed
  callData          = account.execute(target, value, data) or executeBatch(...)
  gas fields        = callGasLimit, verificationGasLimit, preVerificationGas,
                      maxFeePerGas, maxPriorityFeePerGas
   │
   ▼ 2. ESTIMATE & SPONSOR
  eth_estimateUserOperationGas → gas limits (bundler RPC)
  optional paymaster flow (section 3.3) → paymaster fields
   │
   ▼ 3. SIGN  (keyring, on-device, biometric-gated)
  signature over the userOpHash (which binds the EntryPoint address
  and chain id, preventing cross-chain/cross-EntryPoint replay)
   │
   ▼ 4. SUBMIT
  eth_sendUserOperation → bundler
   │        bundler validates, includes op in a bundle,
   │        submits bundle as a real tx to EntryPoint.handleOps()
   ▼
  EntryPoint: deploys account if needed → validates signature via
  account.validateUserOp() → validates/charges paymaster → executes callData
   │
   ▼ 5. TRACK
  eth_getUserOperationReceipt / eth_getUserOperationByHash (bundler RPC),
  plus normal log monitoring once the containing tx lands
```

Design rules the engine enforces:

- **Simulation before signature.** Every UserOperation is simulated (gas estimation plus a dry-run of the call) and the decoded effects are shown to the user before the signing prompt. Signing is the last step, never the first.
- **The signature binds everything.** The `userOpHash` covers all fields including paymaster data, the chain id, and the EntryPoint address, so a bundler or paymaster cannot mutate a signed operation.
- **EntryPoint is pinned.** The wallet targets a specific audited EntryPoint version per chain (v0.7-era interface as the baseline; the field layout above follows it). EntryPoint upgrades are a deliberate, reviewed migration — new versions change the UserOperation encoding and must never be adopted implicitly. Version differences are absorbed inside `@shiba-wallet/chains-evm` so the engine-level model stays stable.

### 3.3 Paymasters: sponsored and ERC-20 gas

A **paymaster** is a contract that pays gas on behalf of the account, enabling two headline features:

- **Sponsored transactions.** A dApp, the wallet vendor, or a promotion covers gas. Flow: after building the draft op, the engine calls a paymaster service's API, which returns the paymaster address and `paymasterData` (typically containing a signature from the sponsor authorizing this specific op, with an expiry). The user signs the complete op; the EntryPoint debits the paymaster's stake instead of the account.
- **ERC-20 gas.** The user pays gas in USDC or another token. The paymaster fronts the native gas and the account reimburses it in tokens during execution (via a pre-approved allowance or a permit bundled into the same op — batching makes the approve+pay atomic). The engine must display the effective token price of gas, sourced from the paymaster's quote, and enforce a user-visible maximum.

Rules: a paymaster only ever *adds fields to* an op; it never sees or influences key material, and a paymaster failure (service down, quote expired, sponsorship refused) degrades gracefully to self-paid gas with a clear UI state. Paymaster contracts hold no user funds in our design; the ERC-20 flow debits per-operation.

### 3.4 Session keys, batching, social recovery

**Batching.** The account's `executeBatch` turns multi-step flows (approve → swap; pay-gas-in-token → transfer) into one atomic UserOperation: one signature, one confirmation, no stranded intermediate state. The engine models a transaction as a list of calls from day one, so batching is the default shape, not a special case.

**Session keys.** A session key is a separate secp256k1 signing key, never derived from the recovery phrase, that a Kernel v3.3 smart account accepts only within a grant: Kernel's permission validation, made of one signer module (ZeroDev's ECDSASigner, holding the key's address) and a list of policy modules (`packages/chains-evm/src/kernel-permissions.ts`, `kernelPermissionFromGrant`). The user authorises a grant with one owner-signed operation behind the biometric gate; the wallet installs grants only this way and never uses Kernel's "enable mode" signature (`app/src/wallet/sessions.ts`, header, "INSTALL MODE"). The key then signs operations for the account without further interaction from the user. What the installed policies enforce on-chain, whoever signs and whatever software prepared the operation:

- which calls the key may make: a list of (target, function selector) pairs, each with a cap on the value of a single call and optional rules on the call's arguments, such as "the recipient equals the merchant" or "the amount is at most the cap" (CallPolicy v0.0.4; `encodeCallPolicyData`);
- a time window with a mandatory expiry (TimestampPolicy; `validateSessionKeyGrant` refuses a grant without an expiry);
- when the grant includes it, a count of operations, each valid no earlier than its slot; the count is a total number of operations, not a number per period, and missed slots can be used later (RateLimitPolicy; `packages/chains-evm/src/kernel-subscription.ts`, header);
- when the grant includes it, a fee budget: each operation is charged its declared gas limits times its declared maximum fee per gas against the remaining budget (GasPolicy; same header);
- in every grant, that the key cannot produce an ERC-1271 signature for the account (the signer's flag `KERNEL_PASS_FLAG_SKIP_SIGNATURE`).

The deployed policies cannot enforce an amount per day or per period. CallPolicy checks each call on its own and never adds amounts up; one operation may be a batch of several calls, each checked against the same per-call cap; and RateLimitPolicy counts operations, not transfers (`packages/chains-evm/src/kernel-spending.ts`, header: "ZeroDev's CallPolicy caps EACH CALL (a batch of N calls spends N caps in one operation …); RateLimitPolicy counts operations; neither is a cumulative amount limit"; `kernel-subscription.ts`, header, "RESIDUAL RISK"; `docs/PERSONAL_AGENT_THREATS.md`, section 7.5). The repository records no deployed module that closes this gap for Kernel v3.3 (the same sources). A leaked or misused session key is therefore bounded by its grant only in the dimensions listed above. The grant does not bound:

- the total amount moved: within the allowed calls and the cap per call, one operation can move up to the account's whole balance of a token the grant lets the key transfer (a batch of two transfers under a rule of one operation per period was included on Ethereum Sepolia on 2026-12-19, `docs/PERSONAL_AGENT_THREATS.md` section 13 item 1; batches of up to 1,800 transfers were accepted in simulation, section 12 item 1);
- the fees, when the grant has no fee budget: the account pays the fees of the key holder's operations from its own ETH and EntryPoint deposit (shown in simulation, section 12 item 4);
- even with a fee budget, the number of calls in one operation for a holder that submits its own operations, because the key holder chooses the declared fee (`kernel-subscription.ts`, header; section 12 item 3).

The scheduled templates (subscriptions, recurring payments and recurring swaps) always carry a fee budget (`validateSubscription` in `kernel-subscription.ts`; `validateDcaTerms` in `packages/chains-evm/src/kernel-dca.ts`); grants made with the manual form and grants requested through ERC-7715 need not (`buildManualGrant` in `sessions.ts`, where the budget field may be left empty; `grantFromErc7715Request` in `kernel-permissions.ts`, where `gasBudget` is optional).

Who holds the key depends on where the grant came from (`SessionSource` in `sessions.ts`):

- manual grants, recurring payments (`app/src/wallet/recurring.ts`) and recurring swaps (`app/src/wallet/dca.ts`): the key is generated on the phone (`newSessionKey`, through the engine's `generateSessionPrivateKey`) and kept in the phone's secure storage, in the class the phrase has when the key is made (section 2.4); a recurring payment's or recurring swap's key is never shown or handed over (`RECURRING_KEY_NEVER_EXPORTED` and `DCA_KEY_NEVER_EXPORTED` in `app/src/wallet/subscriptions.ts`);
- subscriptions (feature 69): the key is generated on the phone, shown once to be handed to the merchant, and deleted from the phone when the user confirms the hand-over; after that the merchant holds it (`subscriptions.ts`, header, "WHO HOLDS THE KEY", and `buildSubscriptionKeyExport`);
- grants requested by a dApp through ERC-7715 over WalletConnect: the dApp makes and holds its own key, and the wallet receives only the key's address and stores no private key (`app/src/wallet/WalletConnectContext.tsx`, the `installSession` call with `sessionPrivateKey: null`).

Revocation is one owner-signed operation that uninstalls the permission (`permissionRevokeCall`); grants also end at their expiry. A revocation does not undo operations already included, and after a wipe or a restore the wallet no longer lists grants that are still active on-chain (threat model T-52).

*Corrected on 2026-12-19* (`docs/PERSONAL_AGENT_THREATS.md`, section 10, item 2). This paragraph used to describe a policy such as "this key may call this game contract, spending at most X per day, until this expiry", a key "stored under the same hardware-backed encryption", and said that "a leaked session key is bounded by its policy". The deployed policies cannot enforce an amount per day, subscription keys and ERC-7715 keys are held off the phone, and the policy bounds neither the total amount nor, without a fee budget, the fees.

**Social recovery.** Because the account is a contract, recovery can be programmable: the user designates guardians (other wallets, hardware keys, institutional co-signers, or a second device), and a recovery module allows a guardian quorum to rotate the account's owner key after a mandatory time delay, during which the current owner can veto. This complements, not replaces, the seed phrase: the seed remains the universal backup (D1); social recovery covers the case where the seed itself is lost, for the smart-account portion of the portfolio. UTXO and Solana assets have no equivalent on-chain mechanism, and the UI must never imply otherwise.

### 3.5 Modular accounts: ERC-7579

Rather than a monolithic account contract, the wallet targets **ERC-7579** (minimal modular smart accounts), which standardizes how accounts install and execute **modules** of four kinds: validators (signature/policy checks — the owner-key validator, session-key validators, passkey/WebAuthn validators), executors (contracts that may initiate actions from the account, e.g. automated strategies), hooks (pre/post-execution checks like spending limits), and fallback handlers. The payoffs:

- Session keys, social recovery, spending limits, and passkey signing are *modules we install*, not features we fork the account contract to obtain.
- Modules are portable across ERC-7579-compliant account implementations, so we are not locked into one account vendor (flexibility invariant). The engine treats "account implementation" as a pluggable choice behind the `SmartAccountSpec` interface in `@shiba-wallet/chains-evm`, implemented today for Kernel v3.3 (`createKernelAccountSpec`), Kernel v3.3 behind an EIP-7702 delegation (`createKernel7702AccountSpec`) and SimpleAccount (`createSimpleAccountSpec`).
- Account upgrades become module installs/uninstalls (each requiring an owner-signed, user-confirmed operation) instead of proxy-implementation swaps in the common case.

Module trust policy: only modules from an allowlist shipped with the wallet (audited implementations) can be installed through our UI; installing an arbitrary module address is a developer-mode action with explicit warnings, because a malicious validator module is equivalent to key theft for that account.

### 3.6 EIP-7702: AA for plain EOAs

EIP-7702 (live on Ethereum mainnet since the Pectra upgrade) lets an **EOA** attach a signed authorization to have code — a delegate contract — execute at its address. This is the AA path for users and chains where a separate smart-account address is undesirable:

- The user's existing seed-derived EOA (`m/44'/60'/0'/0/x`) *becomes* smart: same address, same history, now with batching, sponsorship, and session keys, by delegating to an audited ERC-7579-compatible delegate contract.
- ERC-4337 EntryPoint versions with 7702 support treat such delegated EOAs as valid senders, so one UserOperation pipeline (section 3.2) serves both real smart accounts and 7702-delegated EOAs; the difference is confined to the account specification in `@shiba-wallet/chains-evm` (`createKernel7702AccountSpec` beside `createKernelAccountSpec`), which `SmartAccountClient` uses for both.

The engine therefore models "account" as one of three EVM account kinds behind a common interface: plain EOA (legacy signing only), 7702-delegated EOA, and ERC-4337 smart account. Which kinds are offered on a network is decided in the app from that network's `EvmChainProfile` (section 4.1; for example `kernelV33Verified`, which `upgradeActionsOffered` in `app/src/wallet/delegation.ts` reads together with whether the delegate contract is deployed there), because 7702 and 4337 infrastructure roll out unevenly across EVM chains. The 7702 authorization signature is a distinct, clearly explained user action: it is powerful (it points the account's code at a contract) and the wallet only ever signs authorizations for its own allowlisted delegate contracts.

### 3.7 External infrastructure: what AA requires off-device, and how it stays pluggable (decision D5)

Be explicit about dependencies, because AA — unlike plain transactions — does not work with a bare chain RPC alone:

| Function | Infrastructure | Required? | Failure mode |
|---|---|---|---|
| Submit UserOperations | **Bundler RPC** (`eth_sendUserOperation`, `eth_estimateUserOperationGas`, `eth_getUserOperationReceipt`, …) | Yes, for any 4337 flow | No smart-account ops; wallet falls back to EOA/7702 direct transactions where possible |
| Sponsored / ERC-20 gas | **Paymaster service** (off-chain API + on-chain paymaster contract) | Only for sponsorship features | Ops proceed self-paid; feature-flagged off |
| Balances, token lists, history | Indexer / explorer APIs | For UX quality (chain RPC alone is insufficient for history) | Degraded history view; balances still available via RPC |
| Everything | Chain RPC nodes | Yes | Chain is offline in the wallet |

Vendor neutrality is enforced structurally, not aspirationally:

- The engine defines `BundlerClient` and `PaymasterClient` interfaces whose surface is exactly the standardized ERC-4337 RPC methods plus a minimal quote/sponsor call. Vendor SDKs are never imported into core or the chain family packages; a vendor is a *configuration entry* (URL + optional API key), not a code dependency.
- Multiple providers per chain are configured with ordered failover, and the user (or a future enterprise deployment) can override endpoints entirely, including self-hosted bundlers.
- Nothing any provider returns is trusted blindly: gas quotes are sanity-checked against chain data, paymaster data is covered by the user's signature, and receipts are verified against the chain once the bundle lands (see section 5.3 on compromised RPC).

The same neutrality applies on-chain: factory, account implementation, and modules are audited public contracts chosen by us, deployable by anyone, with no vendor-proprietary contract in the critical path.

---

## 4. How chains are supported (decision D3)

> **Corrected in phase 35 (2026-12-26).** Until then this section described a single `ChainAdapter` interface that every chain implements, with capability flags, an injected `ChainContext`, a `Signer` type and a common UTXO base class. That interface was never implemented: the core package declared a five-method stub that nothing used, and the stub has been removed. This section now describes the code as it is. A common adapter layer remains the intended direction; section 4.4 records it as planned new work, by the Chairperson's decision of 2026-12-26.

### 4.1 What exists

**The key half, in core.** Every chain family has a `ChainKeyProvider` (`packages/core/src/chains/types.ts`): its CAIP-2 chain id, SLIP-44 coin type, curve, name, a `derivationPath` function and `deriveAccount`, which returns a `DerivedAccount` with the path, the address, the public key and a `sign` callback that holds the private key in a closure. Key providers are pure: no I/O, deterministic from the seed. Core ships `evmKeyProvider`, `solanaKeyProvider`, and `bitcoinKeyProvider`, `bitcoinSignetKeyProvider` and `dogecoinKeyProvider`, the last three made by `createUtxoKeyProvider`. `ChainRegistry` maps CAIP-2 ids to key providers, and `HdKeyring` derives through it; the scripts, the examples and the engine's tests use them. The app does not: it keeps its own list (`CHAINS` and `chainByCaip2` in `app/src/wallet/chains.ts`).

**The network half, one package per family.** Each family package has its own API; there is no interface that all three implement.

- `@shiba-wallet/chains-evm`: a JSON-RPC transport (`httpTransport`) and `NodeClient`; EIP-1559 transactions (`signEip1559`); ERC-4337 smart accounts through `SmartAccountSpec` (implemented for Kernel v3.3, for Kernel v3.3 behind an EIP-7702 delegation, and for SimpleAccount) and `SmartAccountClient`, with `BundlerClient` and `PaymasterClient`; EIP-7702; tokens, NFTs and the feature modules (session keys, recovery, spending limits, bridges, swaps, staking, lending, names).
- `@shiba-wallet/chains-utxo`: `UtxoTransport` (implemented by `esploraTransport` and `blockbookTransport`), `buildTransfer` and `signAndBroadcast`, parameterized by a `UtxoNetwork` value (Bitcoin, Bitcoin signet and Dogecoin among them). These are functions, not a base class.
- `@shiba-wallet/chains-solana`: its own JSON-RPC transport (`httpTransport`) and `SolanaRpcClient`, message compilation (`compileMessage`), `signTransaction` with `TransactionSigner`, and SPL tokens.

**Narrow shared interfaces that are implemented and used.** `HistoryProvider` (core; implemented by `indexerHistoryProvider` in chains-evm, `esploraHistoryProvider` and `blockbookHistoryProvider` in chains-utxo, and `solanaHistoryProvider` in chains-solana), `PriceProvider` (`@shiba-wallet/prices`; implemented by `coinGeckoPriceProvider`), and in chains-evm `BridgeProvider` (two implementations, LayerZero OFT and Circle CCTP V2, held in a `BridgeRegistry`), `SwapQuoteProvider` (`zeroExSwapProvider`), `NftOwnershipProvider` (`alchemyNftOwnershipProvider`) and `TokenBalanceDiscoveryProvider` (`indexerTokenBalanceProvider`). These are the pluggable seams that exist today. The app creates the implementation it uses where it uses it (for example, `fetchSwapQuote` in `app/src/wallet/swap.ts` creates `zeroExSwapProvider`, and `app/src/wallet/bridge.ts` builds the `BridgeRegistry`); a further provider of one of these kinds is a further implementation of the same interface and a change at that place in the app, with no change to the engine code that consumes the interface.

**Signing.** Each family receives a signing callback, never a raw key: `DerivedAccount.sign` (EVM digests through `signEip1559` and the smart-account client, Solana messages), chains-utxo's `InputSigner` and chains-solana's `TransactionSigner`. The key stays inside the closure the key provider built. There is no shared `Signer` type. (The one family-package function that takes a private key, `createSessionKeyAccount` in chains-evm, builds such a callback for a session key, which is not derived from the recovery phrase.)

**Where the family is chosen.** In the app's non-visual layer, by the endpoint's kind (`NetworkKind` in `app/src/config/defaults.ts`: `evm-jsonrpc`, `esplora`, `blockbook`, `solana-jsonrpc`): balances in `fetchNativeBalance` (`app/src/wallet/balances.ts`), history in `historySourceFor` (`app/src/wallet/history.ts`), and one prepare and one send function per family in `app/src/wallet/send.ts` (`prepareEvmSend`, `prepareUtxoSend`, `prepareSolSend`, `sendEvm`, `sendUtxo`, `sendSol`). Several screens also branch by family; the Send screen, for example, picks the prepare function by the endpoint's kind.

**EVM networks are data.** Each EVM network is an `EvmChainProfile` entry in `app/src/config/evm-chain.ts` (chain id, default endpoints, and per-network fields such as `kernelV33Verified`, `aaPrefill` and `swapsOffered`, which decide what the app offers there), and a user can add a custom EVM network, which the app turns into a profile of the same kind (`app/src/wallet/custom-networks.ts`). Adding an EVM network therefore needs no change to the engine.

### 4.2 The registry and CAIP identifiers

`ChainRegistry` maps CAIP-2 chain ids to key providers (section 4.1). The identifiers themselves are used throughout the engine and the app:

- **CAIP-2** identifies a *chain*: `eip155:1` (Ethereum mainnet), `eip155:8453` (Base), `bip122:…` (Bitcoin genesis-hash namespace), `solana:…`. It is what WalletConnect and dApp sessions speak natively.
- **CAIP-19** identifies an *asset* on a chain: `eip155:1/erc20:0xA0b8…` (USDC on Ethereum), `eip155:1/slip44:60` (native ETH). Core's `AssetRegistry` keys the assets it tracks by CAIP-19, and the app's price lookups name assets the same way (`app/src/wallet/prices.ts`), so the same symbol on two chains is two distinct assets, and a token on an EVM chain is data, not code.
- **SLIP-44** coin types drive derivation only. Hundreds of EVM chains share coin type 60 (one key namespace) while having distinct CAIP-2 ids.

### 4.3 What adding a chain takes today

- **Another EVM network:** an `EvmChainProfile` entry, or a custom network added by the user. No engine change.
- **Another network of an existing non-EVM family** (Bitcoin signet was added this way): a key-provider configuration in core (`bitcoinSignetKeyProvider`), the matching `UtxoNetwork` in chains-utxo (`BITCOIN_SIGNET`; the two tables must agree), endpoint defaults in the app, and the app's own lists (`BITCOIN_SIGNET_CHAIN` in `app/src/wallet/chains.ts`).
- **A new chain family:** a new package with transport, transactions and history, a key provider in core, and changes in the app wherever it chooses by family (balances, history, send, and the screens that branch by family). This is not possible today without touching the app; section 4.4 is the plan that would make it so.

### 4.4 Planned new work: a common chain adapter layer

The Chairperson decided on 2026-12-26 that the layer described in earlier versions of this section is built later, as new work, and not during the phase 35 cleanup. The intent is unchanged: one interface per chain family for identity, addresses, building, fees, signing through a callback, broadcasting, balance, history and transaction status, with declared capabilities so that the app does not branch on the family, and a registry from which the app takes its chains.

Three repairs recommended for the phase 35 cleanup would prepare for it without building it: the JSON-RPC and HTTP transports of all three families throwing one typed error; the app's reader for "was this transaction included?" returning a result that does not depend on the family; and the app's per-family choice for sending gathered in one module. When the layer is built, its interface is a stability contract, and changing it is an ADR-level event (decision D3).

---

## 5. Security model and threat analysis

Assets at stake are irreversibly transferable; the security model is stated in terms of concrete attacker positions. For each: what the attacker gets, and what stops them.

### 5.1 Attacker with the phone

**Stolen, locked device.** The phrase is stored with `WhenUnlockedThisDeviceOnly` (iOS) and in Keystore-encrypted storage (Android), so file-system extraction yields ciphertext and the OS passcode protects the key (hardware rate limiting is the OS's job). A protected phrase additionally needs a biometric match to decrypt. **Cannot:** obtain the phrase or sign anything without unlocking the phone. **Can:** see whatever the OS leaks on the lock screen — so wallet push notifications must never contain balances or addresses. Whether the keys are StrongBox-, TEE- or Secure-Enclave-backed on real phones is unverified (threat model section 9).

**Stolen, unlocked device (snatched while in use).** Every send, signature, seed reveal and WalletConnect approval calls `requireLocalAuth` first. With a protected phrase that prompt is the system prompt that decrypts the phrase, so the check is enforced by the platform, not only by the app. With a standard-storage phrase the prompt is an app-level check only, and on phones without enrolled biometrics there is no prompt at all. Auto-lock is available on phones with enrolled biometrics but is off by default. **Cannot (protected phrase):** sign or read the phrase without the owner's biometric. **Can:** view balances and history in an open session, and, on a phone without biometrics, act as the user.

**Malware on the device / compromised OS.** Honest limit: a fully compromised OS on which the user keeps authorizing operations defeats any software wallet — the attacker sees what the user sees and can wait for legitimate biometric events. With a protected phrase, code inside the app process cannot read the phrase without raising a system prompt the user did not ask for; with a standard-storage phrase it can read it silently while the phone is unlocked. Each approval keeps the decrypted phrase in memory for at most 30 seconds (one use); the phrase itself is a JavaScript string that cannot be zeroed (section 5.5, threat-model N-03). On-chain session-key scopes and guardian delays bound what any single authorized operation can move, which is why large balances should live behind smart-account policies — once those modules are audited (condition C1).

### 5.2 Attacker with the backup (seed phrase)

**Can:** everything, eventually — the phrase *is* the wallet for every seed-derived asset on every chain (that is what D1 means). They re-derive all keys, including smart-account owner keys, and recompute counterfactual addresses.
**Cannot, immediately:** drain a smart account protected by a recovery-delay or spending-limit module without tripping the delay — the legitimate user's window to veto with their guardians. This asymmetry is a genuine AA advantage and a reason to promote policy modules for large holdings.
**Mitigations:** the optional BIP-39 passphrase (a phrase-plus-passphrase attacker model requires both factors); UI treatment of the phrase as radioactive (one-time reveal, no clipboard, no screenshots, never in any export or log). The wallet must be honest in UX: for plain EOAs and UTXO/Solana assets, phrase compromise is total compromise.

### 5.3 Malicious dApp

Position: a WalletConnect- or in-app-browser-connected dApp that can *request* things. The wallet's job is to make every request inert until a human approves an accurate description of it.

**Cannot:** touch the user's keys, sign anything silently, or bypass the per-operation approval. Session keys are a partial exception. A dApp can ask for one through ERC-7715 (decision D6 says how such a request relates to the rule that module installs are never grantable to dApps); once the user has confirmed the install, the dApp holds a key that the account accepts without any further prompt. What that key can do is bounded on-chain by the grant's policies only in the dimensions section 3.4 lists: the allowed calls with a cap per call, the time window and, when the grant includes them, a count of operations and a fee budget. It is not bounded in total amount, and when the grant has no fee budget it is not bounded in fees either (section 3.4; `docs/PERSONAL_AGENT_THREATS.md`, sections 7.4, 12 and 13). *Corrected on 2026-12-19* (`docs/PERSONAL_AGENT_THREATS.md`, section 10, item 2): this paragraph used to say "Session keys look like an exception but are not: their scope is enforced on-chain by the validator module, so even a dApp that obtained a session key it shouldn't have is bounded by the signed policy." That is true of the dimensions the policy covers, but the signed policy does not bound the total amount, and without a fee budget it does not bound fees.
**Can attempt:** deceptive requests. The defenses, in order of importance:

1. **Simulation and decoding before every signature** (section 3.2): the confirmation screen shows decoded effects — recipient, amounts, token approvals with their true allowance (flagging unlimited approvals), and for smart accounts the full decoded batch — not raw calldata or an opaque hash.
2. **Typed-data discipline:** `eth_signTypedData_v4` requests are parsed and hashed by the wallet itself; a domain for another chain, unknown domain fields, or a non-canonical `EIP712Domain` declaration is declined, and `eth_sign` (raw hashes) is not offered. Above the full raw message, the approval sheet shows a decoded summary for the common high-risk schemas — EIP-2612 `Permit`, DAI-style permits, and Uniswap Permit2 `PermitSingle`, `PermitBatch`, `PermitTransferFrom`, `PermitBatchTransferFrom` and the witness variants — listing the token, spender, amount and expiry. A schema is recognised only when the request's own type definition matches the canonical one field for field. Amounts use the token's decimals when it is tracked on the active chain and are otherwise shown as raw base units, labelled as such; "Unlimited" appears only at exactly the maximum value (uint256, or uint160 for Permit2) and is never hidden. Warnings appear for unlimited amounts, expiries more than 30 days away, a spender that has no contract code or carries an EIP-7702 delegation, and a Permit2-shaped message whose verifying contract is not the canonical Permit2 contract `0x000000000022D473030F116dDEE9F6B43aC78BA3`. Other typed data gets a generic field list with addresses in full. The summary is informational: it never blocks or declines a request (`app/src/wallet/typed-data-summary.ts`).
3. **7702 authorizations and module installs are wallet-internal operations only** — never grantable to a dApp request, because each is equivalent to handing over the account (sections 3.5, 3.6). *Note added on 2026-12-19:* a dApp's ERC-7715 request does lead to the wallet installing a session permission after the user confirms it; decision D6 (section 7) now states exactly what a dApp can and cannot cause to be installed that way.
4. **Origin signal:** the dApp's name and URL are self-reported metadata. Every WalletConnect approval sheet also shows the result of WalletConnect's Verify service, which the SDK attaches to each proposal and request: "Verified by WalletConnect: origin matches" when the attested origin equals the URL the dApp claims (this proves where the request came from, not that the dApp is safe), "UNVERIFIED" when the origin could not be confirmed, "MISMATCH … likely phishing" when it came from a different site, and "Flagged as a scam by WalletConnect" when Verify flags it. For a mismatch or a scam flag the approve button stays disabled until the user turns on an explicit "I understand the risk" switch. Connected sessions are listed on the Connections screen and can be disconnected there; there are no per-origin permission lists beyond that.

Residual risk: a user who approves an accurately-described malicious transaction loses those funds. The wallet's obligation is that the description be accurate and legible; it cannot approve on the user's behalf, in either direction.

### 5.4 Compromised RPC / bundler / paymaster

Position: the attacker controls network infrastructure the wallet talks to. This is why the network layer is drawn below the trust boundary.

**Cannot:** steal keys (never transmitted); alter a signed transaction or UserOperation (any mutation invalidates the signature — the userOpHash binds all fields including paymaster data, chain id, and EntryPoint).
**Can:** lie about state (fake balances, fake fee levels, fake "confirmed" status), censor (drop transactions), and observe (link the user's addresses to their IP — a real privacy loss).
**Mitigations:**

- **Cross-checking:** balance and receipt data for material operations are verified against a second, independently configured provider; discrepancies surface to the user rather than being silently resolved.
- **Fee sanity bounds:** fee suggestions from any provider are clamped against protocol-derived data (e.g. recent base fees) so a malicious node cannot induce a 100× overpayment.
- **Censorship degrades loudly:** a submitted-but-never-included operation is surfaced with a resubmit-elsewhere path (failover providers, user-supplied endpoints), never shown as vaguely "pending" forever.
- **Address-integrity rule:** receive addresses and counterfactual smart-account addresses are always computed locally from local keys and local CREATE2 inputs — **never fetched from any network service** — so no RPC can substitute an attacker address at the moment of receiving.

### 5.5 Supply chain and memory hygiene

**Supply-chain policy.** All cryptography comes from the audited, zero-dependency `@noble`/`@scure` suite (`@scure/bip32`, `@scure/bip39`, `@noble/curves`, `@noble/hashes`). Hand-rolled primitives are prohibited absolutely — including "just a quick keccak" in a test. Beyond crypto: exact-version pinning with a committed lockfile and `npm ci` only; new dependencies and version bumps in key-adjacent packages require review of the diff, not just the changelog; the dependency count in `packages/core` is kept near zero on principle, because every core dependency is inside the secret-handling trust boundary. CI verifies published-package integrity against the lockfile.

**Memory hygiene.** Secrets in a garbage-collected runtime need explicit discipline, applied honestly:

- Secrets live only in `Uint8Array` buffers, never in JavaScript strings (strings are immutable, get interned/copied, and cannot be zeroed). The mnemonic is converted to bytes at the earliest moment and the UI layer treats the displayed words as a one-time render.
- Every secret buffer is zeroed (`fill(0)`) in a `finally` block the moment its use ends. The keyring's public API is structured so raw key bytes never escape it: the chain family packages get a signing callback, never a raw key (section 4.1), and derivation happens inside the keyring per-operation rather than keeping unlocked keys resident.
- Decrypted seed lifetime is one operation: unlock (biometric) → derive → sign → zero. There is no "unlocked wallet" state in which the seed sits decrypted in memory between operations.
- Stated limitation, not glossed over: JavaScript engines may copy buffers during GC compaction, and `fill(0)` cannot reach those copies; this is a known residual risk of the platform. It is mitigated by the short lifetimes above and by hardware gating (the persistent form of the seed is always ciphertext), and it is one motivation for keeping the option open to move the keyring's hot path into native code or an MPC scheme later (section 6) without touching the architecture around it.
- Logging/telemetry policy: no secret, address-cluster, or seed-adjacent value is ever loggable; log calls in key paths are lint-blocked.

---

## 6. Flexibility mechanisms

Requirement 4 is "no architectural lock-in." The concrete mechanisms, most of which have appeared above, collected in one place:

**Interface seams (the plugin boundaries).** Each seam is an interface, in core or in a family package; the right-hand column says what can change behind it today:

| Seam | Interface | What can change behind it |
|---|---|---|
| Chains | `ChainKeyProvider` + registry (keys); one package per family for the network half (section 4.1); a common adapter interface is planned (section 4.4) | Any new EVM network as a data entry; new providers of history, prices, bridges, swaps, NFT ownership and token discovery as further implementations of their interfaces. A new chain family needs app changes today. |
| Signing | Per-family signing callbacks (`DerivedAccount.sign`, `InputSigner`, `TransactionSigner`); no shared `Signer` type yet | Seed-derived keys and imported keys through `DerivedAccount.sign`; passkeys for the smart account through its `SmartAccountSpec` (`KernelPasskeySpec`); other signers (hardware wallets, MPC/TSS shares) have no common seam yet (section 4.4) |
| Smart accounts | `SmartAccountSpec` and `SmartAccountClient` (chains-evm) | Account implementation and factory vendors; ERC-7579 keeps modules portable across them |
| AA infrastructure | `BundlerClient`, `PaymasterClient` | Any vendor or self-hosted instance; standardized 4337 RPC surface, config-only switching |
| Network transport | Per-family transports (`httpTransport` in chains-evm and chains-solana, `UtxoTransport` in chains-utxo), injected by the caller | Provider failover, user-supplied nodes, proxies, mocks in tests |
| Account features | ERC-7579 modules (on-chain) | Session keys, recovery, spending limits, future policy types — installed, not forked |
| App features | Engine-level service modules | Swaps, staking, fiat on-ramp as packages depending on core, never the reverse |

**Feature flags.** A typed, engine-level flag service gates every feature that depends on external infrastructure (paymaster sponsorship, per-chain 7702 availability, swaps) or is in rollout. Flags default to safe/off, are evaluated locally (a remote flag service may *disable* features as a kill switch but never enable a code path that shipped dark and unreviewed), and every AA capability degrades cleanly when its flag is off — sponsorship off means self-paid gas, not a broken send flow.

**Worked examples.**

- *Staking:* a staking package would consume the capability flags of the planned adapter layer (section 4.4) and the transaction pipeline, with per-chain staking specifics in the respective family packages; today staking is a chains-evm module (`packages/chains-evm/src/staking.ts`) that the app uses directly. Where staking intersects AA (e.g. batched delegate+stake, sponsored staking as an acquisition funnel, an executor module auto-compounding under an on-chain policy), those are a module install and a service package — zero core changes.
- *Swaps later:* a swap service package turns quotes from pluggable aggregator clients into ordinary `ContractIntent`s; on smart accounts, approve+swap is one batched UserOperation. The engine already models multi-call transactions, so nothing new is needed in core.
- *MPC later:* a signer backed by a threshold-signature scheme (device share + remote or second-device share) would be a second kind of signing callback beside the seed-derived `DerivedAccount.sign`. The family packages and the smart-account engine take signing callbacks, never raw keys (section 4.1), so they would not change; the app's key handling, which derives keys from the phrase today (`app/src/wallet/WalletContext.tsx`), would gain a second key-provenance type. Note the product decision this would entail: pure-MPC keys are not BIP-39-recoverable, so MPC would ship as an *additional* account type, never a silent replacement for the seed-rooted model — D1 remains the default.

**The dependency rule that makes it hold:** dependencies point inward only. Feature packages depend on core; core depends on nothing but audited crypto. The chain family packages depend on core; core never imports one of them. The app shell depends on the engine; the engine has no idea the app exists. Any proposed change that would reverse one of these arrows is, by definition, an architecture change requiring an ADR — that review gate is itself the lock-in defense.

---

## 7. Architecture Decision Records

This section is the canonical home of the ADRs (the separate `docs/DECISIONS.md` once planned was never created). Format: context, decision, consequences.

### D1 — Single BIP-39 seed roots all assets, including ERC-4337 owner keys

- **Context:** Non-custodial recovery (requirement 2) must cover every asset, and Account Abstraction (requirement 3) introduces accounts that are contracts, not keys. Multiple backup artifacts multiply user error and support burden.
- **Decision:** One BIP-39 mnemonic derives, via BIP-32/BIP-44/SLIP-0010 hardened paths, every key for every chain — including the owner EOA of each ERC-4337 smart account. Smart accounts are counterfactual `CREATE2` contracts whose addresses are recomputable from the seed-derived owner plus public parameters, so the single phrase recovers them too.
- **Consequences:** One phrase to back up and one to protect: seed compromise is total compromise (mitigated by the optional BIP-39 passphrase and by on-chain policy modules for smart accounts). Session keys and any future MPC keys are deliberately outside the seed tree and must be documented as such. Recovery must include smart-account rediscovery logic (known factory/implementation pairs).

### D2 — Core wallet engine is pure, UI-agnostic TypeScript

- **Context:** The first deliverable is a React Native app, but leadership requires maximum flexibility (requirement 4), including future form factors (browser extension, CLI, desktop) and testability without a device.
- **Decision:** `@shiba-wallet/core` contains no React, React Native, or platform-native dependencies. Platform concerns (secure storage, biometrics) are injected behind interfaces implemented by the app shell.
- **Consequences:** The engine runs and is fully testable in Node/CI; the same core can back any future client. Cost: platform capabilities must always be modeled as injected interfaces, and the app shell carries the native bridge code. GC-runtime memory-hygiene limits (section 5.5) are accepted, with a keyring-native-code escape hatch preserved.

### D3 — Chain support: key providers in core, one package per chain family, CAIP identifiers; a common adapter layer planned (revised, phase 35)

- **Context:** Requirement to support four launch chains and extend to thousands of assets without core rewrites.
- **Decision (as built):** Every chain family has a `ChainKeyProvider` in core (derivation parameters, curve, address) registered under its CAIP-2 chain id; SLIP-44 coin types drive key derivation; assets are identified by CAIP-19. The network half of each family is its own package with its own API, joined by narrow shared interfaces (history, prices, bridges, swaps, NFT ownership, token discovery). EVM networks are data entries.
- **Decision (planned):** A common `ChainAdapter` interface with capabilities and a registry the app reads its chains from, so that a new chain family needs no app change (section 4.4). The Chairperson decided on 2026-12-26 to build it later, as new work.
- **Consequences:** Adding an EVM network is a data entry, and adding a provider of history, prices, bridges, swaps, NFT ownership or token discovery is a further implementation of its interface; adding a chain family touches the app until the planned layer exists. Once built, the adapter interface is a stability contract: changing it is an ADR-level event.
- *Revised in phase 35 (2026-12-26).* The earlier text said every chain implements `ChainAdapter`; that interface was never implemented (section 4, the status note).

### D4 — Smart accounts are counterfactual CREATE2 contracts with deterministic, index-based salts (new)

- **Context:** D1 requires seed-phrase recovery of smart accounts; users expect a receivable address before funding gas; users expect the same address across EVM chains.
- **Decision:** Smart account addresses derive as `CREATE2(factory, salt = accountIndex, initCode(ownerEOA))`, with the owner EOA at the standard `m/44'/60'/0'/0/x` path. Deployment is lazy, via the first UserOperation's factory fields. The wallet pins audited `(factory, implementation)` pairs per account version, uses cross-chain-deterministic factory deployments for address parity across EVM chains, and checks historical pairs during recovery.
- **Consequences:** Full recovery from the phrase alone; receive-before-deploy works; same address on every EVM chain. Cost: factory/implementation upgrades change addresses for not-yet-deployed accounts, so account-version bookkeeping is mandatory and address computation must never be delegated to a network service.

### D5 — Bundler and paymaster access behind vendor-neutral, standards-shaped interfaces (new)

- **Context:** ERC-4337 requires off-device infrastructure (bundler RPC, paymaster services); the AA vendor market is young and volatile; requirement 4 forbids lock-in; requirement 1 forbids any infrastructure seeing key material.
- **Decision:** Core defines `BundlerClient` and `PaymasterClient` interfaces covering exactly the standardized ERC-4337 RPC methods plus a minimal sponsorship/quote call. Vendors are configuration entries (endpoints), never code dependencies; multiple providers per chain with ordered failover; user-overridable endpoints; all provider responses sanity-checked and covered by the user's signature.
- **Consequences:** Switching or multi-homing AA vendors is a config change; self-hosted bundlers are supported by construction. Cost: we forgo vendor-SDK conveniences and any vendor feature not expressible via the standard surface until it standardizes; we own the failover and verification logic.

### D6 — Target ERC-7579 modular accounts; EIP-7702 as the EOA on-ramp; per-chain account-kind capability flags (new)

- **Context:** AA features (session keys, social recovery, spending limits, passkeys) can be built into a monolithic account contract or composed as standard modules; meanwhile many users and some chains are better served by upgrading EOAs in place (EIP-7702) than by a new smart-account address; 4337/7702 support varies by chain.
- **Decision:** The default account implementation is ERC-7579-compliant, with session keys, recovery, and policy features delivered as allowlisted, audited modules. The EVM adapter models three account kinds behind one interface — plain EOA, 7702-delegated EOA, ERC-4337 smart account — selected per chain via capability flags, all sharing the UserOperation pipeline where applicable. Module installs and 7702 authorizations are wallet-internal, user-confirmed operations, never grantable to dApps.
- **Consequences:** Features arrive as module installs, not account forks; module portability across 7579 accounts prevents account-vendor lock-in; existing EOA users get AA at their existing address. Cost: module allowlist governance becomes a security-critical process (a malicious validator module equals key theft), and the three-kind account model adds state the engine must track per account per chain.
- **Clarified on 2026-12-19: ERC-7715 permissions requested by a dApp** (`docs/PERSONAL_AGENT_THREATS.md`, section 10, item 3). The decision's words "never grantable to dApps" do not mean that a dApp can never cause a module install. Over WalletConnect, a dApp's `wallet_requestExecutionPermissions` leads, after the user confirms it, to the wallet installing a session permission (a Kernel permission validation with its signer and policy modules) for a key the dApp holds. What holds is narrower, and is stated here as the code does it:
  - *Where.* The method is served only on WalletConnect connections made with a Kernel v3.3 smart account (`parseWcRequest` in `app/src/wallet/walletconnect.ts`, `ERC7715_KERNEL_ONLY_REFUSAL`), and the in-app browser does not offer it at all (`app/src/wallet/browser-bridge.ts`). Session keys are refused on every network other than a test network (`prepareSessionInstall` in `app/src/wallet/sessions.ts`, `assertFeatureAllowed('session-keys', …)`).
  - *What a dApp can ask for.* One permission per request, for the connection's own chain and bound account (`parseExecutionPermissionsRequest`), of the wallet-defined type `shiba-wallet:contract-calls` only (`ERC7715_CALLS_PERMISSION_TYPE`); every other permission type, including `native-token-allowance`, is refused, and the only rule type accepted is a mandatory expiry (`grantFromErc7715Request` in `packages/chains-evm/src/kernel-permissions.ts`). Within that type the dApp chooses: the address of its own session key (the request's `to`); the list of allowed calls, each a target contract, a function selector or none, a cap on the value of one call and optional argument rules in CallPolicy's conditions; an optional start time; an optional fee budget; an optional rate limit; and the expiry. The engine's `validateSessionKeyGrant` refuses a zero-address target (CallPolicy treats it as "any target"), a repeated (target, selector) pair, a call to the account itself with calldata or value, and a missing or already passed expiry; it sets no longest expiry (`docs/PERSONAL_AGENT_THREATS.md`, section 11).
  - *Corrected on 2026-12-19 (phase 31, slice p31-2; note added in slice p31-2b).* The passage above no longer describes what a dApp can ask for. Since slice p31-2, a grant a dApp requests must carry a fee budget (`ERC7715_FEE_BUDGET_REQUIRED`), must end at most 30 days after the request is read (`ERC7715_MAX_EXPIRY_SECONDS`, `ERC7715_EXPIRY_TOO_FAR`), and must put, on every allowed call to a token-moving function, a rule that fixes its recipient, spender or operator or one that caps its amount (`ERC7715_TOKEN_FUNCTIONS`, `ERC7715_TOKEN_CALL_RULE_REFUSAL`); `assertErc7715MinimumTerms` checks these three after `validateSessionKeyGrant`, inside `grantFromErc7715Request`. `validateSessionKeyGrant` itself still sets no longest expiry, so the manual form and the scheduled templates keep their own limits. Since slice p31-2b, the token-moving functions also include the four safe-transfer functions of ERC-721 and ERC-1155, and `validateSessionKeyGrant` refuses, for every grant made for an account, an allowed call to the account's validators, its session-permission modules or its guardian modules (the note on slice p31-2b below).
  - *What a dApp cannot choose.* It cannot name a module address, a hook, or which of the account's own functions the permission may use: the request has no field for any of them. The wallet maps every accepted request onto its own pinned modules (`KERNEL_PERMISSION_MODULES`: ECDSASigner, CallPolicy v0.0.4, TimestampPolicy, and GasPolicy and RateLimitPolicy only when the grant has a fee budget or a rate limit; `kernelPermissionFromGrant`), because `prepareSessionInstall` passes no module list to the engine's `prepareKernelPermissionInstall`, which then uses that default. The install attaches no hook and grants the permission access only to the account's `execute` function (`encodePermissionInstall`). The signer is always installed with the flag that stops the key from producing an ERC-1271 signature for the account.
  - *Who decides.* The wallet builds the install, shows the grant review, and lets the user drop calls or shorten the expiry only when the dApp allows adjustment (`narrowGrant` in `sessions.ts`); the install is one owner-signed operation after the biometric prompt, and the dApp gets its answer only after the permission has been read back from the chain (`app/src/wallet/WalletConnectContext.tsx`, the `permissions` branch).
  - *In short.* "Wallet-internal, user-confirmed" holds for these installs, and "never grantable to dApps" holds in the sense that a dApp can never choose which modules are installed, and can obtain no install without the user's confirmation; it does not hold in the sense that a dApp can never obtain a module install. Within the limits above, the terms of the grant are the dApp's choice, and the limits of section 3.4 apply to them.
  - *Not established for this note.* Whether a dApp's ordinary transaction or call batch (`eth_sendTransaction`, `wallet_sendCalls`) that calls the account itself, for example one of Kernel's module-install functions, is refused. The WalletConnect parsers refuse EIP-7702 authorisations and calls to the guardian modules (`requestsEip7702Authorization`, `touchesGuardianModules`), but no check that refuses a call to the account itself was found in `parseWcRequest` or `parseSendCalls`; such a request would still need the user's confirmation on the approval sheet. This is an open point, not a finding.
  - *Established and closed on 2026-12-19 (phase 31, slice p31-2).* At commit 2cf1eae no layer refused such a request: an offline probe showed that `eth_sendTransaction` and `wallet_sendCalls` naming the connected smart account with calldata (for example Kernel's `installModule`) were parsed as an ordinary transaction or call batch and queued for the approval sheet, that the same held for an EOA connection calling its own address, and that the in-app browser passed such a request into the same queue; the approval path (`approveSmartRequest` in `WalletConnectContext.tsx`, `prepareAaCalls` in `aa.ts`) has no such check either. Since then, `touchesOwnAccount` in `app/src/wallet/walletconnect.ts`, called in `parseWcRequest`'s `eth_sendTransaction` branch and in `parseSendCalls` for every call (after the guardian check), refuses with `OWN_ACCOUNT_WC_REFUSAL` (code 5000, which the in-app browser answers as 4001) any call with calldata whose target is the connected account, compared without regard to case, and any call to the account's validator and permission modules (`OWN_ACCOUNT_MODULES`: `KERNEL_V3_3.ecdsaValidator`, `KERNEL_WEBAUTHN_VALIDATOR` and the `KERNEL_PERMISSION_MODULES`). A plain transfer of value to the account itself, with no calldata, is still allowed. The indirect path is real: the wallet's own owner rotation (`ownerRotationCalls` in `packages/chains-evm/src/kernel-recovery.ts`) is two calls from the account to the ECDSA validator (`onUninstall`, then `onInstall` with the new owner), not a call to the account, so a dApp batch with the same two calls would have replaced the owner after one confirmation; it is now refused. A call from another contract to the account's management functions is refused by the account itself, by the repository's reading of Kernel's `onlyEntryPointOrSelfOrRoot` (`kernel-spending.ts` and `kernel-webauthn.ts` headers). Not established: what a direct call to the passkey validator or to the permission modules could do (they are refused as a precaution), and whether an executor, a fallback handler or a call to the EntryPoint gives another path. The checks are in `app/scripts/check-wc.mjs`, `check-wc-5792.mjs` and `check-browser.mjs`.
  - *Established and closed on 2026-12-19 (phase 31, slice p31-2b).* Two more ways for a dApp, or whoever hands the user a text to sign, to get control of the smart account, each established with an offline test at commit 5faf80d before it was closed. The second one had three places through which the owner key signed bytes another party chose: `personal_sign`, typed data under the domain name "Kernel", and the proof-of-ownership screen.
    - *A session grant whose target is one of the account's own modules.* The self-call rule of `validateSessionKeyGrant` covers only the account's own address. At 5faf80d a grant allowing `onUninstall(bytes)` and `onInstall(bytes)` on the ECDSA validator, or a call to it with no selector, was accepted by `grantFromErc7715Request` (a dApp's request), by `validateSessionKeyGrant` called as the manual form and the templates call it, and by `encodePermissionInstall`; and under such a grant `assertCallsAllowed` let through the two calls of the wallet's own owner rotation, so the session key could have replaced the account's owner. Since then `validateSessionKeyGrant`, whenever it is given the account (every way of making a grant and every use of a session key gives it), refuses with `SESSION_OWN_MODULE_REFUSAL` any allowed call, with or without a selector, whose target is one of `KERNEL_SESSION_REFUSED_TARGETS` in `packages/chains-evm/src/kernel-permissions.ts`: the ECDSA validator, the passkey validator, the session-permission modules and the guardian modules. The same list without the guardian modules, `KERNEL_OWN_ACCOUNT_MODULES`, is now the app's `OWN_ACCOUNT_MODULES`, with the same entries as before. A grant already stored is re-read without the account (`parseSessionKeyGrant`), so it still parses and can be listed and revoked, but can no longer be used.
    - *A signature from the regular account that its smart accounts accept.* The regular account's key is the owner key of its smart accounts (the Kernel account at the same index, the account itself once upgraded with EIP-7702, the smart account of an imported key). The engine signs an operation with that key over the EIP-191 hash of the 32-byte operation hash (`signUserOpHash` in `kernel-account.ts` and `simple-account.ts`). On a connection made with the regular account, `personal_sign` signs the EIP-191 hash of the message, which for a 32-byte message is the same construction: at 5faf80d the signature returned for a 32-byte message equal to an operation hash was byte for byte the operation's signature, for the Kernel v3.3 account, the EIP-7702 account and a SimpleAccount, and the approval sheet showed the message only as hex. One approval would have let the dApp send any operation of the smart account, for example a transfer of everything or a change of owner, to a bundler itself. In the same way `eth_signTypedData_v4` under the domain name "Kernel" had the regular account sign the raw digest of Kernel's own Enable message (an owner signature that installs a new validator on the account) or of the account's ERC-1271 wrapper. Since then `parseWcRequest` refuses, on a connection made with the regular account and before the approval sheet, a `personal_sign` message of exactly 32 bytes, printable or not (`PERSONAL_SIGN_HASH_WC_REFUSAL`), and typed data whose domain name is "Kernel" (`KERNEL_TYPED_DATA_WC_REFUSAL`); both answer code 5000 (4001 in the in-app browser, which reaches the same parser), and the user sees the sentence as a notice on the Connections screen. What this costs: a dApp that asks a regular account to sign a bare 32-byte hash, or a Kernel message, for example to run its own smart account with this account as owner, is refused. A connection made with the smart account is not affected: there the owner key signs Kernel's wrapper of the request's hash, which cannot equal an operation signature or an Enable signature without a collision of keccak256. That Kernel's ECDSA validator accepts the EIP-191 form of the operation hash, and that Kernel checks the Enable signature over the raw digest, rests on the repository's reading of Kernel's source (the header of `cold-userop.ts`; `signPermissionEnable`), not on a new reading of the contracts or on a live run.
    - *The same signature through the proof-of-ownership screen.* The screen signs a challenge the user types or pastes, with the regular account, as the EIP-191 hash of its UTF-8 bytes (`app/src/wallet/proof.ts`, `makeEoaProof`). At 5faf80d `screenProofChallenge` accepted a printable challenge of exactly 32 bytes, and the proof of any 32 bytes is the owner's signature of an operation whose hash is those bytes. A real operation hash is almost never printable, so someone would first have to search for an operation whose hash is printable text and then talk the user into proving ownership with it; how long that search takes was estimated, not measured. Since then `screenProofChallenge` refuses a challenge whose UTF-8 encoding is exactly 32 bytes (`proof.refuse.hashLength`, a sentence for the user that says what to do instead), whichever account will sign: only the regular-account proof needs it, because the smart-account proof is signed through Kernel's wrapper. The screen's suggested challenge is always longer than 32 bytes. The header of `proof.ts`, which said that an EIP-191 signature cannot double as another kind of signature, carries a dated correction.
    - The checks are in `packages/chains-evm/test/kernel-permissions.test.ts`, `app/scripts/check-wc.mjs`, `check-wc-5792.mjs`, `check-browser.mjs`, `check-sessions.mjs` and `check-proof.mjs`.
  - *Closed on 2026-12-26 (phase 34, slice p34-14, approved by the Chairperson the same day; `docs/AGENT_MANDATE.md`, section 8).* Typed data that two deployed contract families accept as a grant of power over an account is refused on every dApp connection (WalletConnect and the in-app browser, smart account and regular account), before the approval sheet: a `Delegation` of MetaMask's delegation framework (`DELEGATION_TYPED_DATA_WC_REFUSAL`) and the `MultiChainSession` digest by which Rhinestone's Smart Sessions enables a session (`SMART_SESSION_TYPED_DATA_WC_REFUSAL`). Before the slice the wallet signed both for any dApp, as the account on a smart-account connection; such a signature did nothing while neither module was installed, but in simulation (phase 33, item 5) it became a power over the account once the module was installed. The test is the type hash of every struct in the request (`accountGrantInTypedData`), not a name, a domain or an address, so a renamed type cannot pass, a copy of either contract elsewhere and a nested struct are covered, and the token-voting message that is also called `Delegation` is still signed. The checks are in `app/scripts/check-wc.mjs` and `check-browser.mjs`; the source citations are in the comment on `DELEGATION_FRAMEWORK_TYPE`.
  - *EIP-7702 authorisations: unchanged, and the code agrees.* The wallet signs EIP-7702 authorisations only in its own "Upgrade this account" flow. Over WalletConnect it refuses, with `EIP7702_WC_REFUSAL`, any method whose name mentions an authorisation, 7702 or a delegation, a transaction with an authorisation list or of type 4, a `wallet_sendCalls` capability whose name or field names mention one, and a call object carrying an authorisation list (`walletconnect.ts`, the comment headed "ADR D6: no EIP-7702 authorizations for dApps"); the in-app browser refuses the same methods and authorisation lists with the same sentence (`browser-bridge.ts`).
- *Note added on 2026-12-26.* "The EVM adapter" above means the `@shiba-wallet/chains-evm` package together with the app's EVM code; there is no common adapter interface and no capability flags of one (section 4, decision D3). The account kinds offered on a network are chosen in the app from that network's `EvmChainProfile` (section 3.6).

### D7 — All cryptography from audited noble/scure libraries; secrets with per-operation lifetimes; the phrase in biometric-protected platform storage where available (revised, phase 9)

- **Context:** Requirement 1 makes key handling the highest-consequence code in the system; the JavaScript ecosystem's supply-chain and memory characteristics are known risks.
- **Decision:** All primitives come from `@scure/bip32`, `@scure/bip39`, `@noble/curves`, `@noble/hashes` (audited, zero-dependency); hand-rolled primitives are prohibited; near-zero dependency budget in core. Keys are re-derived for each operation (unlock, derive, sign, discard); raw keys never cross the keyring boundary (the chain family packages receive a signing callback); the 64-byte seed is zeroed in a `finally` block after every use. The persistent form of the phrase is `expo-secure-store`: the biometric-protected class (`requireAuthentication`; Android Keystore key usable only through the biometric prompt, iOS Keychain item with `biometryCurrentSet`) whenever the phone has a strong enrolled biometric and the platform accepts it, otherwise the standard class (`WhenUnlockedThisDeviceOnly`, no prompt), with the state shown to the user (section 2.4).
- **Consequences:** Small, auditable secret-handling surface; MPC/hardware signers can replace the signing backend without architectural change. Accepted costs, stated honestly: the phrase is a JavaScript string and derived private keys live in signing closures, so neither can be zeroed (threat-model N-03); package versions use caret ranges with committed lockfiles rather than exact pins (N-11); a protected phrase is permanently lost to this phone when its biometrics change, so the user must keep the written backup; phones without strong biometrics keep the phrase in the standard class, readable by code inside the app while unlocked. A native keyring remains the escape hatch for the memory limits.

### D8 — Multiple accounts: one index per account, mapped per chain family (new, phase 6)

- **Context:** Tier 1 feature 4 adds multiple accounts ("Account 1", "Account 2", …) under the single seed of D1. Each account needs one address per launch chain, derived from the seed and a small integer account index N (N = 0, 1, 2, …; "Account 1" is N = 0). The mapping is recovery-critical: once users hold funds on account N, changing it would make those funds invisible (though not lost) in the wallet. Two constraints drive it: (1) a user who imports the same phrase into another popular wallet should find the same addresses there, and vice versa; (2) the wallet's existing single-account addresses must not change.
- **Decision:** The mapping lives in exactly one function, `derivationArgsFor(chainId, N)` in `app/src/wallet/accounts.ts`, which every derivation in the app — display addresses and signing keys alike — goes through:

  | Chain | Account N path | `deriveAccount(seed, account, addressIndex)` | Convention |
  |---|---|---|---|
  | EVM (every eip155 chain) | `m/44'/60'/0'/0/N` | `(0, N)` — increments the address index | MetaMask: `eth-hd-keyring` derives `m/44'/60'/0'/0` then `deriveChild(i)` for account i (MetaMask/eth-hd-keyring `index.js`, checked 2026-09-28). Phantom's default ("bip44Change") EVM path is the same `m/44'/60'/0'/0/{index}` (help.phantom.com "What derivation paths does Phantom support?", checked 2026-09-28) |
  | Solana | `m/44'/501'/N'/0'` | `(N, ·)` — increments the hardened account level | Phantom's default Solana path `m/44'/501'/{index}'/0'` (same Phantom page) |
  | Bitcoin | `m/84'/0'/N'/0/0` | `(N, 0)` — increments the hardened account level | BIP-44 account semantics ("This level splits the key space into independent user identities"), BIP-84 path structure |
  | Dogecoin | `m/44'/3'/N'/0/0` | `(N, 0)` — increments the hardened account level | BIP-44 account semantics |

  The EVM row deliberately does not use `account = N`: that would yield the account-level layout `m/44'/60'/N'/0/0`, which a MetaMask import of the same phrase would never discover. N = 0 reproduces exactly the `(0, 0)` arguments the single-account wallet used, on all four chains, so existing users see byte-identical addresses and paths. Unknown chain families throw rather than inherit a default; adding a chain requires an explicit mapping decision here.

  ERC-4337 smart accounts (D4, section 3.1) follow the same index: account N's smart account is `factory.getAddress(owner = account N's EOA at m/44'/60'/0'/0/N, salt = N)`. Account 0 keeps salt 0 — the SimpleAccount spec's default that the app always used — so its counterfactual address is unchanged. Salt = N is not needed for uniqueness (the owner already differs per account); it is kept because D4 specifies the index-based salt and because recovery then needs no per-account salt bookkeeping.

  Account metadata (names, hidden flags, the active index and a never-decreasing next-index counter) is public configuration in AsyncStorage, not key material. Hiding an account never frees its index, so adding an account can never silently re-use a key that was previously in use under another name. WalletConnect sessions are bound to the EVM address they were approved with; while another account is active their requests are declined with a message naming the bound account, and signing (`WalletContext.signWith`) refuses unless the active account's key controls exactly the address an operation was prepared for.
- **Consequences:**
  - *Import round-trips.* EVM accounts round-trip with MetaMask and with Phantom's default EVM path; Solana accounts round-trip with Phantom's default Solana path. Bitcoin does **not** round-trip with Phantom beyond account 1: Phantom's default Bitcoin SegWit path puts its index at the address level (`m/84'/0'/0'/0/{index}`), whereas this wallet uses the BIP-44 account level (`m/84'/0'/N'/0/0`). Account 1 (N = 0) is identical in both. Wallets that follow BIP-44 account semantics for Bitcoin will match; those that increment the address index will not. This is recorded as a known divergence, not an accident. The Chairperson confirmed the BIP-44 account level on 2026-09-28, choosing the established standard over Phantom's newer convention, so the Bitcoin and Dogecoin mapping is final.
  - *Shared EVM subtree (documented trade-off).* All EVM accounts are non-hardened siblings under `m/44'/60'/0'/0`, so they are not isolated from each other in the section 2.3 sense: anyone holding the extended public key of `m/44'/60'/0'` (or `…/0'/0`) plus any one EVM account's private key could reconstruct every EVM account's private key. This is acceptable because the wallet never exports extended public keys (section 2.3 allows exports only at or below a hardened account level, and the app has no xpub export at all), and it is the price of MetaMask compatibility. It must be revisited before any EVM xpub export (watch-only, indexer onboarding) is ever added. Solana, Bitcoin and Dogecoin accounts are separated at a hardened level and keep the full compartmentalization of section 2.3.
  - *Recovery.* A restored phrase starts with Account 1 only; the user re-adds accounts in order and gets the same addresses back, because indices are handed out sequentially. There is no automatic account discovery yet. BIP-44 says software "should prevent a creation of an account if a previous account does not have a transaction history"; the wallet does not enforce that rule (it would require network lookups at creation time), so gap-based discovery by other wallets may not find an account created after an unused one. Automatic discovery on import is future work.
  - *Launch cost.* The public addresses of every account are derived at launch (one seed stretch, four derivations per account); the account count is capped at 50 for that reason.

### D9 — Imported private keys: explicit, labelled exceptions outside the recovery phrase (new, phase 13)

- **Context:** Tier 1 feature 12 asks for importing a single private key, for example an account exported from another wallet. Such a key is not derived from the wallet's BIP-39 seed, so it conflicts with D1 (one phrase recovers everything) and with requirement 2 (recovery and backup). The Chairperson approved the feature on 2026-10-04 on the condition that an imported account is labelled everywhere as NOT covered by the recovery phrase.
- **Decision:** The recovery phrase stays the single root of every DERIVED account (D1, D8 unchanged). An imported key is an explicit, labelled exception:
  - *Scope.* Ethereum (secp256k1) private keys only: 64 hexadecimal characters with or without `0x`, validated by the engine (`@shiba-wallet/core` `isValidEvmPrivateKey`, which delegates to `@noble/curves` `secp256k1.utils.isValidSecretKey`: 1 ≤ key < n), with the address derived by the engine (`publicKeyToEvmAddress`) and shown in full before saving. An imported account has an Ethereum address only; the Bitcoin, Dogecoin and Solana rows say "not available for an imported key". A key whose address equals a listed phrase account or an earlier import is refused with a sentence saying it is already in the wallet.
  - *Identity.* Every account keeps one numeric id. Phrase accounts use their derivation index N (0 ≤ N < 2^31); an imported account uses 2^31 + k, where k is its slot in the imported-key vault (`app/src/wallet/account-ids.ts`). `derivationArgsFor` refuses every id at or above 2^31, so any code path that tries to derive an imported account's key from the phrase fails closed instead of silently using a phrase key with the same number.
  - *Storage.* The key lives only in `expo-secure-store` through `app/src/wallet/storage.ts`, in its own entries (`shiba-wallet.imported-key.v1.K` standard, `shiba-wallet.imported-key.v2.K` protected under the `shiba-wallet.protected` service), with the phrase's access class and the phrase's protection at the moment it is saved; a protected save writes, reads back and compares. When the user later protects the phrase, the remaining standard keys are moved with the phrase's discipline (write, read back and compare, record, then delete the standard copy), and Settings states exactly how many remain in standard storage if any move stops. The public record `shiba-wallet.imported-keys.v1` holds only slots, addresses and locations, so the app still launches without a prompt. Wipe deletes imported keys first; removing an imported account deletes its key only after two confirmations that state the consequence. Nothing is ever written to AsyncStorage except the account's name.
  - *Signing.* `WalletContext.signWith` selects the imported key when the active account is imported (EVM chains only) and keeps the expected-address refusal; every feature signs through it unchanged. The approval gate opens the active account's secret, so a protected imported key costs one prompt per operation, as the phrase does.
  - *Smart accounts.* An imported key may own a Kernel v3.3 or SimpleAccount smart account with CREATE2 salt 0 and the imported key's address as owner. The address is unique because the owner is, and anyone holding the key can recompute it from the key, the factory and index 0 without any stored bookkeeping; it is **not** recoverable from the recovery phrase. Guardians, guardian recovery onto an imported key, owner changes from or to an imported key, and recovery records for imported owners are refused in this version, because the recovery record format cannot state that its owner lies outside the phrase. EIP-7702 upgrades, session keys, passkeys, WalletConnect, proofs of ownership and spending limits work, since they are keyed by the owner's address and sign through `signWith`.
  - *Honesty.* An imported account's name always ends in "(imported key)", and one warning sentence (`IMPORTED_KEY_NOT_BACKED_UP`) appears on the import screen, Home, Receive, every confirm's "From account" or owner row, the WalletConnect sheet, Settings → Accounts and backup → Accounts, and the backup and reveal views.
- **Consequences:** D1 holds for every derived account and every smart account they own; imported accounts are outside it by design and say so. A lost phone, a wipe, or a biometric change (for a protected key) loses an imported account unless the user kept the key, so "Show private key" exists behind the phrase reveal's gate and screenshot block. Accepted limits: a key equal to a phrase account the user has not added yet is not recognised as a duplicate; the key is a JavaScript string while it is read (threat-model N-03); the import screen's clipboard warning cannot reach a keyboard's own clipboard history. Threat-model T-67 and the readiness row `imported-key` (advisory, like the other plain-account features) track the residual risk.

---

*End of document. Corrections and challenges to any section are welcome — file them as issues referencing the ADR numbers above, and record accepted changes as new ADRs in this section.*

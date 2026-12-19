# Session Keys and the ERC-7579 Account Evaluation (Phase 5, Item 5)

This document is the Tier-2 moat groundwork promised in AA_STACK.md: an
evaluation of ERC-7579 modular accounts as the vehicle for session keys
and spending policies (Feature Universe items 18–19), and the interface
this wallet would expose them through. Research and design only; no
vendor is locked in, and every factual claim below carries its source.
Facts were gathered 2026-09-27 and change quickly; re-verify at
implementation time.

## Status on 2026-12-19: what was built differs

This evaluation was written on 2026-09-27, before any session-key code
existed. Its recommendation was followed (Kernel v3, pinned at v3.3), but
the design sketched below was not built as sketched. The rest of this
document is left as it was written, with its corrections of 2026-10-01;
each passage that no longer holds carries a short dated note. What the
code does instead:

- **The grant.** `packages/chains-evm/src/kernel-permissions.ts`
  defines `SessionKeyGrant`: the session key's address (not a key
  object), a list of allowed calls (a target, a function selector or none
  for a plain transfer, a cap on the value of a single call, and optional
  rules on the call's arguments), an optional start time, a mandatory
  expiry, an optional fee budget and an optional rate limit (a total
  number of operations, each no earlier than its slot).
  `kernelPermissionFromGrant` maps it onto ZeroDev's deployed modules,
  pinned by address in `KERNEL_PERMISSION_MODULES`: the ECDSASigner, with
  a flag that stops the key from producing an ERC-1271 signature for the
  account; CallPolicy v0.0.4; TimestampPolicy; GasPolicy when the grant
  has a fee budget; RateLimitPolicy when it has a rate limit. SudoPolicy
  is pinned but never used, and no signature policy is pinned. The app
  installs a grant only with an owner-signed operation
  (`app/src/wallet/sessions.ts`, header, "INSTALL MODE"); the engine can
  also build Kernel's enable-mode payload, which the app does not use.
  Revocation uninstalls the permission by its permission id
  (`permissionRevokeCall`), not by the session key.
- **No amount per period.** The deployed policies cannot enforce one.
  CallPolicy caps each call on its own and never adds amounts up, one
  operation may be a batch of several calls each checked against the same
  cap, and RateLimitPolicy counts operations, not transfers
  (`packages/chains-evm/src/kernel-spending.ts`, header;
  `packages/chains-evm/src/kernel-subscription.ts`, header, "RESIDUAL
  RISK"). For the same reason the engine refuses ERC-7715's
  `native-token-allowance` (`grantFromErc7715Request`). The consequences
  are set out in `docs/PERSONAL_AGENT_THREATS.md`, sections 7.4 to 7.6,
  12 and 13.
- **Spending limits (Feature Universe item 19) are enforced by the app
  only.** The only spending-limit hook ZeroDev ships is incompatible with
  Kernel v3.1 to v3.3 and is refused (`prepareRootSpendingLimitInstall`);
  the limit the app offers is a client-side policy
  (`evaluateSpendingPolicy` in `kernel-spending.ts`, used by
  `app/src/wallet/spending-policy.ts`) that binds only this app.
- **Templates built on the grant.** Subscriptions
  (`subscriptionToGrant` in `kernel-subscription.ts`;
  `app/src/wallet/subscriptions.ts`), recurring payments on the same
  template (`app/src/wallet/recurring.ts`) and recurring swaps
  (`dcaGrantFor` in `packages/chains-evm/src/kernel-dca.ts`;
  `app/src/wallet/dca.ts`). Each carries a mandatory fee budget; grants
  made with the manual form and grants requested through ERC-7715 need
  not.
- **Who holds the key.** Not always the device. Keys of manual grants,
  recurring payments and recurring swaps are made on the phone and kept in
  its secure storage; those of recurring payments and recurring swaps are
  never shown or handed over. A subscription's key is made on the phone,
  handed once to the merchant and then deleted from the phone
  (`buildSubscriptionKeyExport` in `subscriptions.ts`). For a grant a dApp
  requests through ERC-7715 over WalletConnect, the dApp makes and holds
  its own key and the wallet receives only its address
  (`parseExecutionPermissionsRequest` in `app/src/wallet/walletconnect.ts`;
  the install in `app/src/wallet/WalletConnectContext.tsx`). On
  2026-12-19 the Chairperson decided that requirement 1 concerns the
  user's own keys (the recovery phrase, every key derived from it and
  every imported private key), so that a session key may be held by
  another party; `docs/ARCHITECTURE.md` invariant 1 was amended to say so
  (`AGENTS.md`, "Key decisions"; `docs/phases/phase-31.md`).
- **Where the current description lives.** `docs/ARCHITECTURE.md`
  sections 3.4 and 5.3 and decision D6 (all corrected on 2026-12-19), and
  `docs/THREAT_MODEL.md` rows T-16, T-35, T-52, T-69 and T-98.

## Why ERC-7579 is the vehicle

Session keys and spending policies must be enforced BY THE ACCOUNT
ON-CHAIN, or they are marketing rather than security (Feature Universe
item 19: "a policy enforced by the account contract cannot be bypassed
even by malware that steals the daily-use key"). SimpleAccount — our
live-proven testnet baseline — validates a single owner signature and
nothing else, so it cannot express "this key may only call this
contract, under this cap, until Friday." ERC-7579 defines the minimal
standard interface for accounts whose validation and execution behavior
is extended by installable modules (validators, executors, hooks),
and is the module portability layer: modules written against it run on
any compliant account (sources: eco.com's ERC-7579 explainer;
docs.safe.global ERC-7579 overview). Correction (2026-10-01): an
earlier version of this document said ERC-7579 had reached final status
in 2024. That was wrong: eips.ethereum.org/EIPS/eip-7579 lists the ERC
as Draft (created 2023-12-14), as does the ethereum/ERCs repository. It
is widely deployed (Kernel v3, Nexus, Safe7579) but not yet finalized,
so interface changes remain possible and the account adapter must stay
pinned to a specific implementation release rather than "the standard".

## Candidate accounts (facts per Pimlico's account comparison,
docs.pimlico.io/guides/how-to/accounts/comparison, fetched 2026-09-27)

| Account | ERC-7579 | Adoption (accounts created, trailing 6 months) | Audits |
|---|---|---|---|
| Kernel v3 (ZeroDev) | yes | ~133k v3 (plus ~771k v2) | ChainLight, Kalos |
| Nexus (Biconomy) | yes | 78 Nexus accounts, plus ~224k deprecated Biconomy v2 (Pimlico's comparison page, read 2026-10-01, no as-of date stated) | Cyfrin, Spearbit |
| Safe + Safe7579 adapter (Rhinestone) | yes | ~34k Safe | Safe: "secures over $100B+ in assets"; adapter exposes Rhinestone's audited module set |
| LightAccount (Alchemy) | no | ~7.3M | QuantStamp |
| SimpleAccount (reference) | no | ~1.5M | OpenZeppelin (audits describe the samples as examples "used as a baseline"; the phrase "not a production-ready smart account" is Pimlico's assessment, not OpenZeppelin's — corrected 2026-10-01, see docs/AA_FRAMEWORKS.md section 18) |

Session-key mechanics, verified against ZeroDev's permissions
documentation (docs.zerodev.app/sdk/permissions/intro): Kernel's model
is composable — "Permission = 1 signer + N policies + 1 action" — with
signers covering ECDSA, "WebAuthn (passkeys)" and multisig, and six
built-in policies (sudo, call, gas, signature, rate limit, timestamp).
That maps one-to-one onto our target features: session keys (a
delegated signer + call policy + timestamp policy), spending limits
(gas/call policies with parameter constraints), and passkey signers.
*Note of 2026-12-19: the mapping held for session keys, not for spending
limits. The call policy's value cap and parameter rules apply to each call
on its own and never add amounts up, so no combination of the pinned
policies enforces an amount per period; the spending limits the app offers
are enforced by the app only (see "Status on 2026-12-19" above).*
Rhinestone's module registry serves the same needs for Safe7579 and
Nexus (session key validators, spending limit executors, social
recovery — ethereum.org's Safe7579 listing and eco.com's Rhinestone
overview; the registry listed session-key validators and spending-limit
executors as of Q1 2026).

## Recommendation

1. **Primary implementation candidate: Kernel v3.** Best combination of
   ERC-7579 compliance, real adoption at v3, two named audits, and the
   most mature session-key ("permissions") developer surface. Its
   policy vocabulary covers items 18 and 19 without custom Solidity.
   *Note of 2026-12-19: it covers item 18 within the limits described
   above, but not item 19 on-chain, which would need a contract that adds
   amounts up (see "Status on 2026-12-19"). The named audits do not cover
   the permission policies or the ECDSASigner, which the code treats as
   unaudited (`kernel-permissions.ts`, header, "AUDIT STATUS").*
2. **Second source: Nexus.** Same standard, different vendor and
   auditors (Cyfrin, Spearbit) — a credible fallback that keeps us
   honest on portability, since 7579 modules are the compatibility
   layer, not the account brand.
3. **Treasury-grade option later: Safe + Safe7579.** Safe's asset base
   is the trust argument for high-value accounts (multi-sig product,
   Feature Universe item 24); heavier, and the adapter adds a layer, so
   not the default consumer account.
4. **SimpleAccount remains the testnet baseline** and proof rig. It is
   a reference example rather than a product: Pimlico's comparison calls
   it "not a production-ready smart account", while OpenZeppelin's audits
   frame the samples as a baseline, and the v0.7 and v0.9 releases
   implement no ERC-1271 (docs/AA_FRAMEWORKS.md, 2026-10-01).

Selection gates before any code lands (same discipline as
AA_STACK.md): pin exact contract versions and audit reports, verify
factory + implementation on-chain via the existing procedure, and
byte-test our UserOperation signing against the account's validation
path on a testnet.

## What changes in our stack (and what deliberately does not)

- The engine seam holds: a Kernel account is a new `SmartAccountSpec`
  (its own factory args, `encodeCalls` for 7579 execution encoding, and
  its signature envelope) — SmartAccountClient, bundler/paymaster
  clients, gas padding, and the app's AA plumbing are unchanged.
  This is exactly the flexibility ADR D6 bought.
- Recovery invariant D1 holds: the seed-derived key stays the root
  validator; session keys are additive, revocable delegations. Backup
  copy in the app needs one honest addition: session grants do not
  survive on a restored device unless re-created (they are on-chain
  state, so funds safety is unaffected).
  *Note of 2026-12-19: the last clause does not hold. A grant stays active
  on-chain after a wipe or a restore, until it expires or is revoked,
  while the restored wallet no longer lists it and no longer holds its key
  (`SESSIONS_WIPE_WARNING` in `app/src/wallet/sessions.ts`; threat model
  T-52); a key held by a merchant or a dApp can still be used in that
  time.*
- New engine surface to design when implementation starts:

```ts
/** A delegated, on-chain-enforced permission for one session key. */
interface SessionGrant {
  /** The delegated signer (a fresh device-held key, never the seed). */
  sessionKey: DerivedAccount;
  /** Contract + selector allowlist, per Kernel call-policy semantics. */
  calls: Array<{ target: string; selectors?: string[] }>;
  /** Hard caps enforced by policy modules. */
  limits?: { valueWeiPerPeriod?: bigint; periodSeconds?: number };
  validUntil: number;
}

interface SessionCapableSpec extends SmartAccountSpec {
  encodeInstallSession(grant: SessionGrant): Call[];
  encodeRevokeSession(sessionKey: string): Call[];
  signWithSession(grant: SessionGrant, userOpHash: Uint8Array): Uint8Array;
}
```

*Note of 2026-12-19 on this sketch: three parts were not adopted.* The
code's grant names the session key by its address, and the key is not
always "a fresh device-held key": for subscriptions it is handed to the
merchant, and for ERC-7715 grants the dApp makes and holds it (it is still
never the seed). The `limits` field with an amount per period was not
built, because the deployed policies cannot enforce one; the code has a
cap on the value of each call, argument rules, a count of operations and
a fee budget instead. Revocation is by permission id, not by session key.
See "Status on 2026-12-19" above for the code's names.

## Out of scope here

Live integration, SDK dependency choices, and paymaster interplay for
sponsored session transactions — all follow once phase-5 wave 2 lands
and this evaluation's gates are run against current deployments.

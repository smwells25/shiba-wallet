# Personal Agent Protocol and the wallet: threat analysis of shapes A, B and C

**Status:** Written on 2026-12-19 as step 2 of
the phase 30 plan (`docs/PERSONAL_AGENT_PROTOCOL.md`, section 9: "a threat
analysis of shapes A, B and C against the two requirements they press on
(non-custodial; no lock-in) and docs/THREAT_MODEL.md: what an agent that has
been misled by a web page can make the wallet show, what it can do with a
session key at worst, and what the batching limit of the deployed policies
allows"). Nothing was built, no code was run, no transaction was sent and
nobody outside the project was contacted. The repository was read at commit
`b74ba5e`. This is an analysis, not a decision: whether any shape should
be built is the subject of step 4 of the plan.

**How it was made:** drafted by a subagent from the documents and code
listed in section 2, then reviewed by the CTO, who checked the statements
the conclusions rest on against the code and the records directly: the
batch behaviour and the fee-budget accounting (the header of
`kernel-subscription.ts`), the incompatible spending-limit hook
(`kernel-spending.ts`), the signer flag, the key hand-over
(`buildSubscriptionKeyExport`), the absence of any ERC-3009 code, the
default fee budget, the quoted wording of the architecture and of row
T-35, the phase 12 live record, and the two traces noted in sections 7.4
and 11. Everything else stands as the draft read it; section 11 lists what
is not verified.

**Later results:** section 12, added the same day, records what the
prototype's simulations settled. It confirms the main conclusions and
corrects one figure (section 7.6's illustration of the fee budget was too
low).

**Audience:** the project's leadership and engineers. No conversation is
assumed; every term is defined where it is first used, and Appendix A
collects the definitions.

**Related documents:** `docs/PERSONAL_AGENT_PROTOCOL.md` (the record of what
was read about the protocol and the adjacent standards; cited below as
"PAP" with its section number), `docs/THREAT_MODEL.md` (cited by row id,
T-nn for threats and F-nn or N-nn for findings), `docs/ARCHITECTURE.md`
section 7 (the decision records D1 to D9), `docs/SESSION_KEYS.md`,
`docs/FEATURE_UNIVERSE.md` (feature rows cited by number) and `AGENTS.md`
(the project objective).

## How to read this document

The three shapes are the ones defined in PAP section 7:

- **Shape A, the wallet as the user's signer for approvals.** A company
  returns an "operation" (an action it will perform only once it is
  approved, with exact terms); the personal agent hands the terms to the
  wallet; the user signs them on the phone; the agent passes the signature
  to the company. This is the protocol's roadmap item "signed user
  approval", for which no format exists (PAP sections 3 and 7).
- **Shape B, the wallet as the means of payment for an approved
  operation.** The operation carries payment terms; the wallet pays from
  the user's smart account; the company, or anyone, reads the payment on
  the chain.
- **Shape C, a mandate held by the agent as a session key.** The user
  approves once in the wallet; the agent then holds a session key (a
  separate signing key that the user's smart account accepts only within
  limits written into the account) and acts within those limits without
  asking again.

Shapes D and E are out of scope.

Each threat has an id of the form PA-A1, PA-B1 or PA-C1. These ids are new
because nothing is built yet; where an existing threat-model row covers part
of a threat, that row is named. Each threat gives a likelihood and
impact on the threat model's three-step scale (THREAT_MODEL, "How to read
this document": Low, Medium, High), which are judgements and rest on no
measurement, then what
exists today that reduces it (file and function), what is missing, and who
could build the missing part: the wallet alone, or only with a format or a
behaviour from the protocol, a company or an agent.

A distinction is kept throughout between two kinds of limit:

- **A limit a contract enforces.** The user's smart account (Kernel v3.3)
  or one of the policy contracts installed in it refuses an operation that
  breaks the limit, whoever signs it and whatever software prepared it.
  Such a limit binds a dishonest or compromised key holder.
- **A limit software promises.** The wallet app, the agent's software or the
  company's server refuses to do something. Such a limit binds only that
  software, only while it is honest and uncompromised; anyone holding the
  same key with other software is not bound by it.

Statements about how the deployed Kernel policy contracts behave come from
this repository's code comments, which record a reading of the contracts'
verified source (on Sourcify) on 2026-10-01 and 2026-10-03, and from the
recorded simulations and live runs; the Solidity source itself is not in
this repository. Each such statement says which. Statements about the
protocol and the adjacent standards rest on PAP alone, because those sources
were not re-read for this step. Section 11 lists everything that is not
verified.

## 1. Summary

1. **The deployed session-key policies do not limit how much a key holder
   takes per period; they limit each transfer, the number of operations and
   the window.** One operation may carry a batch of transfers, each checked
   against the per-transfer cap on its own and never added up. This is
   confirmed by the engine's own reading of the policy source
   (`packages/chains-evm/src/kernel-subscription.ts`, module header;
   `packages/chains-evm/src/kernel-spending.ts`, module header) and by a
   simulation against the real Sepolia contracts in which two 5 USDC
   transfers went through in one operation under a 5 USDC cap
   (`scripts/testnet/subscription-keeper.mjs`, dry run, recorded in
   `docs/HISTORY.md`). For a grant of 5 USDC per transfer, one operation a
   week, four weeks, the honest maximum is 20 USDC; the on-chain bound is
   the account's whole USDC balance, reachable in the first operation, at
   the moment the grant is installed. Through a public bundler the default
   fee budget is a further, soft bound; an agent that submits its own
   operations is not bound by it (section 7.4).
2. **No policy that would close the batching gap exists in the repository
   or, as far as the repository records, on any network the wallet uses.**
   What would close it is a check attached to the session's own validation
   that either refuses batch execution or adds up what leaves the account.
   ZeroDev's only spending-limit hook is incompatible with Kernel v3.3 and
   was proven to break every operation on Sepolia
   (`kernel-spending.ts`, `scripts/testnet/spending-limit-smoke.mjs`);
   Rhinestone's cumulative spending policies exist only inside its own
   session validator and are named in a code comment, not built. Closing
   the gap therefore means a new contract and its audit, which is the kind
   of commitment requirement 4 warns about.
   *Note of 2026-12-25 (phase 33, items 4 and 5):* this is out of
   date. Two families of contracts that are deployed on Ethereum Sepolia
   add amounts up on a Kernel v3.3 account in read-only simulation, with
   no new contract: MetaMask's DelegationManager installed as an
   executor, and Rhinestone's Smart Sessions installed as a validator.
   What is still missing is an audit of the code as deployed, and for
   one MetaMask contract a published source that matches it. See
   `docs/AGENT_MANDATE.md`.
3. **Shape C is the only shape in which a party other than the user's
   device holds key material that can move the user's funds.** The session
   key is never the recovery phrase or the owner key, and its reach is
   bounded by contracts, but the subscription feature that shape C would
   reuse already exports a wallet-generated session private key to a third
   party (`app/src/wallet/subscriptions.ts`, `buildSubscriptionKeyExport`).
   That contradicts the literal wording of the architecture's non-custodial
   invariant ("no component outside the device ever receives ... a private
   key"). Whether a bounded delegated key held by an agent is compatible
   with requirement 1 is a decision for the Chairperson; this document does
   not decide it. A variant in which the agent generates its own key and
   the wallet only installs a grant for that key's address (the ERC-7715
   pattern the wallet already implements) keeps every private key that the
   wallet generated on the phone.
4. **A misled agent can put any text it likes on the wallet's approval
   screen, and the wallet can check almost none of it.** Through the only
   channel that can carry a signing request today, WalletConnect, the
   wallet checks the chain id, the signing address and the structure of
   typed data, and it decodes token permits; it cannot check which company
   a request is for, whether the company is genuine, or whether the terms
   are an operation at all. A request posed as an "approval" can be an
   authorisation that a token contract honours: the wallet summarises
   EIP-2612 permits and Permit2 messages specifically, but not ERC-3009
   `TransferWithAuthorization`, the default signature of x402 payments
   (`app/src/wallet/typed-data-summary.ts`, `summarizeTypedData`).
5. **A smart-account signature proves that the account approved, not that
   the user did.** A company that checks a shape A approval with ERC-1271
   (asking the account contract whether a signature is valid) would accept
   a signature that guardians with enough weight, an heir in the
   inheritance demonstration, or a multisig's weaker message quorum could
   also produce (F-20, T-68, F-62). And the session key of shape C cannot
   sign anything for the account at all (the wallet installs it with
   ERC-1271 switched off), so shapes B and C do not combine with x402's
   payment methods as PAP describes them (section 7.3).
6. **Every shape would require the wallet to adopt or invent a format that
   no standard defines.** Shape A needs a signature format and a canonical
   form of the terms; shape B needs a way to bind a payment to an
   operation; shape C needs a way to present a grant, and today's grant
   hand-over is a wallet-defined, Kernel-specific file. None of these is
   irreversible while it stays a prototype on test networks.

## 2. Scope, method and sources

**What was read, all read-only.** PAP in full; THREAT_MODEL sections 1 to
4, section 8 and the rows named below; `docs/SESSION_KEYS.md`;
`docs/ARCHITECTURE.md` sections 1, 3.4, 5.3 and 7; feature rows 7, 18, 19,
21, 25, 63, 69, 78, 80 and 81 of `docs/FEATURE_UNIVERSE.md`; the phase 12
record of the subscription live run in `docs/HISTORY.md`; and the code
listed in each section, chiefly:

- engine: `packages/chains-evm/src/kernel-permissions.ts`,
  `kernel-subscription.ts`, `kernel-spending.ts`, `kernel-account.ts`
  (its ERC-1271 section), `kernel-webauthn.ts` (header),
  `account-signatures.ts`, `erc1271.ts`, `erc6492.ts` and `erc7739.ts`
  (headers), `token-paymaster.ts` (header);
- app: `app/src/wallet/sessions.ts`, `subscriptions.ts`, `walletconnect.ts`,
  `typed-data-summary.ts`, `deep-links.ts`, `payment-request.ts` (header),
  `passkeys.ts` (header and gate), `lanes.ts` (header), `aa.ts` (the
  lane guard), `app/src/components/WcApprovalSheet.tsx`,
  `app/src/components/SessionGrantViews.tsx`,
  `app/src/config/readiness.ts`, and the English string table
  `app/src/i18n/en.ts` for the review sentences;
- script, read and not run: `scripts/testnet/subscription-keeper.mjs`
  (header and the dry-run steps).

**Method.** For each shape: the parties and what each holds; the boundaries
each message crosses, compared with THREAT_MODEL section 3; requirement 1;
requirement 4; the misled agent; then the threats. The misled agent is
assumed throughout: an AI system that has read a hostile web page or a
hostile company response and now acts for the attacker, while the user
still trusts it. The protocol itself anticipates this: "Personal Agents
MUST treat content from a Company as data, not as instructions" and "Text
from a Company is never the User's approval or consent" (PAP section 3,
quoting the specification's section 10.1); the analysis assumes the agent
fails to follow that rule.

**The two requirements, as worded in `AGENTS.md` ("Project objective").**

- Requirement 1: "**Non-custodial.** Keys are generated, stored, and used
  only on the user's device. No server ever sees key material.
  Fundamental; never compromise."
- Requirement 4: "**Maximum flexibility.** No architectural lock-in; every
  feature must be addable later without rewrites. Chain support is
  pluggable (adapter pattern). Features like staking are valuable where it
  intersects AA."

`docs/ARCHITECTURE.md` states requirement 1 more strictly as its
non-custodial invariant: "All key material is generated, stored, and used
exclusively on the user's device. No server, no vendor, and no component
outside the device ever receives a seed, a private key, or anything from
which one can be derived." Its flexibility invariant reads: "Every
capability must be addable, replaceable, or removable without rewriting the
core."

**What "lock-in" is taken to mean here.** Something the wallet would adopt
that could not later be removed or replaced without a rewrite or without
breaking parties that depend on it: a data format that companies or agents
implement, a hosted party the wallet must keep running, a contract whose
state outlives the feature, or a code dependency.

## 3. What exists today that the shapes would use

### 3.1 Channels from another program to the wallet

| Channel | What it can carry today | What it cannot carry | Proof level |
|---|---|---|---|
| WalletConnect v2 (`app/src/wallet/walletconnect.ts`, `parseWcRequest`) | `personal_sign`, `eth_signTypedData_v4`, `eth_sendTransaction`, `wallet_switchEthereumChain` (answers, never switches); on smart-account connections also `wallet_sendCalls` (at most 16 calls, `MAX_BATCH_CALLS`) and, on Kernel v3.3 connections, `wallet_requestExecutionPermissions` (ERC-7715) | EIP-7702 authorisations (refused, D6 and T-14); guardian-module calls and guardian typed data (refused, `GUARDIAN_WC_REFUSAL`); `eth_sign` (not offered) | Feature 78: proven live with Uniswap for the regular account; smart-account sessions, ERC-5792 and ERC-7715 offline only |
| Deep links (`app/src/wallet/deep-links.ts`) | Opening one of six screens, or a new Send screen pre-filled from one payment request through `parsePaymentRequest` | Anything to sign; calldata other than an ERC-20 `transfer`; any key the payment-request format does not define (refused); any answer back to the sender | Feature 80: proven in Expo Go's link form only |
| In-app browser (T-71) | Requests from pages on a fixed allow-list of origins, through the same approval sheet | Anything from a program that is not a page the user opened | Nothing seen on a device |

A deep link is one-way: the wallet sends nothing back to the program that
opened it. WalletConnect is two-way: the requester receives the signature,
the transaction hash or, for ERC-5792, a call-batch id.

### 3.2 Signatures a company could check

- **The smart account's own signature (ERC-1271).** The owner key signs
  Kernel's wrapped digest: Kernel v3.3 re-hashes the requested hash as an
  EIP-712 message `Kernel(bytes32 hash)` under a domain naming the account
  address and the chain, and the verifier calls `isValidSignature` on the
  account (`packages/chains-evm/src/kernel-account.ts`,
  `kernelErc1271Digest` and the comment above it;
  `account-signatures.ts`, `signHashForSmartAccount`). For an account not
  yet deployed the signature is wrapped per ERC-6492 so that a verifier can
  simulate the deployment first (`erc6492.ts`); the engine's own verifier
  for that case uses `eth_simulateV1`, which not every endpoint serves
  (same file). Feature 7 records these signatures as "validated live
  (read-only)" in the engine and "smart-account signing in-app not live".
- **ERC-7739** (readable nested typed signatures) is implemented in the
  engine (`erc7739.ts`), but Kernel v3.3 does not implement it ("Kernel
  v3.3 does NOT implement ERC-7739", `kernel-account.ts`; F-11), so the
  wallet's own account cannot verify such a signature.
- **A passkey (P-256, WebAuthn).** A passkey installed on the account as a
  second validator can produce the account's ERC-1271 signature
  (`kernel-webauthn.ts`, `signErc1271WithPasskey`). The app refuses to use
  passkeys until it runs in a development build with a relying-party
  domain "the Chairperson controls" (`app/src/wallet/passkeys.ts`, feature
  gate comment and `PASSKEY_GATE_NOTE_NO_RP_ID`); feature 21 is "Built,
  verified offline".
- **The owner key's raw secp256k1 signature.** The engine refuses to
  present it as the account's signature (`account-signatures.ts`, header),
  and the protocol defines no signature with this curve (PAP section 4:
  zero occurrences of secp256k1 or ES256K).

### 3.3 The session-key grants the repository can install today

A grant is installed into the account by one owner-signed operation
(`app/src/wallet/sessions.ts`, `prepareSessionInstall` and
`installSession`; "INSTALL MODE" in the module header). The policies are
ZeroDev's deployed ECDSASigner, CallPolicy v0.0.4, TimestampPolicy,
GasPolicy and RateLimitPolicy (`kernel-permissions.ts`,
`KERNEL_PERMISSION_MODULES`); none has a published audit (F-14), and the
readiness switchboard allows session keys on test networks only
(`app/src/config/readiness.ts`, row `session-keys`, enforced).

| Grant source (`SessionSource`) | Who generates and holds the key | Calls allowed | Argument rules | Rate limit | Fee budget | Longest window |
|---|---|---|---|---|---|---|
| `manual` (Sessions screen, `buildManualGrant`) | This phone; never exported | Any target and function the user types, with a per-call value cap in ETH | None: the form cannot add any, and the review says "Any arguments are allowed." | None | Optional | 24 hours (`SESSION_EXPIRY_PRESETS`) |
| `erc7715` (WalletConnect, `grantFromErc7715Request`) | The dApp, which generates its own key and sends only its address | Whatever the dApp asks for, the user may drop calls only if the dApp allows adjustment (`narrowGrant`) | Whatever the dApp asks for | Optional, as asked | Optional, as asked | As asked: no upper bound was found in the code read |
| `subscription` (`subscriptions.ts`) | This phone, then handed to the merchant once and deleted from the phone (`buildSubscriptionKeyExport`, `markSubscriptionKeyExported`) | One: the token's `transfer`, or a plain native transfer to the merchant | Recipient equal to the merchant; amount at most the per-payment amount | One operation per period, count = number of payments | Mandatory | 1 to 120 payments of 1 hour to 365 days on main networks; 60 seconds minimum on test networks |
| `recurring` (`recurring.ts`) | This phone; never exported (`RECURRING_KEY_NEVER_EXPORTED`) | As a subscription | As a subscription | As a subscription | Mandatory | As a subscription |
| `dca` (`dca.ts`, engine `kernel-dca.ts`) | This phone; never exported (`DCA_KEY_NEVER_EXPORTED`) | One Uniswap swap function with a fixed pair, amount, recipient and minimum | Pinned | As a subscription | Mandatory | As a subscription |

Every grant the wallet builds sets the session signer's flag so that the key
can sign user operations but never an ERC-1271 signature for the account
(`kernel-permissions.ts`, `KERNEL_PASS_FLAG_SKIP_SIGNATURE` and
`kernelPermissionFromGrant`), refuses a call target of the zero address
(which the call policy treats as "any contract"), and refuses calls to the
account itself other than an empty, zero-value call
(`validateSessionKeyGrant`). Only plain calls are ever permitted; the
policy entry's call type is always 0x00 (`encodeCallPolicyData`).

Two existing sources are therefore the only ways a third party holds a
session key today: the subscription hand-over, in which the wallet
generates the key and exports it, and the ERC-7715 request, in which the
dApp holds its own key. Shape C would use one of the two.

## 4. New trust boundaries, compared with the threat model

THREAT_MODEL section 3.1 draws one boundary, between the phone and "the
network: all untrusted", and lists among the untrusted parties "dApps
(behind the relay) -- self-described name and URL, unverified". Shapes A to
C add the following.

1. **The personal agent as a requester.** To the wallet, an agent that
   connects over WalletConnect is a dApp: its name, URL and icon are what it
   says about itself. What is new is that it is software the user trusts
   and talks to, which may relay a third party's request in the user's
   voice. The wallet's existing defences against a phishing dApp assume the
   user is suspicious of the requester; with an agent the user is not.
2. **The company, behind the agent.** The company never talks to the
   wallet. It issues the terms that the wallet would show (shape A), names
   the payee and amount (shape B), and, in the protocol, may be a lookalike
   that "can use another Company's name and logo and pass every check in
   section 3" (PAP section 3, quoting specification 10.3).
3. **The agent's host as a key holder (shape C only).** A server or device
   outside the phone holding a key that the user's account accepts. The
   threat model's asset 4 ("Session keys") already says: "For ERC-7715
   grants the dApp, not the wallet, holds the session key"; the
   subscription hand-over is a second case it does not name (section 10,
   item 5).
4. **The company as a verifier of the user's account (shapes A and B).** A
   company that checks an ERC-1271 signature or a payment reads the chain
   through its own node. The wallet does not control that read and is not
   told of its result.
5. **No hosted component of the wallet's own.** By the Chairperson's second
   decision of 2026-12-18 (PAP section 10), the evaluation uses none. That
   rules out, for now, anything that needs a domain the wallet controls,
   including a passkey relying-party domain.

## 5. Shape A: the wallet as the user's signer for approvals

### 5.1 Parties, holdings and boundaries

| Party | Holds | Sends | Across which boundary |
|---|---|---|---|
| User's phone (the wallet) | The recovery phrase and the owner key (D1, D7); optionally a passkey in the platform authenticator | A signature over the terms, to the agent | Phone to agent: WalletConnect relay (encrypted, Reown sees timing, T-44) |
| Personal agent | Its own protocol keys and the company's access tokens (PAP section 3) | The terms to the wallet; the approval with the signature to the company | Agent to company: the protocol's HTTPS requests |
| Company | The operation and its terms; whatever key or account it registered for the user | The operation to the agent | Company to agent, as above |
| The chain (only for ERC-1271) | The account's validators and their state | The answer to `isValidSignature` | Company to its own node |

New relative to the threat model: the signature leaves the phone to be
checked by a party the user never connected to (the company), through a
party the user trusts (the agent).

### 5.2 Requirement 1

No key leaves the phone. What leaves is a signature over terms and, once,
whatever the company must register to verify it: an account address (for
ERC-1271), a passkey public key, or an owner address. None of these is key
material. Shape A does not press on requirement 1.

### 5.3 Requirement 4

What the wallet would have to adopt, and how removable it is:

- **A signature format and a canonical form of the terms.** None exists
  (PAP sections 3 and 7: "no signature is defined, the terms have no
  canonical form to sign"). Whatever the wallet signs, companies would
  have to implement. That is a format others depend on, and so it is not
  removable once companies rely on it; it is harmless in a prototype.
- **A key registered with each company.** The protocol's roadmap speaks of
  "a key the User registered with the Company" and defines no registration
  (PAP section 3). A registered key is state held by every company; rotating
  it means re-registering everywhere.
- **The account's ERC-1271 path.** The verifier calls the standard
  `isValidSignature`, so a company is not tied to Kernel's wrapper format:
  the account computes the wrapper itself. But the company is tied to
  reading a chain, and an account that changes owner or validators changes
  what verifies (section 5.5, PA-A3).
- **A passkey route would need a hosted domain.** The passkey's
  relying-party id must be a domain the project controls
  (`passkeys.ts`, feature gate), which is a hosted component outside this
  evaluation, and a credential is bound to that domain for its life.

### 5.4 The misled agent: what it can put on the approval screen

Only WalletConnect can carry a request to sign (section 3.1). A deep link
cannot (`deep-links.ts`: "there is no parameter for calldata, an EIP-7702
authorization, a signature request or anything the wallet would sign"),
and the in-app browser answers only pages on its allow-list. So the misled
agent's surface is a WalletConnect connection, which it establishes like
any dApp: the user scans or pastes its pairing link, and the wallet shows
its self-described name and URL with WalletConnect's Verify verdict
(`describeVerifyContext`). For a verdict other than "mismatch" or "scam" no
risk switch is needed: "an 'UNVERIFIED' result does not block" (T-11).

Per request type, what the wallet does today:

- **`personal_sign`.** Any bytes. The wallet requires the signing address
  to be the connection's account, decodes the bytes as text where it can
  (`decodeMessageForDisplay`) and otherwise shows hex, and applies a
  Sign-In with Ethereum domain gate (`applySiweGate`). Everything else in
  the message comes from the requester.
- **`eth_signTypedData_v4`** (the natural carrier for an approval).
  `parseTypedDataV4` refuses a domain chain id other than the active
  chain's, any domain field outside the five EIP-712 fields, a declared
  domain type that is not canonical, a bare domain with no message, and
  guardian-module typed data (`isGuardianTypedData`). It accepts a domain
  with no chain id at all. The sheet then shows: the title "Sign typed
  data", "From dApp" (the requester's own name), the signing account, a
  summary card, the domain name, the verifying contract, the primary type,
  the full message as JSON, a note on smart-account signing, a choice of
  owner key or passkey on Kernel connections, and the warning "Typed-data
  signatures can authorize on-chain actions later (token permits,
  orders)." (`WcApprovalSheet.tsx`). The summary card decodes EIP-2612
  permits, DAI-style permits and the Permit2 messages when their types
  match the canonical definitions field for field; any other message,
  including any approval format, gets the generic card: message type,
  domain name, verifying contract and up to 60 flattened fields, with the
  sentence "There is no specific summary for this kind of message. Read
  every field" (`summarizeGeneric`).
- **`eth_sendTransaction` and `wallet_sendCalls`.** Not approvals, but
  available to the same connection; covered under shape B (section 6.4).
- **`wallet_requestExecutionPermissions`.** Available to the same
  connection on a Kernel account; covered under shape C (section 7.6).

**What on that screen comes from the agent and cannot be checked by the
wallet:** the requester's name, URL and icon; the domain name; the
verifying contract (any address, which may or may not hold code); the
primary type and every field name; every value, including the company's
name, the amount and currency, the operation id, the revision, the expiry
and any plain-language summary. The wallet can check only that the chain
id, when present, is the active one, that the signing address is the
connection's account, that the structure is unambiguous, and, for the
permit schemas it knows, what the permit would allow. It cannot establish
that the request is a protocol operation, which company issued it, that
the company is the one the user means, or that the terms are the ones the
company returned (if the agent altered them, the company's own check would
fail, which protects the company but not the user's attention).

### 5.5 Threats

**PA-A1. The user signs terms they did not intend, on the agent's word.**
The misled agent asks for approval of an operation from a hostile or
lookalike company, or of a genuine operation the user did not ask for,
and describes it to the user in chat as something else. The screen shows
the actual terms, but every label on it is the requester's, and the user
trusts the agent.
- Covers in part: T-11 (impersonation), T-13 (deceptive typed data).
- Proposed rating: Medium likelihood, Medium impact (the impact is
  whatever the company performs on that approval; the approval itself moves
  no funds).
- Exists today: `parseTypedDataV4`'s structural refusals; the full message
  always on screen; the generic warning; Verify's verdict
  (`describeVerifyContext`, `identityApprovalAllowed`); the biometric gate
  before signing (THREAT_MODEL section 3.3).
- Missing: a recognised approval schema with its own card (company domain,
  operation id, revision, expiry, amount with currency) and refusal of a
  request that claims that schema but does not match it exactly. The
  wallet could build the card alone only once a format exists; the format
  needs the protocol or, for a prototype, a project-defined schema. Binding
  the company's identity to the request needs the protocol: the
  specification says nothing proves that a domain belongs to the company
  it names (PAP section 3).

**PA-A2. A request posed as an approval is an authorisation that a
contract honours.** The hostile page tells the agent to obtain "the user's
approval" for a message that is in fact a token permit, a Permit2 transfer,
a marketplace order or an ERC-3009 `TransferWithAuthorization` (the
signature x402's default method settles, PAP section 6.3). Signed through
the account's ERC-1271 path, such a message can move funds without any
further prompt, wherever the token or contract accepts contract
signatures.
- Covers in part: T-13 and N-07, which call permit-style signatures "the
  most likely route to a mainnet drain".
- Proposed rating: Medium likelihood, High impact.
- Exists today: canonical-match summaries and warnings for EIP-2612,
  DAI-style permits and Permit2, including a "likely phishing" warning for
  a Permit2-shaped message at a non-canonical address
  (`typed-data-summary.ts`, `summarizeTypedData`, `spenderRiskWarnings`).
- Missing: a summary of ERC-3009 `TransferWithAuthorization` and
  `ReceiveWithAuthorization` (generic card today); a rule that a request
  arriving as an approval must not have a token or Permit2 as its
  verifying contract. The wallet can build both alone. Whether the test
  networks' USDC accepts a smart account's signature for ERC-3009 is not
  verified (section 11); if it does not, this path is closed for USDC by
  the token itself. *Added on 2026-12-19, from the prototype's read-only
  probe (docs/phases/phase-30.md, step p30-3b): USDC on Ethereum Sepolia
  does expose the `bytes` form of `transferWithAuthorization`, and it
  takes a different path when the authoriser is an address with code, so
  the path is probably open for a deployed smart account. The second slice
  then showed a valid contract signature accepted in simulation: section
  12, item 6.*

**PA-A3. An ERC-1271 approval proves the account approved, not the
user.** A company that verifies shape A approvals by calling
`isValidSignature` on the account accepts any signature the account's
validators accept. For the wallet's Kernel accounts that includes:
guardians with enough weight, who "can sign messages as the account
immediately" (F-20, T-31); an heir in the inheritance demonstration, from
the day it is added (T-68); for a multisig, a coalition below the
operation threshold, because the deployed weighted validator's message
check is weaker (F-62); and an installed passkey (section 3.2). It also
changes with time: after an owner rotation, signatures by the old owner
stop verifying and the new owner's start to.
- Proposed rating: Low likelihood (it needs guardians, an heir or a
  multisig, and a company that relies on the approval), Medium impact.
- Exists today: the app refuses message signing for multisig accounts and
  never offers them over WalletConnect (F-62); guardian set-up shows an
  exposure warning (`guardianSignatureExposure`, T-31); the app chooses the
  signer (owner key by default) for every message it signs.
- Missing: a way for the company to know which signer produced the
  signature, or a dedicated approval key that only the user's device
  holds. Either needs a format from the protocol or the company; the
  wallet cannot make the account's `isValidSignature` stricter.

**PA-A4. Verification of a smart-account approval depends on parties and
reads outside the protocol.** To check an ERC-1271 signature the company
needs a node for the right chain, a deployed account or an ERC-6492
simulation (`eth_simulateV1`, not served everywhere), and must decide how
to treat a revert or a malformed answer (`erc1271.ts`,
`decodeIsValidSignatureResult`). The protocol has nothing for a signer
"whose signature is checked by a call to a contract (ERC-1271) rather than
with a public key" (PAP section 3). A passkey alternative needs a hosted
relying-party domain.
- Requirement 4. Proposed rating: Medium likelihood (it will happen to
  any company that tries), Low impact (refusals, not losses).
- Exists today: the engine's verifier (`erc1271.ts`,
  `verifyContractSignature`; `erc6492.ts`).
- Missing: a verification profile a company could follow. That needs the
  protocol or the companies; the wallet can only publish what its account
  signs.

**PA-A5. One registered key or account links the user across
companies.** The protocol takes care that the company knows the user by a
User ID that "MUST NOT contain or be derived from personal information"
and is "different at each Company" (PAP section 3, specification 5.1).
An account address, an owner address or a passkey public key registered at
every company is the same at each, and an account address also exposes the
account's whole on-chain history.
- Proposed rating: High likelihood (it follows from the design), Low
  impact under the threat model's scale ("exposure of linkable private
  data" is Medium, so Medium on that reading).
- Exists today: nothing specific; the threat model's section 4.8 covers
  other linkages (T-43 to T-49).
- Missing: a separate signing key per company. The wallet could derive one
  alone, but the derivation would be a new format (requirement 4) and an
  ERC-1271 approval cannot use it, since the account has one address.

**PA-A6. The agent's connection is broader than an approval needs.** A
WalletConnect connection from the agent may ask for transactions, batches
and, on a Kernel account, session keys, as well as signatures; it persists
until disconnected and survives a wipe (F-28, asset 8); requests can arrive
at any time.
- Proposed rating: Medium likelihood, Medium impact (every request still
  needs the user's approval and biometric gate).
- Exists today: the wallet approves only the methods the requester asked
  for in its proposal (comment on `WC_SUPPORTED_METHODS`); every request is
  bound to the connection's account and chain (T-17).
- Missing: a connection kind limited to signing approvals, chosen by the
  user. The wallet can build it alone.

## 6. Shape B: the wallet as the means of payment

### 6.1 Parties, holdings and boundaries

| Party | Holds | Sends | Across which boundary |
|---|---|---|---|
| User's phone | Owner key; the account's funds are on the chain | A signed user operation to a bundler | Phone to bundler (THREAT_MODEL 3.5) |
| Personal agent | The operation and the payment terms it received | A payment request to the wallet; afterwards, evidence of payment to the company | Agent to phone: WalletConnect (two-way) or a deep link (one-way) |
| Company (and possibly an x402 "facilitator") | The payment terms, its payee address | Reads the chain; with x402, verifies and settles (PAP section 6.3) | Company to its node |
| Bundler | Nothing of the user's | Includes the operation | As today (T-24 to T-29) |

New relative to the threat model: the payee and amount come from a company
the user may never have dealt with, through an agent, and the payment's
purpose (which operation and revision it pays for) has no place in any
format the wallet reads.

### 6.2 Requirement 1

No key leaves the phone; the wallet signs and sends the payment itself
through the existing smart-account path. Shape B does not press on
requirement 1. (If x402's default method were used, the wallet would sign
an ERC-3009 authorisation that a facilitator submits later; that is a
signature, not key material, but it is a deferred payment authority, see
PA-B3.)

### 6.3 Requirement 4

- **A binding between payment and operation.** Nothing defines it. The
  wallet's payment-request parser refuses any key EIP-681 does not define
  (`payment-request.ts`, header), so there is no field for an operation id
  today; an ERC-20 `transfer` carries no reference. Issue 70's proposal of
  digests is a proposal (PAP sections 5 and 7). Whatever the wallet adopts
  is a format.
- **x402's methods.** As PAP section 6.3 records them: the default
  (ERC-3009) "expects an externally owned account" as specified; the
  ERC-7710 method needs a delegation manager that "Kernel's permission
  validator is not" (`kernel-permissions.ts`, comment above the ERC-7715
  mapping; F-16); the transaction-proof method has the payer send the
  transfer and sign binding bytes that the facilitator checks by ecrecover
  or ERC-1271. Adopting any of them ties the wallet to that method's
  token support (ERC-3009 is token-specific) and to a facilitator the
  company chooses.
- **A main network and a stablecoin issuer.** Shape B has no purpose on
  test networks beyond a prototype; on a main network it would need the
  smart-account features that the readiness switchboard keeps on test
  networks until conditions C1 to C3 are met (`readiness.ts`, rows
  `kernel-smart-account` and `session-keys`).

### 6.4 The misled agent: what it can make the wallet pay, and to whom

Through WalletConnect, the agent can send `eth_sendTransaction` or, on a
smart-account connection, `wallet_sendCalls` with up to 16 calls. The
wallet ignores the requester's gas, fee and nonce, re-quotes on its own
node, runs an `eth_call` pre-flight, shows a simulated balance-change
preview, flags unlimited approvals and runs its risk warnings (first
transfer to an address, a new contract, a delegated account, a recipient
without code that is sent calldata) (T-12; `risk.ts`). A batch is listed
call by call and simulated call by call, not atomically (T-15).

Through a deep link, the agent can open a new Send screen pre-filled with
one payment request: recipient, amount, token (only a tracked one) and
network (only the active one); the first line of the request box says
"This payment request was opened from a link outside the wallet. Anyone
can make such a link; nothing is sent until you review and approve it."
(`deep-links.ts`, `DEEP_LINK_PAY_LINE`). Nothing returns to the agent; it
must find the payment on the chain itself.

**What would differ between an honest and a dishonest request on the
payment review:** only the recipient address, the amount, the token and,
through the risk warnings, facts about the recipient (whether the user has
sent to it before, whether it has code, whether it matches a contact or
looks like one, T-18). A dishonest request that names a new address
belonging to the attacker looks exactly like an honest request from a
company the user has never paid. Nothing on the review says which company
the address belongs to, which operation the payment is for, whether that
operation was already paid, or whether the amount matches the operation's
terms.

### 6.5 Threats

**PA-B1. The wallet pays the wrong party, or the wrong amount.** A
lookalike company's payee, an inflated amount, or another token.
- Covers in part: T-12, T-18.
- Proposed rating: High likelihood with a misled agent (it is the obvious
  attack), Medium impact (one payment, not the account).
- Exists today: the Send and WalletConnect reviews and risk warnings
  (`risk.ts`, the "first time sending" sentence; T-12); exact-match
  contacts and look-alike warnings (T-18); the spending limit of feature
  19, enforced by the app only.
- Missing: the payee's binding to the company and the payment's binding
  to the operation. The binding needs a format from the protocol or the
  companies; a per-company payee list (pinning the address the user paid
  a company before) the wallet could build alone, but it helps only from
  the second payment.

**PA-B2. The same operation is paid twice, or an operation the company
will not perform is paid.** The protocol makes the company perform an
operation "at most once" (PAP section 3, Operations 7); nothing makes a
payment at most once. A misled agent can ask again, and a broadcast with no
clear answer invites a second send (T-92).
- Proposed rating: Medium likelihood, Medium impact.
- Exists today: the pending-operation records and the lane guard that
  stops a second operation from reusing a waiting one's place
  (`lanes.ts`; `aa.ts`, the "earlier operation still waiting" guard); T-92's
  mitigations.
- Missing: a local record of payments keyed by operation id and revision,
  refusing a second payment for the same pair. The wallet could build it
  alone once the request carries the pair, which needs a format.

**PA-B3. A payment by signature is a deferred authority.** If the agent
asks for x402's default payment, the wallet signs an ERC-3009
authorisation that a facilitator submits later, within the authorisation's
validity window, to whichever recipient and amount it names. The review
shows it as generic typed data (PA-A2).
- Proposed rating: Medium likelihood, Medium impact.
- Exists today: generic typed-data display; nothing specific.
- Missing: an ERC-3009 summary (wallet alone); whether a smart account can
  pay this way at all with the test networks' USDC is not verified
  (section 11).

**PA-B4. Payments link the user's companies and purchases in public.**
Every payment is a public transfer from one account; a company that knows
the user's identity can see the user's other payments.
- Proposed rating: High likelihood, Low impact (Medium if read as
  "linkable private data").
- Exists today: multiple accounts (D8) let the user separate activity by
  hand.
- Missing: a payment account per company, which the wallet could offer
  alone.

**PA-B5. The company's evidence of payment is only as good as its read of
the chain.** A bundler's false receipt (T-25), an RPC that lies (T-21) or a
reorganisation could make the company or the wallet believe a payment
settled when it did not.
- Proposed rating: Low likelihood, Low impact for the user.
- Exists today: the wallet decides receipts from chain data (T-86's
  approach for bridges; `aa.ts` receipt handling).
- Missing: nothing the wallet alone could add; the company chooses its
  node.

## 7. Shape C: a mandate held by the agent as a session key

### 7.1 Parties, holdings and boundaries

| Party | Holds | Sends | Across which boundary |
|---|---|---|---|
| User's phone | Owner key; the grant's public record (`SessionRecord`); with the subscription pattern, the session key until the hand-over | The install operation (owner-signed); later the revocation | Phone to bundler |
| Personal agent (its software and its host) | The session private key; the grant's terms and the account address (the hand-over payload, `SubscriptionKeyExport`, or the ERC-7715 response, `buildErc7715Response`) | Session operations signed with the session key, to a bundler or directly to the EntryPoint | Agent to bundler, or agent to the chain |
| The user's account and its policy contracts | The grant: allowed calls, window, remaining operations, remaining fee budget | Accepts or refuses each operation | On the chain |
| Company | Nothing of the user's | Receives the payments the agent makes | On the chain |

New relative to the threat model: a party outside the phone, chosen by the
user as an agent rather than as a merchant, holds a key the account
accepts, and acts at times the user does not choose. The hand-over itself
crosses a new boundary: with the subscription pattern, a private key
leaves the phone in a `.json` file through the share sheet (deleted ten
seconds after the sheet closes) or through the clipboard
(`subscriptions.ts`, "Hand-over channels"); with the ERC-7715 pattern, only
the key's address arrives at the phone.

### 7.2 Requirement 1

**Yes: a party other than the user's device holds key material that can
move the user's funds.** Which key: a fresh secp256k1 session key, never
derived from the recovery phrase (`generateSessionPrivateKey`;
`docs/ARCHITECTURE.md` D1: "Session keys ... are deliberately outside the
seed tree"). It cannot replace the owner, cannot call the account itself
except with an empty zero-value call, and cannot sign anything for the
account (no ERC-1271 signature).

**What limits it, and who enforces each:**

| Limit | Enforced by | Source |
|---|---|---|
| Only the allowed (target, function) pairs, as plain calls | Contract (CallPolicy) | `kernel-permissions.ts`, `encodeCallPolicyData`; refusals recorded live (feature 18, 69) |
| Per-call value cap and argument rules (for example recipient equal to the merchant, amount at most the cap) | Contract (CallPolicy), each call on its own | Same; over-cap pull refused (`docs/HISTORY.md`, phase 12) |
| Window (not before, not after) | Contract (TimestampPolicy, via the EntryPoint's validity check) | `encodeTimestampPolicyData`; mandatory expiry in `validateSessionKeyGrant` |
| Number of operations, and the earliest time of each | Contract (RateLimitPolicy): a total count, with missed slots usable later | `kernel-subscription.ts`, header; fourth pull refused live |
| Total fees charged at the declared fee | Contract (GasPolicy), when the grant has one | `encodeGasPolicyData`; mandatory only for the scheduled templates |
| No ERC-1271 signature for the account | Contract (Kernel, by the signer flag) | `KERNEL_PASS_FLAG_SKIP_SIGNATURE` |
| One transfer per operation | **Software only**: the wallet's keeper code (`assertSubscriptionPull`, `kernelSubscriptionSpec`) and the wallet's own sends (`assertDcaSwap`); an agent need not run it | `kernel-subscription.ts`: "binds only an honest keeper" |
| The per-period amount as a total | **Not enforced by anyone** on-chain; the agent's own reservation, if it follows the protocol guides ("Reserve the amount before you approve", PAP section 3) | Section 7.4 |
| The app's spending limits (feature 19) | **Software only**, and only for operations this app sends | Feature 19: "enforced by this app only, not on-chain" |
| Test networks only | **Software only** (the readiness switchboard refuses to install a grant elsewhere); an installed grant is not tied to the app | `readiness.ts`, row `session-keys` |

**Whether this is compatible with requirement 1 is a decision, not a
finding.** The requirement says keys are "used only on the user's device"
and "No server ever sees key material"; the architecture's invariant says
no component outside the device ever receives "a private key". Feature 69
already hands a wallet-generated session private key to a merchant's
keeper (`buildSubscriptionKeyExport`), and the record of phase 12 accepted
this with the batching caveat, without amending the invariant (section 10,
item 1). Two readings are possible: that the requirement concerns the
user's own keys (the phrase and what derives from it) and a bounded,
revocable delegated key is outside it; or that any key the user's account
accepts is the user's key material. The Chairperson should be asked which
reading holds before shape C goes further than a prototype. Under either
reading, the ERC-7715 pattern (the agent generates its own key, the wallet
installs a grant for its address) is the variant in which no private key
the wallet generated ever leaves the phone.

*Decided on 2026-12-19.* The Chairperson accepted the first reading:
requirement 1 concerns the user's own keys, that is the recovery phrase,
every key derived from it and every imported private key, and a session
key may be held by another party. The decision and its conditions are
recorded in `AGENTS.md` ("Key decisions") and in
`docs/phases/phase-31.md` (answer 3), and `docs/ARCHITECTURE.md`,
invariant 1, was amended to say so. Shape C stays a no-go for another
reason, the batching gap (`docs/PERSONAL_AGENT_DECISION.md`).

### 7.3 Requirement 4

- **The grant format.** The hand-over payload is wallet-defined (type
  `shiba-wallet:subscription-key`, version 1) and Kernel-specific: it names
  the EntryPoint, the Kernel version, the permission id, the nonce key, the
  signer module and the signature layout (`SubscriptionKeyExport`). The
  ERC-7715 answer uses a wallet-defined permission type
  (`ERC7715_CALLS_PERMISSION_TYPE`) and cannot be a compliant ERC-7715
  answer, because it has no ERC-7710 delegation manager (F-16;
  `ERC7715_LIMITATION_NOTE`). An agent would implement Kernel permission
  signing to use either. The protocol has no field in which a grant could
  be shown to a company (PAP section 7).
- **The deployed policy contracts.** Third-party, unaudited (F-14), tied to
  source through Sourcify because the plugin repository's default branch no
  longer carries them (`kernel-permissions.ts`, sources [P]); the SudoPolicy
  source carries an "UNLICENSED" header (F-15), although grants never use
  it. A grant is on-chain state, but it is removable: revocation uninstalls
  it (`permissionRevokeCall`). So grants are not lock-in; dependence on
  these contracts is.
- **Closing the batching gap would add a contract.** See section 7.5.
- **x402 does not fit a session key.** The default and transaction-proof
  methods both need the payer's signature (by ecrecover or ERC-1271, PAP
  section 6.3), and the session key cannot produce the account's ERC-1271
  signature by design; the ERC-7710 method needs a delegation manager that
  Kernel lacks. An agent holding only a session key could pay by plain
  transfer, which x402 as specified does not accept from a contract
  account without the payer's signature. This is reasoning from PAP's
  account of x402 and from the signer flag, not a test.
  *Note of 2026-12-25 (phase 33, item 4):* Kernel has no delegation
  manager of its own, but MetaMask's deployed DelegationManager can be
  installed on a Kernel v3.3 account as an executor, and a payment in
  the form x402's ERC-7710 method describes worked in read-only
  simulation; x402's reference code does not implement that method.
  This also applies to the same statement in section 6.3 ("x402's
  methods"). See `docs/AGENT_MANDATE.md`, section 10.

### 7.4 The session key at worst, with the policies installable today

**What a holder of the session key can do.** Sign user operations for the
account whose calls are all allowed by the grant: each call's target and
function must be on the list, each call's value at most its cap, each
call's arguments within its rules; the operation must fall inside the
window; with a rate limit, it must be no earlier than its slot and within
the total count; with a fee budget, its declared worst-case fee must fit in
what is left. One operation may contain several calls (section 7.5). The
holder can submit through any bundler, or call the EntryPoint itself, and
chooses the operation's fee fields.

**What it cannot do.** Call a target or function not on the list; send
more than the cap in any single call; break an argument rule (for the
subscription template, pay anyone but the merchant); act before the window
or after it; exceed the operation count; sign an ERC-1271 message, a token
permit, an x402 authorisation or an approval for the account; install or
remove modules, change the owner or upgrade the account (self-calls with
data are refused at grant time by `validateSessionKeyGrant`, and Kernel
grants the session only `execute`); delegate-call anything (the policy
entries are plain calls only).

**Per grant source:**

- `subscription`: only the token's `transfer` to the merchant, at most the
  per-payment amount per transfer; at most N operations, operation k not
  before start + k periods (start = the moment of install,
  `buildSubscription`), so the first operation is valid as soon as the
  grant is installed; nothing after the end; at most the fee budget in
  declared fees.
- `erc7715`: whatever the agent asked for and the user approved. With an
  allowed `transfer` on a token and no argument rules, the holder can send
  any amount of that token to anyone until expiry, and the review says
  "Any arguments are allowed."; with `approve` or `setApprovalForAll`
  allowed, it can create allowances that outlive the session (T-16; the
  review warns). Gas budget, rate limit and expiry length are the agent's
  choice.
- `manual`, `recurring`, `dca`: the key never leaves the phone, so they are
  not shape C as defined; they are listed because a shape C prototype
  might be tempted to reuse them.

**Fees.** Kernel accounts pay the bundler's beneficiary from their own
ETH. The engine's reading: "Without [a gas policy], a key holder who
bundles its own operations could set a high fee and collect the
difference from the subscriber's ETH (the account pays the bundler's
beneficiary). Subscriptions therefore REQUIRE a fee budget."
(`kernel-subscription.ts`, header). The subscription, recurring and DCA
templates require one; ERC-7715 and manual grants do not. For an ERC-7715
grant without a budget, the worst case therefore includes the account's
ETH and its EntryPoint deposit, taken as fees; the review says only "No
gas budget: fees for the session's operations are paid from the account's
{symbol} until it expires." (`app/src/i18n/en.ts`,
`sessions.grant.noGasBudget`). This consequence is reasoning from the
cited comment and the EntryPoint's fee model; it has not been tested.

**What the agent holding the key learns.** The account address, the
chain, the permission id, the grant's terms (payee, token, amount,
period, end) and, from the chain, the account's balances and its full
public history. With the ERC-7715 pattern it also learns, from the
WalletConnect connection, the account the user connected.

**If the agent's host is compromised,** whoever controls it holds the key
and has exactly the powers above; nothing on the chain distinguishes them
from the agent. The protocol requires agents to keep "private keys" out of
the model's context (PAP section 3, specification 10.2), but a session key
is not one of the protocol's keys, and whether an agent treats it as one is
the agent's choice.

**How the user revokes, and how fast.** In the app, by one owner-signed
operation that uninstalls the permission (`sessions.ts`,
`prepareSessionRevoke` and `revokeSession`, through `prepareAaCalls` and a
bundler); the wallet deletes the key it holds, if any, as soon as the
bundler accepts the revocation. The speed is that of one smart-account
operation (inclusion through the bundler; seconds to minutes on the test
networks used). Limits:
- Revocation does not undo an operation already included, and under the
  subscription template the first operation is valid the moment the grant
  is installed, so revocation cannot pre-empt a holder that acts at once.
- It needs this phone (or the phrase on another), the owner's biometric
  gate, a working bundler and ETH for the fee. The Kernel account's owner
  could also call the uninstall directly in an ordinary transaction
  (`kernel-spending.ts`, header, reason 2), but the app offers no such path.
- *Note of 2026-12-19 (phase 31, slice p31-3b):* the bullet above no
  longer holds in full: the app now offers the owner's direct transaction: an ordinary
  transaction from the regular account that owns the Kernel v3.3 smart
  account to that account, carrying the same `uninstallValidation` call as
  the bundler path (`checkDirectSessionRevoke`, `prepareDirectSessionRevoke`,
  `revokeSessionDirect` and `finalizeSessionDirectRevoke` in
  `app/src/wallet/sessions.ts`; the Sessions screen's cards for sessions,
  subscriptions, recurring payments and recurring swaps). It is offered
  only when all four root lanes are full, when the permission's own
  revocation has waited at the bundler longer than ten minutes, or when the
  revocation's quote failed because the bundler did not answer or no
  bundler is set; never while the permission's set-up may still be
  included; only for a deployed Kernel v3.3 account whose owner, read from
  the chain, is the regular account with its key on this phone. The fee is
  paid by the regular account, which needs test ETH of its own. Checked
  with fakes only (`app/scripts/check-direct-revoke.mjs`); not run from the
  app on any network and not seen on a device.
- After a wipe or a restore from the phrase, the wallet no longer lists the
  grant, which "stay[s] active on-chain until [it] expire[s]"
  (`SESSIONS_WIPE_WARNING`; T-52); the wallet has no way to discover
  installed permissions from the chain.
- A revocation is an owner operation on root lane 0, and the phase 29
  guard applies to it: the revocation's quote is made by `prepareAaCalls`
  (`sessions.ts`, `prepareSessionRevoke`), every such quote has its lane
  registered, and `assertAaLaneFree` refuses the operation before the
  device prompt while an earlier operation of this phone still occupies
  that lane, or while one younger than ten minutes could not be checked
  (`aa.ts`, the comment of slice p29-G and `assertAaLaneFree`;
  `lanes.ts`, `LANE_WAITING_AGE_MS`). Neither file exempts a revocation.
  So a revocation can be held back by one of the user's own waiting
  operations. Traced in the code by the CTO on 2026-12-19; not seen on a
  device.
- *Note of 2026-12-19 (phase 31, slice p31-3):* the bullet above no
  longer holds in full. A session revocation (`prepareSessionRevoke`,
  which also revokes subscriptions, recurring payments and recurring
  swaps) may now go out on a free root lane, 1 to 3, under the same
  conditions as a self-paid send from the Send screen (`lanes.ts`,
  `laneEligible`), so an unrelated operation waiting on lane 0 no longer
  holds it back. It is still held back while all four root lanes hold a
  waiting operation of this phone (refused with the cap sentence), while
  the installation of the same permission, or an earlier revocation of
  it, may still be included (it is then placed on that operation's lane,
  so that it cannot be included first), and in the cases that keep to
  lane 0 as before (a sponsored or token-paid fee, a passkey or off-line
  signer, an account not yet deployed or not yet delegated, and an
  installation whose lane this phone does not know). Checked with fakes
  only (`app/scripts/check-lanes.mjs`, section 8); not seen on a device,
  and no revocation has been seen waiting beside another operation,
  because the test bundler includes within seconds. The owner's direct
  transaction is still not offered in the app.
- *Note of 2026-12-19 (phase 31, slice p31-3b):* the last sentence of the
  note above no longer holds; see the note after the bullet on what
  revocation needs, earlier in this section.

### 7.5 The batching limit: what the code and the records establish

**The claim in the existing records,** that "one operation can hold
several transfers, each under the cap" (T-69, F-63, F-74, feature 69), is
**confirmed** by everything this repository holds, with the qualifications
below.

1. **From the engine's reading of the deployed policy source** (Sourcify,
   2026-10-03; `kernel-subscription.ts`, header): CallPolicy's user-operation
   check "decodes the ERC-7579 mode and, for CALLTYPE_BATCH, checks EVERY
   execution against the CALLTYPE_SINGLE permission entries. A permission
   cannot forbid batch mode ... and each call is checked on its own: the
   policy never adds amounts up." RateLimitPolicy "runs once per
   UserOperation": its count is a count of operations, not of transfers.
   `kernel-spending.ts` (header) restates this from CallPolicy at commit
   `d4855f5`: "a batch of N calls spends N caps in one operation".
2. **From a test:** the dry run of `scripts/testnet/subscription-keeper.mjs`
   (the step "RESIDUAL: batch of two 5 USDC transfers in ONE operation",
   expected to succeed) simulated, against the real Sepolia EntryPoint,
   Kernel v3.3 and permission modules, two 5 USDC transfers in one
   operation under a 5 USDC cap; `docs/HISTORY.md` (phase 12) records it as
   "PROVEN in the dry run against the real contracts (10 USDC moved in one
   op under a 5 USDC cap)". This was a simulation (`eth_simulateV1`), not a
   transaction, and only two transfers were tried. That more than two would
   pass rests on the reading in point 1.
3. **The wallet's own sends never batch** under a session key: subscription
   pulls (`assertSubscriptionPull`), recurring payments and DCA swaps
   (`sendSessionCalls`, `assertDcaSwap`) are refused locally unless they
   are a single call. That binds this wallet's code only.

**One qualification to the records:** the subscription review says the
holder could take "up to everything this account holds" in that token
(`describeSubscription`, first caveat). That is the right upper bound, but
for an agent that submits through a public bundler the fee budget is a
second, lower bound (worked example below). It is not a reliable bound,
because the key holder chooses the declared fee (`kernel-subscription.ts`,
header: "the GasPolicy budget is accounted at the declared maxFeePerGas,
which the key holder chooses, so it is not a reliable bound on call
count").

**What policy would close it, and whether it exists.** Either of:

- a check attached to the session permission's own validation that refuses
  any execution mode other than a single call; or
- a cumulative limit on what leaves the account per token, per window, for
  that validation.

Kernel attaches a hook to a validation, and for a validation's operations
`executeUserOp` calls the hook before and after execution
(`kernel-spending.ts`, "Kernel hook semantics"); the wallet installs
permissions with no hook (`encodePermissionInstall`, hook address zero). A
hook on the session's validation would therefore bind the session key,
unlike a hook on the root validation, which the owner can bypass
(`kernel-spending.ts`, reason 2). Whether a hook can be attached to a
permission validation in the way this implies was not tested (section 11).

What exists:
- **In the repository:** nothing that closes the gap. `kernel-spending.ts`
  pins and fences ZeroDev's SpendingLimit hook, which "is INCOMPATIBLE with
  Kernel v3.1–v3.3" (it implements the Kernel v3.0 hook interface), was
  proven on Sepolia to make every operation of a validation carrying it
  revert (`scripts/testnet/spending-limit-smoke.mjs`), and is in any case a
  lifetime allowance with no window. `prepareRootSpendingLimitInstall`
  refuses it. The client-side spending policy in the same file binds only
  this app.
- **Named only in a document or comment:** Rhinestone's Smart Sessions
  "has cumulative per-session ERC20SpendingLimitPolicy and
  ValueLimitPolicy, but only inside its own SmartSession validator (core
  licensed AGPL-3.0-only), session-scoped, lifetime (no window)"
  (`kernel-spending.ts`, header). Not built, not evaluated for Kernel v3.3.
- **Not found anywhere in the repository:** a deployed policy that refuses
  batch mode. CallPolicy v0.0.5 is pinned out because its source is not
  verified (`kernel-permissions.ts`, comment above
  `KERNEL_PERMISSION_MODULES`); what it adds is recorded only as a new
  comparison (`SLICE_EQUAL`), not a batch restriction.

So closing the gap needs a new contract, written or adopted, deployed and
audited; the wallet could commission it alone, but it would be lock-in of
the contract kind (requirement 4) and would add to condition C1. Until then
the only mitigation that is a contract limit is the account's balance:
fund a separate smart account with only what the mandate may spend
(`describeSubscription` already advises "Keep only what you are willing to
pay in this account").

*Note of 2026-12-25 (phase 33, items 4 and 5):* this is out of
date. Two families of contracts that are deployed on Ethereum Sepolia
add amounts up on a Kernel v3.3 account in read-only simulation, with
no new contract: MetaMask's DelegationManager installed as an
executor, and Rhinestone's Smart Sessions installed as a validator.
What is still missing is an audit of the code as deployed, and for
one MetaMask contract a published source that matches it. See
`docs/AGENT_MANDATE.md`. The statement
above that Smart Sessions was "not evaluated for Kernel v3.3" no longer
holds either; it was evaluated in those items.

### 7.6 Worked example: 5 USDC per transfer, one operation a week, four weeks

The grant, as the subscription template would build it (`buildSubscription`,
`subscriptionToGrant`): token USDC (six decimals in the wallet's token
list, `tokens.ts`), so the cap is 5,000,000 base units per transfer;
period 7 days; 4 payments, so the end is the start plus 28 days and the
rate-limit count is ceil(28 / 7) = 4 (`subscriptionPeriodCount`); start =
the moment of install; fee budget F_b, by default
4 payments × 1,000,000 gas × 2 × the fee per gas the review was quoted at
(`defaultFeeBudgetWei`, `SUBSCRIPTION_PULL_GAS_ALLOWANCE`), that is
8,000,000 gas-equivalents at that fee.

**The honest maximum:** 4 operations × 1 transfer × 5 USDC = **20 USDC**.

**Under the policies as deployed:** each of the 4 operations may contain n
transfers of at most 5 USDC each, all to the merchant. The total is at most
5 USDC × (n1 + n2 + n3 + n4), and never more than the account's USDC
balance B at the time. What bounds n:

1. **The account's balance B.** A transfer beyond the balance fails, and
   the batch with it. This is the only bound that holds against every
   holder.
2. **The gas an operation may declare,** bounded by the block gas limit of
   the network. Not quantified here: the repository does not record the
   test networks' block gas limits or the gas of an additional transfer
   inside a batch.
3. **The fee budget, for an agent that uses a public bundler.** The gas
   policy charges each operation (preVerificationGas + verificationGasLimit
   + callGasLimit) × the declared maximum fee per gas, against the
   remaining budget. A public bundler requires a fee at or above its floor,
   so at the review's fee the four operations together can declare at most
   about 8,000,000 gas. An illustration, not a measurement: the recorded
   minimum for one ERC-20 pull was about 400,000 gas of verification and
   about 60,000 of pre-verification for the first operation, and 45,021 gas
   of call gas for one transfer to a merchant that already holds USDC
   (`subscriptions.ts`, comment above `SUBSCRIPTION_PULL_GAS_ALLOWANCE`).
   If each additional transfer in a batch needed as much as one whole pull's
   call gas, one operation spending the whole budget could carry about
   (8,000,000 − 460,000) ÷ 45,021 ≈ 167 transfers, about 835 USDC; if an
   additional transfer needs less (likely, because the batch's fixed costs
   are paid once), more. A whole-budget first operation leaves nothing for
   the other three, which costs the attacker nothing.
4. **Nothing else, for an agent that submits its own operations.** It may
   declare a low fee per gas, so the same budget covers more gas, down to
   the point at which the EntryPoint still accepts the operation (whether a
   zero fee is accepted was not checked); its own transaction pays the
   network.

**Result:** the worst-case loss is min(B, 5 USDC × N), where N is limited
by the gas an operation can declare and, only for holders that go through
a fee-floored bundler, by the fee budget. For any balance a user would
plausibly hold, the bound is **the account's whole USDC balance, available
in the first operation, at install time**, to the merchant's address only.
The fee loss is separately bounded by F_b. Catch-up does not change this
result but matters for an honest-looking holder: after missed weeks, several
operations become valid at once (`kernel-subscription.ts`, header).

For an ERC-7715 grant of a USDC `transfer` with no argument rules, the
same arithmetic has no merchant restriction and no per-transfer cap: the
whole balance, to any address, in one operation; and without a gas budget,
the account's ETH as fees as well.

### 7.7 Threats

**PA-C1. The holder takes far more than the mandate, in one operation.**
The batching gap of section 7.5, made more likely by an agent that can be
misled by a page telling it to "settle all remaining payments now".
- Covers: T-35, T-69, F-63, F-74 (each records the gap for its feature).
- Proposed rating: Medium likelihood (it needs a misled or compromised
  agent, which is the premise of this analysis), High impact (the
  account's whole balance of the token, to the allowed recipients).
- Exists today: per-transfer caps and recipient rules enforced by
  CallPolicy; the operation count; the review's first caveat
  (`describeSubscription`); the ERC-7715 review's "Counted per operation,
  not per transfer" line (`sessions.grant.rate*`).
- Missing: an on-chain single-call or cumulative check (a new contract;
  section 7.5), or, today, a separate account funded with only the mandate
  (the wallet could guide or require this alone). The wallet could also
  refuse agent grants whose rules do not pin a recipient and a cap (alone).

**PA-C2. The holder drains ETH through fees when the grant has no fee
budget.** Reasoning set out in section 7.4.
- Covers in part: T-35, T-16.
- Proposed rating: Medium likelihood (ERC-7715 is the agent's natural
  channel and the budget is optional there), High impact (the account's
  ETH and deposit).
- Exists today: mandatory budgets on the scheduled templates
  (`validateSubscription`); the review line about fees.
- Missing: a mandatory fee budget for every grant whose key is not on the
  phone, and a review sentence that says the holder chooses the fee. The
  wallet can build both alone.

**PA-C3. The key is exposed on the way to the agent or at the agent's
host.** With the subscription pattern the key passes through the share
sheet or the clipboard to whatever app the user picks; at the host it is
exposed to the host's operators and attackers.
- Covers in part: T-69 (for the phone-held key, the opposite design).
- Proposed rating: Medium likelihood, impact as PA-C1.
- Exists today: the hand-over shown once, behind the biometric gate, with
  screenshots blocked, as a file deleted after ten seconds
  (`subscriptions.ts`, `SUBSCRIPTION_KEY_FILE_DELETE_DELAY_MS`;
  `SUBSCRIPTION_KEY_WARNING`).
- Missing: the ERC-7715 pattern for agents, so that no private key leaves
  the phone (exists, offline only; needs the agent to generate and protect
  its own key); requirement 1's reading (section 7.2), a decision.

**PA-C4. Revocation is slower, narrower and more fragile than a mandate
needs.** Section 7.4: it cannot pre-empt a holder that acts at once; it
needs the phone, a bundler and ETH; it is lost after a wipe or restore; it
waits behind the lane guard while an earlier operation of this phone is
still waiting.
- Covers in part: T-52.
- Proposed rating: Medium likelihood, Medium impact.
- Exists today: one-operation revocation (`permissionRevokeCall`); the key
  deleted on submission (`revokeSession`); the wipe warning.
- Missing: discovery of installed permissions from the chain after a
  restore; a direct owner-transaction revoke that needs no bundler; a
  way for a revocation to go out while another operation waits (another
  lane, or an exemption from the guard); a grant whose first slot opens after a delay the user chooses. All
  four the wallet could build alone.
- *Note of 2026-12-19 (phase 31, slice p31-3b):* the direct
  owner-transaction revoke that needs no bundler is no longer missing in
  the app, within the limits section 7.4's note of the same date lists;
  it still needs the phone and ETH at the regular account. Checked with
  fakes only.

**PA-C5. A misled agent asks for a broad grant.** Through ERC-7715 the
agent proposes the calls, rules, expiry, rate limit and budget; the user
can only drop calls or shorten the expiry, and only if the agent allows
adjustment (`narrowGrant`; the sheet's "The dApp does not allow changes"
sentence). Argument rules are shown as raw words ("Argument word at byte
offset {offset} must be {condition} {params}.").
- Covers: T-16.
- Proposed rating: Medium likelihood, High impact.
- Exists today: the engine's refusals (wildcard targets, open-ended
  expiry, self-calls with data, cumulative allowance types) and the grant
  review (`GrantReview`), the per-call caveat, warnings for `approve`,
  `transferFrom` and `setApprovalForAll`.
- Missing: an agent-mandate grant template, built by the wallet from terms
  the user sets (payee, token, cap, period, end, budget), in place of
  agent-chosen policy data; readable rules for known functions. The wallet
  can build both alone.

**PA-C6. The mandate cannot be shown to the company or checked by it.**
The protocol has no field for it (PAP section 7); the company sees only the
agent's statement that an "agent approved" approval was within the user's
instruction (PAP section 3, Operations 5 and 8.1). A company could read the
grant from the chain, but only if told where to look.
- Requirement 4 (a presentation format) and a gap in the protocol.
- Proposed rating: High likelihood, Low impact for the user.
- Missing: a format from the protocol; the wallet cannot supply it alone
  without inventing one.

**PA-C7. The agent learns more than the mandate needs.** Section 7.4; the
account address links the agent's view of the user to the account's whole
history.
- Proposed rating: High likelihood, Low impact.
- Missing: a separate account per mandate (wallet alone), which also
  mitigates PA-C1.

## 8. Ranked list across the three shapes

Ranked by proposed impact first, then likelihood, then how much of the
mitigation the wallet could build alone (less is ranked higher, because it
stays open longer). The ratings are judgements; none rests on measurement.

| Rank | Id | Threat | L / I | Mitigation in reach of the wallet alone? |
|---|---|---|---|---|
| 1 | PA-C1 | Batch: the whole token balance in one operation, at install time | Medium / High | Only the separate-account mitigation; the real fix is a new audited contract |
| 2 | PA-C5 | A misled agent asks for a broad ERC-7715 grant | Medium / High | Yes (a wallet-built mandate template) |
| 3 | PA-C2 | Fee drain on a grant without a fee budget | Medium / High | Yes (mandatory budget) |
| 4 | PA-A2 | An "approval" that is a permit or an ERC-3009 authorisation | Medium / High | Yes (ERC-3009 summary; a verifying-contract rule) |
| 5 | PA-C3 | Session key exposed in transit or at the agent's host | Medium / High (as PA-C1) | Partly (the ERC-7715 pattern); the rest is a decision on requirement 1 |
| 6 | PA-B1 | Payment to the wrong party or of the wrong amount | High / Medium | Partly (payee pinning); the binding needs a format |
| 7 | PA-A1 | The user signs terms they did not intend | Medium / Medium | Partly; needs a format and the company's identity |
| 8 | PA-C4 | Revocation slow, narrow, lost after restore | Medium / Medium | Yes |
| 9 | PA-B2 | Double payment | Medium / Medium | Yes, once a format carries the operation |
| 10 | PA-B3 | A payment by signature is a deferred authority | Medium / Medium | Partly |
| 11 | PA-A6 | The agent's connection is broader than needed | Medium / Medium | Yes |
| 12 | PA-A3 | ERC-1271 approvals by guardians, heirs or a weaker quorum | Low / Medium | No |
| 13 | PA-A5, PA-B4, PA-C7 | Correlation of the user across companies | High / Low | Partly (separate accounts) |
| 14 | PA-A4, PA-C6 | Verification and presentation outside the protocol | Medium or High / Low | No |
| 15 | PA-B5 | Evidence of payment only as good as the company's chain read | Low / Low | No |

## 9. Conditions for a prototype on test networks

These conditions feed step 3 (a prototype against a local mock company,
PAP section 9). They do not design it. For each shape, the prototype
weakens nothing the wallet has today if all of the following hold.

**Common to all three:** test networks only; no change to any signing,
sending or grant path of the app, and no new WalletConnect method or deep
link offered by the app; the engine driven by scripts in the isolated
folder the Chairperson's third decision describes; throwaway accounts
derived from a throwaway or public test phrase, never the emulator's real
wallet or the dev wallet's accounts; no hosted component of the project's
own (the Chairperson's second decision); nothing posted upstream (the
fourth decision).

**Shape A** may be prototyped if, in addition: the signer is the root
owner key (or the passkey only in simulation, as today, since a real
passkey needs a relying-party domain); the message signed uses a primary
type and domain that no token or Permit2 contract accepts (for example no
verifying contract, or the mock company's own address), so that no
signature produced can authorise a transfer; the mock company verifies
through ERC-1271 on the test network and the prototype records what it had
to do for an undeployed account (ERC-6492).

**Shape B** may be prototyped if, in addition: payments are made from a
throwaway account holding only test tokens for the run; the payee is the
mock company's throwaway address; no ERC-3009 authorisation is signed by a
smart account unless the run's purpose is to test that path, in which case
the authorisation's recipient and validity window are fixed by the
prototype, not by the mock company; any facilitator is local.

**Shape C** may be prototyped if, in addition: the grant is installed into
a dedicated throwaway smart account funded with no more than the run may
lose, because the batching gap is open (the prototype should expect a
batch to pass and record it, not treat a pass as a failure of the run);
every grant has a fee budget and an expiry of hours, not weeks; the key is
generated by the agent side and only its address reaches the wallet's
engine (the ERC-7715 pattern), unless the run is specifically about the
hand-over; the grant is revoked at the end and its removal read back
(`readKernelPermissionState`). Whether shape C may continue beyond a
prototype depends on the Chairperson's reading of requirement 1 (section
7.2).

## 10. Disagreements between the documents and the code

1. **The architecture's non-custodial invariant and the subscription
   hand-over.** `docs/ARCHITECTURE.md`, invariant 1: "no component outside
   the device ever receives a seed, a private key, or anything from which
   one can be derived." `app/src/wallet/subscriptions.ts`,
   `buildSubscriptionKeyExport`, puts a session private key generated on
   the phone into a payload handed to a merchant. The invariant was not
   amended when feature 69 was built. Either the invariant should say
   which keys it covers, or the hand-over contradicts it.
   *Brought into line on 2026-12-19:* invariant 1 in `docs/ARCHITECTURE.md`
   now covers the user's own keys (the recovery phrase, every key derived
   from it and every imported private key), says what a session key is and
   that another party may hold one, names the preferred form and the
   subscription hand-over, and carries a dated note with its earlier
   wording and the Chairperson's decision of 2026-12-19 (`AGENTS.md`, "Key
   decisions"; `docs/phases/phase-31.md`, answer 3).
2. **Session keys in the architecture.** `docs/ARCHITECTURE.md` section
   3.4 describes a session policy "spending at most X per day" and says
   the session key is "stored under the same hardware-backed encryption"
   and "a leaked session key is bounded by its policy". The deployed
   policies cannot enforce an amount per day (section 7.5;
   `kernel-spending.ts`, header), and subscription and ERC-7715 keys are
   held off the phone. Section 5.3 says a dApp holding a session key "is
   bounded by the signed policy", which is literally true but, without a
   fee budget, the signed policy does not bound fees (section 7.4).
   *Brought into line on 2026-12-19:* `docs/ARCHITECTURE.md` section 3.4
   now lists what the deployed policies enforce (allowed calls with a cap
   per call and argument rules, a time window, and when the grant includes
   them a count of operations and a fee budget), says that they cannot
   enforce an amount per day or per period, names what a grant does not
   bound (the total amount; fees without a fee budget; the number of calls
   in one operation for a holder that chooses its own fee) and who holds
   the key for each kind of grant. Section 5.3's sentence was replaced
   with the same limits. Each passage carries a dated note quoting what it
   said before.
3. **Decision D6 and ERC-7715.** `docs/ARCHITECTURE.md` D6: "Module installs
   and 7702 authorizations are wallet-internal, user-confirmed operations,
   never grantable to dApps." Over WalletConnect, a dApp's
   `wallet_requestExecutionPermissions` leads to the installation of a
   permission (a validation with its policy modules) for a key the dApp
   holds (`walletconnect.ts`, `parseExecutionPermissionsRequest`;
   `sessions.ts`). The wallet builds and the user confirms the install, so
   the decision's "wallet-internal, user-confirmed" holds, but whether a
   dApp-requested permission counts as "grantable to dApps" should be
   stated. (THREAT_MODEL section 8, item 8, already records D6's
   "audited modules" against the unaudited policies.)
   *Brought into line on 2026-12-19:* D6 in `docs/ARCHITECTURE.md` has a
   dated clarification: a dApp can obtain a session-permission install
   through ERC-7715, after the user confirms it, but only of the
   wallet-defined permission type, mapped onto the wallet's own pinned
   modules; the request has no field for a module address, a hook or the
   account functions the permission may use. The terms within that type
   (targets, selectors, caps, argument rules, fee budget, rate limit and
   expiry) are the dApp's choice. The part of D6 about EIP-7702
   authorisations was checked against `walletconnect.ts` and
   `browser-bridge.ts` and is unchanged. Section 5.3 item 3 points to the
   clarification. Left open there: no check that refuses a dApp's ordinary
   transaction or call batch calling the account itself (for example a
   module-install function) was found in `parseWcRequest` or
   `parseSendCalls`; whether one exists elsewhere was not established.
   *Settled on 2026-12-19 (phase 31, slice p31-2):* at commit 2cf1eae
   none existed: an offline probe showed such requests parsed and queued
   for the approval sheet, over WalletConnect and from the in-app browser
   alike. `touchesOwnAccount` in `walletconnect.ts` now refuses, in both
   parsers and with `OWN_ACCOUNT_WC_REFUSAL`, any call with calldata to
   the connected account and any call to its validator and permission
   modules (`OWN_ACCOUNT_MODULES`); a plain transfer of value to itself
   is still allowed. The module list matters because the account's owner
   can be replaced without calling the account: the wallet's own owner
   rotation (`ownerRotationCalls`, `kernel-recovery.ts`) is two calls to
   the ECDSA validator. The details, and what was not established, are in
   D6's dated note.
   *Two more paths, settled on 2026-12-19 (phase 31, slice p31-2b):*
   each was first shown with an offline test at commit 5faf80d. (a) A
   session grant could name one of the account's own modules as its
   target: a grant allowing `onUninstall` and `onInstall` on the ECDSA
   validator was accepted from a dApp's request, by the manual path and
   by the install, and the owner-rotation calls then passed
   `assertCallsAllowed`, so the session key could have replaced the
   owner. `validateSessionKeyGrant` now refuses any allowed call to the
   ECDSA validator, the passkey validator, the permission modules or the
   guardian modules (`KERNEL_SESSION_REFUSED_TARGETS`,
   `SESSION_OWN_MODULE_REFUSAL`). (b) On a connection made with the
   regular account, `personal_sign` of a 32-byte message returned exactly
   the owner's signature of a smart-account operation whose hash those 32
   bytes are, and typed data under the domain name "Kernel" returned the
   owner's raw signature of Kernel's Enable message or ERC-1271 wrapper.
   `parseWcRequest` now refuses both on such a connection
   (`PERSONAL_SIGN_HASH_WC_REFUSAL`, `KERNEL_TYPED_DATA_WC_REFUSAL`;
   THREAT_MODEL T-99). The same signature could be had through a third
   place, the proof-of-ownership screen, which signed a printable
   challenge of exactly 32 bytes with the regular account; its
   `screenProofChallenge` now refuses a challenge of exactly 32 bytes
   (`proof.refuse.hashLength`). The details, what this costs and what rests on the
   repository's reading of Kernel's source are in D6's note on slice
   p31-2b.
   *One more, settled on 2026-12-26 (phase 34, slice p34-14):* typed
   data that a deployed module accepts as a grant of power over the
   account, which the wallet signed for a dApp before this slice and
   which would become usable on the day the module is installed
   (`docs/AGENT_MANDATE.md`, section 8). `parseWcRequest` now refuses a
   `Delegation` of MetaMask's delegation framework and the enable digest
   of Rhinestone's Smart Sessions on every connection, smart or regular,
   by their type hashes (`DELEGATION_TYPED_DATA_WC_REFUSAL`,
   `SMART_SESSION_TYPED_DATA_WC_REFUSAL`; D6's note on slice p34-14).
4. **THREAT_MODEL T-35 is behind the records.** Its residual risk says
   "GasPolicy, RateLimitPolicy and parameter rules not run live". The
   phase 12 record in `docs/HISTORY.md` shows, live on Sepolia on
   2026-10-03, RateLimitPolicy refusing a fourth pull ("REJECTED
   PolicyFailed(3)") and CallPolicy refusing an over-cap pull
   ("CallViolatesValueRule()"), and feature row 69 records an ERC-20 pull
   with parameter rules made in the app on 2026-10-04. A GasPolicy refusal
   has not been recorded live. The row has not been updated.
   *Brought into line on 2026-12-19:* T-35's residual risk now states that
   the total amount is not bounded and that fees are not bounded without
   a fee budget, and quotes the live records: phase 12 (2026-10-03 and the
   emulator rehearsal of 2026-10-04), the ERC-20 parameter rule of
   2026-10-04 (an over-cap ERC-20 pull refused at the estimate with
   `CallViolatesParamRule()`), and the live run of 2026-12-19 (section 13).
   One correction to this item: a GasPolicy refusal *has* been recorded
   live, in the app on Ethereum Sepolia on 2026-10-11
   (`docs/HISTORY-phases-13-27.md`, phase 19 item 2, app half, finding 1:
   a recurring swap's first swap "was refused on-chain AA23
   PolicyFailed(2) "the fee budget is used up""), because the form had set
   the budget below one swap's fee; the record does not say at which step.
   T-35 now cites it.
5. **THREAT_MODEL has no row for the subscription key hand-over.** Asset 4
   says "For ERC-7715 grants the dApp, not the wallet, holds the session
   key", and section 3.2.1 records that recurring-payment keys are never
   exported; no row covers subscription keys, which are exported. T-69 and
   F-63 cover the phone-held recurring key only.
   *Brought into line on 2026-12-19:* `docs/THREAT_MODEL.md` has a new row,
   T-98, for the subscription key hand-over, with a proposed rating of
   Medium / High for the CTO to confirm, mitigations taken from the code
   (the grant's policies, revocation, the conditions and protections of
   the hand-over, `SUBSCRIPTION_KEY_WARNING` and the review's caveats) and
   a residual risk that includes the batching gap and the limits of
   revocation (sections 7.4 to 7.6). Asset 4 and the session-key row of
   section 3.2.1 now distinguish the three cases: keys held on the phone
   and never exported (manual grants, recurring payments and recurring
   swaps), subscription keys made on the phone and exported to the
   merchant, and ERC-7715 keys made and held by the dApp.
6. **`docs/SESSION_KEYS.md` describes a design the code did not adopt.** Its
   interface sketch has `limits?: { valueWeiPerPeriod?: bigint;
   periodSeconds?: number }` and says spending limits map "one-to-one" onto
   "gas/call policies with parameter constraints"; its `sessionKey` is "a
   fresh device-held key, never the seed". The code has per-call caps and
   an operation count, no amount per period, and keys held by dApps and
   merchants. The document is dated 2026-09-27 and says to re-verify at
   implementation time; it was not updated.
   *Brought into line on 2026-12-19:* `docs/SESSION_KEYS.md` has a new
   section at its top, "Status on 2026-12-19: what was built differs",
   which describes the grant, the policies and who holds the key as the
   code does them, with file names; the evaluation itself was not
   rewritten. Dated notes mark the passages that no longer hold: the
   "one-to-one" mapping of spending limits, "covers items 18 and 19", the
   claim that funds safety is unaffected by a restore, and the interface
   sketch (`limits`, the device-held key, revocation by session key).
7. **PAP overstated the on-chain mandate in two places** (qualified in PAP
   on 2026-12-19, with this document). Section 1, item 4:
   "A session key with call, time, gas and rate-limit policies is a mandate
   that the chain enforces instead of a company's server"; section 7, shape
   C: the agent "holds a key that can do only what the chain allows". Both
   are true of the dimensions listed, but the mandate the protocol's
   roadmap describes ("transfers of up to $50 a week") is an amount per
   period, which the chain does not enforce (section 7.5). Shape C's own
   paragraph does name the batching limit as an open question.
8. **PAP section 8 listed ERC-7739 among "a signature a third party can
   check"** (corrected in PAP on 2026-12-19). The engine implements it, but Kernel v3.3 does not
   (`kernel-account.ts`; F-11), so no third party can check an ERC-7739
   signature from the wallet's accounts.
9. **"Refused on-chain" in PAP section 8 (reworded on 2026-12-19) and in
   feature row 69 (not changed).** The phase 12
   record shows the early pull refused by the bundler at submission ("AA22
   expired or not due") and the over-cap pull refused at the bundler's gas
   estimation ("AA23 reverted ... CallViolatesValueRule()"); no refused
   transaction was included. The refusals come from the account's
   validation as simulated by the bundler, so the substance holds; the
   wording suggests an included, reverted transaction.
   *Brought into line on 2026-12-19:* both occurrences of "refused
   on-chain" in feature row 69 of `docs/FEATURE_UNIVERSE.md` now say that
   the pulls were refused by the account's validation as simulated by the
   bundler, at submission or at the gas estimate, and that none was
   included as a transaction. Nothing else in the row or the table
   changed.

## 11. Not verified

Statements that rest on a document rather than on code read for this step,
or on reasoning rather than a test, with the way each could be
established.

- **Every statement about the protocol, x402, AP2, UCP, ERC-7715 and
  ERC-7710** rests on PAP, which was not re-checked against the upstream
  sources (no network access in this step). PAP's own section 11 lists what
  it did not read.
- **The behaviour of the deployed Kernel policy contracts** (CallPolicy's
  per-execution batch check, RateLimitPolicy's count, GasPolicy's charge,
  TimestampPolicy) rests on this repository's code comments recording a
  reading of their Sourcify source in October 2026, and, for the refusals,
  on the recorded live run and dry run. The Solidity source is not in the
  repository. To establish: read the verified sources at the pinned
  addresses again, or run the keeper's dry run.
- **That a batch of more than two transfers passes** rests on that reading;
  only two were simulated, and none was sent live. To establish: the dry
  run with a larger batch.
- **The fee-budget arithmetic of section 7.6** uses the recorded minimum
  gas of single pulls as a stand-in for an additional transfer inside a
  batch; the marginal gas of a transfer in a batch, and the test networks'
  block gas limits, are not recorded. To establish: simulate batches of 2,
  10 and 100 transfers and read the gas used and the block gas limit.
- **That an agent submitting its own operations can declare a fee below a
  bundler's floor, down to what the EntryPoint accepts,** and the fee drain
  of PA-C2, are reasoning from the engine's comment and the EntryPoint's
  fee model. To establish: a simulated `handleOps` with a self-chosen
  beneficiary and fees.
- **That a session key cannot use a paymaster to charge the account** is
  reasoning: the grants set no paymaster restriction
  (`encodeGasPolicyData` with no paymaster), and the token paymaster the
  wallet knows needs either the account's ERC-1271 permit (which a session
  key cannot sign) or an allowance (which the wallet leaves at zero,
  `token-paymaster.ts`, header). Not tested.
- **That a hook can be attached to a permission validation and would bind
  the session's operations** is reasoning from `kernel-spending.ts`'s
  reading of Kernel. Not tested.
- **That no deployed policy anywhere refuses batch mode** rests on the
  repository's records only; nothing outside the repository was searched.
- **Whether the test networks' USDC accepts a smart account's signature for
  ERC-3009** (the `bytes` overload) was not checked when this was written
  (also open in PAP section 11). The prototype's probe of 2026-12-19 found
  the overload on Ethereum Sepolia's USDC and a separate path for an
  authoriser with code; acceptance of a valid contract signature is still
  not shown, and the other test networks were not probed. `token-paymaster.ts` records that USDC's `permit` with a
  `bytes` signature checks contract signatures; that says nothing certain
  about ERC-3009. To establish: read the deployed token's verified source.
- **x402 and a session key do not combine** (section 7.3) is reasoning from
  PAP's account of x402 and the signer flag. To establish: step 3.
- **What WalletConnect's Verify reports for a requester that is not a web
  page,** such as an agent's server, is not known; this document assumes
  "UNVERIFIED". Verify over the live relay is itself unverified (N-06).
- **The lane guard and revocations:** that the guard applies to a
  revocation was traced in the code (section 7.4) and has no check script
  and no run on a device. How long a waiting operation really holds a
  revocation back depends on the bundler; the phase 29 record notes, from a
  reading of one bundler's source only, that the guard stops refusing after
  ten minutes there.
  *Note of 2026-12-19 (phase 31, slice p31-3):* the guard's effect on a
  revocation, and the revocation's use of root lanes 1 to 3, now have a
  check script (`app/scripts/check-lanes.mjs`, section 8, fakes only); it
  has still not been seen on a device.
- **No upper bound on an ERC-7715 grant's expiry** rests on reading
  `grantFromErc7715Request`, `validateSessionKeyGrant` (which requires an
  expiry and a window that has not ended, and sets no maximum),
  `parseExecutionPermissionsRequest` and the approval sheet (which offers
  shorter expiries only, and only when the dApp allows adjustment). A
  search of `WalletConnectContext.tsx` found no handling of the expiry
  there. No check script asserts the absence of a maximum.
  *No longer true since 2026-12-19 (phase 31, slice p31-2; note added in
  slice p31-2b):* `grantFromErc7715Request` now runs
  `assertErc7715MinimumTerms`, which refuses a dApp's request whose expiry
  is more than 30 days after the request is read
  (`ERC7715_MAX_EXPIRY_SECONDS`, `ERC7715_EXPIRY_TOO_FAR`), and
  `packages/chains-evm/test/kernel-permissions.test.ts` and
  `app/scripts/check-sessions.mjs` assert that limit.
  `validateSessionKeyGrant` itself still sets no maximum, so grants made
  in the app (the manual form and the templates) keep their own limits.
- **The owner's direct-transaction revoke** rests on `kernel-spending.ts`'s
  reading of Kernel; it was never run.
- **ERC-7715 over WalletConnect** and **smart-account message signing in
  the app** have never run live (feature rows 78 and 7); everything said
  here about their screens is from the code.
- **The ratings** are judgements made with the threat model's scale; none
  rests on measurement.

## 12. What the prototype's simulations settled (added 2026-12-19)

The second slice of the prototype
(`scripts/prototypes/personal-agent/payment-and-mandate.mjs`; the record is
step p30-3c of `docs/phases/phase-30.md`) tested the reasoning of sections
5 to 7 by read-only simulation (`eth_simulateV1`) against the real
EntryPoint, Kernel v3.3, permission modules and USDC of Ethereum Sepolia,
for the undeployed account of the public test mnemonic with balances set
by state overrides. Nothing was sent. A simulation shows what the
contracts do; it shows nothing about a bundler's own rules or about real
inclusion. Where a result differs from the text above, this section is the
later and better-founded statement, and the text above is left as it was
written.

1. **The batch (PA-C1, sections 7.5 and 7.6): confirmed, and larger than
   the illustration.** Batches of 2, 10, 50, 100, 200, 400, 800, 1,600 and
   1,800 in-cap transfers were each accepted in ONE session-key operation
   under the example grant (5 USDC per transfer, one operation a week):
   9,000 USDC in one operation at 1,800. What ended the sweep was the size
   of request the public node accepts, not the chain. The block gas limit
   read was 200,000,000; the largest batch simulated used about 46 million
   gas. Not established: whether real Sepolia transactions are subject to a
   lower limit per transaction, which would put the largest batch between
   400 and 800 transfers.
2. **The fee budget (section 7.6, point 3): the illustration of about 167
   transfers was too low.** With the default budget of the subscription
   template at the review's fee, one operation of 398 transfers (1,990
   USDC) was accepted and one of 401 was refused by the gas policy. The
   illustration assumed about 45,000 gas for each added transfer; measured,
   an added transfer costs about 17,500 gas of declared limits (about
   11,200 of it in validation, because the call policy checks every call of
   the batch there). A bundler's own pre-verification gas would lower the
   figure somewhat.
3. **The key holder chooses the fee (section 7.6, point 4): confirmed.**
   Called by an address that is not a bundler, the EntryPoint accepted a
   session operation declaring a fee of 0 (the account paid nothing) and of
   1 wei. So the fee budget bounds the number of transfers only for a
   holder that submits through a bundler with a fee floor.
4. **The fee drain on a grant without a fee budget (PA-C2): confirmed.** One
   operation with one harmless allowed call, a very high declared fee and a
   beneficiary chosen by the submitter moved 1.4718 of the account's 1.4950
   ETH (its balance and its EntryPoint deposit together) to that
   beneficiary. The only bound was the sum of the two.
5. **A grant with no argument rules (PA-C5): confirmed.** The engine
   accepted a request for a USDC `transfer` with no recipient rule, no
   amount rule, no rate limit and no fee budget, and one operation then
   moved the whole balance to an arbitrary address. The longest expiry the
   engine accepts is the largest 48-bit time, millions of years ahead.
   *Changed on 2026-12-19 (phase 31, slice p31-2; note added in slice
   p31-2b):* for a grant a dApp requests, the engine now refuses such a
   request: a token-moving call needs a rule on its recipient, spender or
   operator or on its amount, a fee budget is required, and the expiry may
   be at most 30 days ahead (`assertErc7715MinimumTerms`). The simulation
   above ran before that change.
6. **An "approval" that is an ERC-3009 authorisation (PA-A2, PA-B3): the
   path is open on Ethereum Sepolia's USDC.** After the account was
   deployed, an unrelated address called the `bytes` form of
   `transferWithAuthorization` with the account's ordinary ERC-1271
   signature over the token's typed data, and the token moved the funds:
   1.5 USDC to the payee, and in the hostile case 9,000 USDC to an arbitrary
   address, with no user operation and no further prompt. A second use of
   the same authorisation was refused. Two details the text above does not
   have: the token does not unwrap ERC-6492, so the signature the wallet
   returns for an undeployed account does not work as returned; but the
   signature inside that wrapper is byte for byte the deployed form, so an
   authorisation signed while the account is undeployed becomes usable as
   soon as the account is deployed for any reason, until its own end time.
   Not simulated: the same request signed by a regular account, which is
   the case ERC-3009 was written for.
7. **A session key cannot sign for the account (section 7.3): confirmed.**
   Four forms of a session-key signature were each refused by the account's
   `isValidSignature`, over an arbitrary digest and over the binding hash
   of x402's transaction-proof method. With x402 as specified, shapes B and
   C can be combined only when the account's owner signs.
8. **The owner's direct revoke (PA-C4 and section 7.4): it works.** A plain
   transaction from the owner address to the account uninstalled the
   permission (about 229,000 gas), with no bundler and no user operation,
   and a session payment afterwards was refused. The app does not offer
   this path; it would not be subject to the lane guard.
   *Note of 2026-12-19 (phase 31, slice p31-3b):* the app now offers this
   path in three situations only, as section 7.4's note of the same date
   says; it is indeed not subject to the lane guard, being an ordinary
   transaction. Checked with fakes only.
9. **The limits a grant does enforce were each refused as section 7.2's
   table says:** over the cap, another recipient, another token, a second
   operation in the same period, an operation beyond the count, after the
   expiry, a call to the account itself, after revocation.
10. **Double payment (PA-B2): confirmed.** A second identical payment was
    included; nothing on the chain connects a payment to an operation.

Still not verified after the simulations: a paymaster charging the account
for a session operation; a hook on a permission's validation; anything a
bundler does; every statement about AP2, UCP, ERC-7715 and ERC-7710, which
still rests on PAP (the statements about x402's transaction-proof method
were checked against the pinned specification files by the prototype).

## 13. What the live run settled (added 2026-12-19)

The third slice of the prototype
(`scripts/prototypes/personal-agent/live-run.mjs`; the records are steps
p30-3d and p30-3e of `docs/phases/phase-30.md`) ran the sequence of
section 12 with real operations on Ethereum Sepolia on 2026-12-19, through
ZeroDev's bundler, for a throwaway account funded with 0.0023 test ETH.
Section 12 could say nothing about a bundler or about real inclusion; this
section does, for this one bundler, this one network and these small
figures. The mandate was: a native transfer to one payee, at most 0.0001
test ETH per transfer, three operations, one per 60 seconds, an expiry
after two hours, the subscription template's default fee budget. The agent
made its key in memory and signed without the wallet's local checks, so
only the account and the bundler stood between the key and the funds.

1. **The batch (PA-C1): confirmed with a real bundler.** One session-key
   operation carrying two in-cap transfers was accepted by the bundler and
   included (transaction
   `0xde2ee9c9323cb96049344e319d8f83df47d3058063fdcb9e8a96e17836cbeafb`,
   block 12370609). The payee received 0.0001 test ETH in an operation
   that the rate limit counted once, under a rule of one operation per
   period. So the bundler adds no rule of its own against a batch of two.
   Not shown: a larger batch through a bundler (section 12 item 1 measured
   the contracts alone).
2. **The limits the account enforces were each refused by the bundler,
   and none was included.** A second operation in the same period passed
   the bundler's estimate, was signed by the agent's key and was refused
   at submission with "AA22 expired or not due", the order phase 12
   recorded. A transfer one wei over the cap and a transfer to another
   address were refused at the estimate (AA23 with `CallViolatesValueRule`
   and with `InvalidCallData`). The session nonce and both balances were
   unchanged afterwards.
3. **The owner's direct revoke works on the chain, with no bundler.** An
   ordinary transaction from the owner address to the account
   (`uninstallValidation`, 229,270 gas,
   `0xfc21102260df6294da1c1339af80fdaecdf1b2cc30536a922cbdad992a2f39f1`,
   block 12370610) removed the permission; it read back as not installed.
   A session operation made after it, once the rate limit's next slot was
   open so that timing could not be the cause, was refused with "AA23
   reverted". This is the path that does not wait behind the lane guard
   (PA-C4 and section 7.4). Its cost is that the owner address needs
   test ETH of its own. The app does not offer this path.
   *Note of 2026-12-19 (phase 31, slice p31-3b):* the app now offers this
   path (section 7.4's note of the same date). It sends the same call
   data form as this run (checked offline for length and layout; the raw
   bytes of this run were not recorded), with the node's gas estimate as
   the limit and no added margin, where this run added 20 per cent.
   Not run from the app.
4. **The fee budget is charged as section 12 item 2 describes.** For the
   first session operation the gas policy charged 32,771,566 wei, which is
   the declared limits (565,027 gas) times the declared fee (58 wei), and
   not the 12,000,879 wei the account paid.
5. **Shape B: a payment and its proof.** One owner-signed operation
   deployed the account and paid 0.0001 test ETH
   (`0x23daf30a48c8367fdbe9d13fa637367a46d4778ddfe5322b05b4a64f601ff216`,
   block 12370592). The approval that the account had signed before it
   existed (an ERC-6492 envelope) verified through ERC-1271 afterwards.
   x402's `transaction-proof` binding over the real transaction hash,
   signed as the account, failed `ecrecover` and passed
   `isValidSignature`; the same signature over a binding with ten times
   the amount was refused. The top-level check cannot match: the
   transaction is the bundler's, to the EntryPoint, with value 0.
6. **The receipt does show an internal native transfer on this network,
   which the x402 specification read here says it cannot.** Since the
   Glamsterdam upgrade (on Ethereum Sepolia since 2026-10-06; the app
   already handles it, `app/scripts/check-activity.mjs`), EIP-7708 makes
   every nonzero native transfer, internal calls included, emit a
   `Transfer`-shaped log from the system address `0xff…fe`. The payment's
   receipt holds one such log, from the account to the payee, of exactly
   the amount; both nodes return it. The specification's sentence
   "Internal ETH transfers leave no log in `eth_getTransactionReceipt`"
   therefore does not hold there, and its rule for such a payment, a call
   trace, could not be met on either keyless node used: one answers that
   the trace methods do not exist, the other "rate limit exceeded". A
   rule that accepted the EIP-7708 log would let any node's receipt
   settle the third step on networks that have the upgrade. The
   specification has no such rule. It would also have to say what a
   receipt with several matching logs means: the batch of item 1 shows
   two logs of 0.00005 test ETH to the same payee in one transaction.
   This is a candidate remark for x402, not for the Personal Agent
   Protocol, and nothing is sent anywhere without the Chairperson. The
   prototype first had this wrong: it took these logs for a simulation
   artefact, dropped them from the dry run and expected none. The live
   run showed the mistake, and the script and its README were corrected.
7. **Figures.** Five operations and one transaction cost 151,648,230 wei
   in fees in all, about 0.00000000015 test ETH. The bundler's own fee
   answer was 33 wei per gas, later 29; the operations were quoted at 66
   and 58. Inclusion took between 10 and 38 seconds from submission to
   the bundler's receipt. Every receipt was re-read on a second node and
   agreed.

Not shown by the live run: any bundler other than ZeroDev's, any network
other than Ethereum Sepolia, a token (the mandate was for native test
ETH; the USDC and ERC-3009 results of section 12 remain simulations), a
batch larger than two through a bundler, and the wallet app itself (the
run used the engine and the app's subscription helpers from a script).
The conclusions of sections 7 and 8 stand.

## Appendix A. Terms

- **Account (smart account):** the user's Kernel v3.3 contract account,
  whose owner key derives from the recovery phrase (D1, D4).
- **Batch:** one user operation that executes several calls; ERC-7579's
  batch call type.
- **Bundler:** the service that submits user operations to the
  EntryPoint contract (ERC-4337).
- **ERC-1271:** the standard by which a contract account answers whether a
  signature is valid for it (`isValidSignature`, magic value
  `0x1626ba7e`).
- **ERC-6492:** a wrapper that lets a verifier check a signature of an
  account not yet deployed, by simulating its deployment first.
- **ERC-3009:** a token function family (`transferWithAuthorization`) that
  moves tokens on the strength of a signature, submitted by anyone.
- **ERC-7715 / ERC-7710:** draft standards for a dApp to request
  permissions from a wallet, and for redeeming such permissions through a
  delegation manager contract (PAP section 6.4).
- **Grant:** the set of policies installed into the account for one session
  key (`SessionKeyGrant`).
- **Mandate:** an instruction the user gives once for a class of actions
  with limits (the protocol roadmap's word, PAP section 1).
- **Operation (protocol):** an action a company returns for approval, with
  an id, a revision, terms and an expiry (PAP section 3).
- **Operation (ERC-4337), user operation:** what an account's signer signs
  and a bundler submits.
- **Session key:** a separate secp256k1 key that the account accepts only
  within its grant.
- **Signer flag SKIP_SIGNATURE:** the setting with which the wallet installs
  every session signer so that it can never produce an ERC-1271 signature
  for the account.
- **x402:** an HTTP payment protocol in which a server answers 402 and the
  client pays with a signed payload (PAP section 6.3).

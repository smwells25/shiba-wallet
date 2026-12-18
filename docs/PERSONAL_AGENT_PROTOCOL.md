# Personal Agent Protocol ("Poppy") and the wallet: preparation for an evaluation

**Status:** Preparation only, written on 2026-12-18 at the Chairperson's
request ("for the next phase, I'd like us to evaluate integrating Poppy with
our account abstraction wallet"; the Chairperson confirmed the same day that
Poppy means the Personal Agent Protocol). Nothing here is built, no
transaction was sent, and nobody outside the project was contacted. The plan
in section 8 is a proposal: it is not approved, and no phase 30 work starts
until the Chairperson approves a plan. This document says what the protocol
is, where a non-custodial smart-account wallet could meet it, what is not
yet known, and what the evaluation phase should establish.

## 1. Summary

1. **The Personal Agent Protocol is an open protocol for how a person's AI
   agent and a company work together.** A company publishes a discovery file
   that says how agents may reach it; the agent identifies itself, signs the
   person in through OAuth on the company's own page, and then works through
   the company's APIs, its website or its own agent, within the access the
   person approved. Version 1.0 was published on 2026-11-14. Sierra's posts
   name Sierra and Meta as its developers; the repository is licensed under
   Apache 2.0.
2. **The protocol has no wallet, no key held by the user and no payment
   layer today.** The words wallet, stablecoin, blockchain, cryptocurrency,
   Ethereum, secp256k1, WebAuthn and "verifiable credential" do not occur
   anywhere in the 1.0 or draft 1.1 text (section 4). There is nothing in
   the published protocol that the wallet could integrate with as a wallet.
3. **Two items at the top of the protocol's own roadmap are wallet-shaped,
   and both are open.** "Signed approvals": a signature over an action's
   exact terms, made on the user's device, so that a company need not take
   the agent's word that the user approved. "Payments": paying a company in
   a way that is tied to what the user approved. The roadmap also names
   "mandates, where the User signs once for a class of actions with limits,
   such as transfers of up to $50 a week".
4. **The wallet already does, on-chain, what those roadmap items describe
   off-chain.** A session key with call, time, gas and rate-limit policies
   is a mandate that the chain enforces instead of a company's server
   (features 18 and 69, both proven live). The confirm screens already show
   exact terms and sign nothing above them. A smart-account payment leaves a
   public receipt that could serve as evidence that a payment settled.
5. **The public discussion upstream has reached stablecoins but not smart
   accounts.** Open proposals name x402, USDC on Base, AP2 and passkey
   signatures. None of the six roadmap issues read for this document
   mentions a smart account, account abstraction or an on-chain spending
   limit (section 5).
6. **Every role the protocol defines is an internet-hosted party.** A
   company must serve a file from its own domain and, to offer sign-in, run
   an OAuth server; a personal agent must publish its keys at an HTTPS
   address. The wallet runs no server of its own. Any integration in which
   the wallet itself speaks the protocol therefore needs a hosted component,
   which the project has never had (section 6).
7. **Recommendation for the evaluation:** treat the wallet as the user's
   approval and payment instrument beside a personal agent, not as a company
   and not as an agent, and test that with a prototype on test networks
   against a local mock company. Whether to propose anything upstream is a
   decision for the Chairperson after the evaluation (section 9).

## 2. Sources

All read on 2026-12-18.

| Source | Pinned at | How it was read | Used for |
|---|---|---|---|
| The protocol's repository, `github.com/personal-agent-protocol/personal-agent-protocol` (the source of personalagentprotocol.org) | commit `b34f347ff3db8d9403cde67292febe4699620a71` (2026-12-18) | cloned and read directly | Every quotation in this document; the word counts in section 4; `content/versions/1.0/spec.mdx`, `content/versions/1.0/extensions/operations.mdx`, `content/shared/introduction.mdx` (the roadmap and the partner list), `content/shared/changelog.mdx` |
| The same repository's issues, through GitHub's public API | read 2026-12-18 | the issue lists for the labels "roadmap: approvals" (12 issues), "roadmap: payments" (9) and "roadmap: self-hosted agents" (5); the opening text and comments of issues 37, 42, 61, 70, 71 and 128 | Section 5 |
| personalagentprotocol.org pages for the specification, the Operations and UCP extensions, the Assertion Sign-In proposal and the changelog | version 1.0 | through a tool that summarises each page | The outline in section 3. Details taken only from a summary are marked "(summary)"; the facts they rest on that matter most were then checked in the clone |
| Sierra's post, `sierra.ai/blog/poppy` | dated 2026-10-09 | summary | Who announced the protocol and when |
| Sierra's post `sierra.ai/blog/releasing-poppy` and Meta's post `muse.ai/blog/poppy-personal-agent-protocol` | both dated 2026-11-13 | summary | The one statement in section 10 about who is reported to use the protocol |
| The company implementation kit in the clone, `kit/company/milestones/foundation.md` | commit `b34f347` | read directly | How small a Company may be (section 6, shape D) |
| `ucp.dev` and its "UCP and AP2" page | undated | summary | What the Universal Commerce Protocol and AP2 are said to be |
| `github.com/descope/poppy-agent` | not pinned | summary of the README | The community TypeScript client |
| This repository at `4098fd2` | — | read directly | What the wallet has today (section 7) |

Not read: sections 4 to 7 of the specification in full, the guides (about
98,000 characters), the other 54 issues, the company implementation kit
apart from its first milestone, the validator and its tests, the Universal Commerce Protocol and AP2
specifications themselves, and any personal agent's or company's live
implementation. Section 10 lists what follows from that.

## 3. What the protocol is

**The parties** (specification, section 2): the User, "the person a Personal
Agent acts for"; the Personal Agent, "software acting for the User"; the
Company, "an entity that implements the protocol so Personal Agents can work
with it"; and the Company Agent, "a Company's own agent, reached through a
supported conversation protocol".

**Discovery.** "A Company MUST publish its `poppy.json` document at
`https://{domain}/.well-known/poppy.json`" (specification, section 3). The
file names the company, its OAuth issuer and scopes, its APIs (OpenAPI or
MCP), its agent's conversation endpoint, a browser-session endpoint and the
extensions it supports (summary).

**The agent's identity.** A personal agent's client id is an HTTPS address
that returns a metadata document with a `jwks_uri`; the agent authenticates
with `private_key_jwt`. "Companies MUST accept client assertions signed with
`ES256` and with `PS384`" (specification, section 4.1). There is no
registration step (summary).

**Sign-in.** The user signs in on the company's own page (Direct Sign-In,
the authorization-code grant with PKCE) or on another device (Device
Sign-In). The agent receives ordinary OAuth tokens limited to the scopes the
user approved. A third way, in which the agent types the user's password, is
an extension that the protocol "plans to remove ... on March 17, 2027"
(roadmap).

**Sessions.** Every request carries a Session JWT of type
`poppy-session+jwt`, signed with ES256 by a short-lived delegated key; the
delegation is itself a JWT, signed with ES256 or PS384 by a key from the
agent's `jwks_uri`, and lasts "at most 24 hours" (specification, section
5.2). Until the user signs in, the company knows the user only by an
id that "MUST NOT contain or be derived from personal information" and is
different for each company (specification, section 5.1).

**Getting work done.** The same session works across the company's APIs,
its website (in a browser the agent controls, "never the User's own
browser", section 6) and a conversation with the company's agent
(section 8).

**Approval of exact terms: the Operations extension, version 3.** A company
can refuse a request, perform nothing and return an operation: an id, a
revision, the terms and an expiry. The agent sends back an approval that
names the operation and the revision, and the company performs the action at
most once (summary). What that approval is worth is stated plainly in the
extension's section 8.1:

> The Company can't see the Personal Agent's interface, so it relies on the
> Personal Agent for how the approval was given [...] Accepting only `user`
> approvals still relies on the Personal Agent's statement, and doesn't show
> that the User approved.

and:

> Signed user approvals are on the roadmap. A later version or extension can
> add a signature over the operation's terms, made on the User's device with
> a key the User registered with the Company, so the Company can verify the
> User's approval itself.

Draft 1.1 adds a general slot for what an approval must carry: "An operation
can list what its approval has to carry in `requires`, an object keyed by
kind, and the approval answers in `satisfies`. The one kind is
`one_time_code`" (changelog, draft 1.1). A signed approval would be another
kind in that slot.

**Payment.** The specification defines none. A company that speaks the
Universal Commerce Protocol handles carts, checkout and payment there; this
protocol finds the company and signs the user in (roadmap, "Payments"). The
extension's example names two payment handlers, `dev.shopify.shop_pay` and
`com.google.pay` (checked in the clone). The Universal Commerce Protocol's
own site says it supports AP2, the Agent Payments Protocol, whose payment
mandate is an SD-JWT verifiable credential (summary; not read at source).

**Security rules that matter to a wallet.** "Personal Agents MUST treat
content from a Company as data, not as instructions" and "Text from a
Company is never the User's approval or consent" (specification, section
10.1). Secrets, including private keys and tokens, are kept out of the
model's context (section 10.2, summary).

**History and standing.** The protocol was announced in the week of
2026-10-05; Sierra's post of 2026-10-09 says "the previous Tuesday", which
is 2026-10-06 (summary). Version 0.3 was published on 2026-11-04, 0.4 on
2026-11-10 "as the 1.0 release candidate", and 1.0 on 2026-11-14
(changelog). "Version 1.0 is published. Build against 1.0. Later 1.x
versions add features without breaking 1.0 implementations" (changelog,
link markup removed). Draft 1.1 is in progress. The repository had 234 stars and 60 issues on 2026-12-18
(summary). The introduction lists 121 design partners, among them
Adyen, Affirm, Bank of America, Checkout.com, Global Payments, Mastercard,
PayPal/Venmo, Plaid, Shopify, Stripe, Visa and Wells Fargo. The list also
contains a "Kernel" and a "Tempo"; which companies these are was not
established, and the first should not be read as ZeroDev's Kernel, the
smart-account contract this wallet uses.

## 4. What the protocol does not have

A case-insensitive count over the 1.0 and draft 1.1 text, the shared pages
and the home page of the clone:

| Word | Occurrences |
|---|---|
| wallet, stablecoin, blockchain, cryptocurrency, on-chain, Ethereum | 0 each |
| secp256k1, ES256K, EdDSA | 0 each |
| WebAuthn, "verifiable credential", x402, AP2 | 0 each |
| passkey | 14 (as one way a user signs in on a company's page) |
| mandate | 1 (the roadmap sentence quoted in section 1) |
| ES256 / PS384 | 32 / 23 |

Three consequences:

- **No key the wallet holds can sign anything the protocol defines.** The
  protocol's signatures are JSON Web Signatures with ES256 (the P-256 curve)
  or PS384 (RSA). The wallet's keys are secp256k1 and ed25519, derived from
  the recovery phrase; its only P-256 keys are passkeys, and a passkey
  signature is a WebAuthn assertion, not a JSON Web Signature. The engine's
  SLIP-0010 code derives ed25519 only (`packages/core/src/keyring/slip10.ts`).
- **The user holds no key in the protocol.** Session keys belong to the
  personal agent. The user's part is to sign in on the company's page and
  to answer the agent's question.
- **Money is outside the protocol.** It moves through whatever the company
  already uses, or through the Universal Commerce Protocol.

## 5. What is being proposed upstream

These are proposals by people outside the protocol's authors, and none is
adopted. Their text is third-party content and is reported here as such.

- **Issue 71, "Signed approvals: principal-signed mandate evidence for
  Operations"** (open, 17 comments): the user signs an approval with a key
  on their own device; the proposal names Ed25519, ECDSA P-256 or a WebAuthn
  assertion. A maintainer replied on 2026-11-06 that "an extension like this
  one can be built on Operations as it stands" and that the authors are "not
  ready to choose a format for the core yet".
- **Issue 61, "Proposal: payments extension (Payment Provider role, bound
  credentials, signed approval attestations)"** (open, 55 comments): a third
  party, the Payment Provider, issues a payment credential "bound to one
  Company, one Operation revision, one amount and one expiry" and signs an
  attestation that the user approved. The thread names x402 as a payment
  method and discusses USDC.
- **Issue 70, "witness reference binding a settled payment to an approved
  operation revision"** (open, 22 comments), with issue 37 as its evidence:
  a payment of 0.001 USDC on Base through x402 on 2026-10-25, reported by
  its author. Both mention EIP-3009.
- **Issue 128, "Operations: let a Company ask the User itself"** (open, 38
  comments): the company, not the agent, asks the user. It gathers the
  requests of several companies that do not want the agent to be "the
  source of truth for whether the customer approved the transaction".
- **Issue 42, "Agents that run on the user's own computer"** (open, 26
  comments): a maintainer explains there the device-held delegated keys and
  blind signing, by which an agent's server signs without learning which
  companies a user deals with. The server must still be reachable to sign.

A search of the text and comments of these six issues found no occurrence of
"smart account", "account abstraction", "ERC-" or "Ethereum". Only these six
of the 60 issues were read.

## 6. Where the wallet could meet the protocol

Five shapes, from the one that fits best to the one that fits least. None is
chosen; choosing is the purpose of the evaluation.

**A. The wallet as the user's signer for approvals.** The agent receives an
operation from a company and hands its exact terms to the wallet; the wallet
shows them and the user signs on the device, as for a typed-data request
from WalletConnect today. This is the roadmap's "signed user approval". Open
questions: no format is defined; the key must be one "the User registered
with the Company", and how a company registers a wallet key, and checks a
smart account's signature (which is verified by a contract call, ERC-1271,
not by a public key alone), is not addressed anywhere upstream; and the
channel from an agent to the wallet does not exist (WalletConnect and deep
links are the candidates the wallet already has).

**B. The wallet as the means of payment for an approved operation.** The
company's operation carries payment terms; the wallet pays from the smart
account with a transaction that is bound to the operation's id and revision;
the company, or anyone, reads the receipt on-chain. This is the roadmap's
"evidence that a payment settled for an approved revision". Open questions:
how the binding is carried (issue 70 proposes digests and mentions EIP-3009
authorizations; a search of `packages/*/src` and `app/src` finds no
EIP-3009 code in the wallet); which companies would accept a stablecoin; and main networks,
which this project does not use.

**C. A mandate as a session key.** The user approves once in the wallet, and
the agent then holds a key that can do only what the chain allows: named
contracts and functions, a rate limit, an expiry, revocable at any time.
This is what the wallet's subscription grant already is, with the agent in
the merchant's place (section 7). It is the one shape in which the limit is
enforced by neither the agent nor the company. Open questions: the agent
holds key material, although never the user's own key; the deployed policies
"cannot stop a dishonest merchant batching several transfers into one pull"
(feature 69's known limit), which matters more for an AI agent than for a
merchant; and the protocol has no field in which such a grant could be
presented to a company.

**D. The wallet as a Company.** A service of the wallet's publishes
`poppy.json`, lets a personal agent sign in and exposes wallet actions as
APIs, each one returning an operation that the user approves in the app.
This needs a domain and a hosted service. It need not be a large one: by the
protocol's implementation kit (`kit/company/milestones/foundation.md` in
the clone) a company that offers only its website publishes the one file and
"needs no issuer", and "A Company that offers only signed-out interactions
needs no authorization server". Anything that touches a user's account does
need sign-in, and so an OAuth server. The wallet has no domain and no
service, and requirement 1 ("No server ever sees key material") would have
to be shown to hold for a server that relays requests to the phone, which
would also need a push channel to the device.

**E. The wallet as a Personal Agent.** The wallet would act for the user at
companies. It has no AI agent, and a personal agent must publish a
`jwks_uri` and sign with a hosted key (the roadmap's "self-hosted personal
agents" still has the agent's server sign each delegation). This is a
different product.

A sixth idea, the wallet as an identity provider for the proposed Assertion
Sign-In, needs a hosted issuer that companies choose to trust, and is set
aside for the same reason as D.

## 7. What the wallet already has

| The protocol's idea | What exists in this repository | State |
|---|---|---|
| Approval of exact terms, shown before anything is signed | The confirm screens and the pre-prompt guard; `signedFeeGuard` refuses to sign above the fee shown | Proven live |
| A mandate with limits | Session keys with Kernel call, timestamp, gas and rate-limit policies (`packages/chains-evm/src/kernel-permissions.ts`, feature 18) | Proven live on Sepolia, 2026-10-03 |
| A mandate handed to another party | The subscription grant: a keeper holding only the session key pulled scheduled payments, and an early pull, an over-cap pull and a pull after revocation were refused on-chain (feature 69) | Proven live on Sepolia, 2026-10-03 and 2026-10-04 |
| A signature a third party can check | EIP-712 typed data; ERC-1271, ERC-6492 and ERC-7739 smart-account signatures (`packages/chains-evm/src`) | Feature 7: an EIP-712 signature over WalletConnect is proven live; the engine's smart-account signatures were validated live read-only; "smart-account signing in-app not live" |
| A key on the device that is not the recovery phrase | Passkey signers (P-256, WebAuthn; `kernel-webauthn.ts`, feature 21) | Built, verified offline |
| A channel from another program to the wallet | WalletConnect v2 (feature 78) and deep links (feature 80) | Proven live; deep links in Expo Go's form only |
| A spending limit | Feature 19 is "enforced by this app only, not on-chain" | Proven live, with that limit |
| A public wallet API | Feature 81 | Not started |

None of the 99 features in docs/FEATURE_UNIVERSE.md concerns AI agents. An
integration would be a new row.

## 8. Proposed plan for the evaluation (not approved)

The phase would be an evaluation: documents and one prototype on test
networks, no feature in the app.

1. **Read the rest at source.** Sections 4 to 7 of the specification, the
   guides, the Operations extension in full, and the open issues under the
   approvals and payments labels, from the pinned clone; then the adjacent
   standards an integration would touch: the Universal Commerce Protocol's
   payment handlers, AP2's mandates, x402, and the wallet-permission
   standards ERC-7715 and ERC-7710. Result: sections 3 to 5 of this document
   corrected and completed, with nothing left marked "(summary)".
2. **A threat analysis of shapes A, B and C** against the two requirements
   they press on (non-custodial; no lock-in) and docs/THREAT_MODEL.md: what
   an agent that has been misled by a web page can make the wallet show,
   what it can do with a session key at worst, and what the batching limit
   of the deployed policies allows.
3. **A prototype with no real company and no real money.** A local mock
   company that returns an operation with payment terms; the community
   client (`descope/poppy-agent`, pinned, run in an isolated folder, never
   added to the app) as the personal agent; the wallet's engine signing the
   approval (shape A) and paying on a test network (shape B); and one run of
   shape C with a session key in the agent's place. The purpose is to learn
   what does not fit, not to ship anything.
4. **The go or no-go document**, with a recommendation per shape, the new
   feature-universe row and, if the result supports it, the outline of a
   proposal that could be made upstream.
5. **Reported to the Chairperson before anything leaves the project.**

## 9. Decisions needed from the Chairperson

All five were answered by the Chairperson on 2026-12-18; each answer is
given under its question. The answers follow the recommendations.

1. **Which shapes to evaluate.** Recommended: A, B and C; D, E and the
   identity-provider idea only described, because each needs a hosted
   service the project does not have.
   *Decided: "recommendation approved". Shapes A, B and C are evaluated; D,
   E and the identity-provider idea are described only.*
2. **Whether a hosted component may be considered at all**, even one that
   never holds a key. Recommended for the evaluation: no; local mocks only.
   *Decided: "recommendation agreed". No hosted component in the
   evaluation; local mocks only.*
3. **Whether third-party code may be run for the prototype.** The community
   client is not published to npm and had 3 stars on 2026-12-18.
   Recommended: yes, at a pinned commit, in an isolated folder, after its
   source has been read, and never as a dependency of the app or the engine.
   *Decided: "yes, it'd be good to have the option in case we expand". It
   may be run, under the four conditions of the recommendation.*
4. **Whether the project speaks upstream.** Opening or commenting on an
   issue is public and is given under the protocol's contribution terms.
   Recommended: not during the evaluation; decide on the result.
   *Decided: "not during the evaluation, we can review result". Nobody
   posts to the protocol's repository; the question is put again with the
   evaluation's result.*
5. **When the evaluation starts.** Phase 29 still has the parallel-send
   guard and lanes, two small fixes, the Spanish sweep, an emulator pass and
   the leadership refresh. Recommended: item 1 of the plan, which is reading
   only, may run beside phase 29; the prototype waits until phase 29 closes.
   *Decided: "agree with your recommendation". Item 1 of the plan was
   started the same day; the prototype waits until phase 29 closes.*

## 10. Not verified

- Everything marked "(summary)" was read through a tool that summarises a
  page and may misreport it. The quotations in this document were taken from
  the clone and are exact.
- Sections 4 to 7 of the specification were not read in full, so a statement
  here that the protocol "does not" define something rests on the word
  counts of section 4 and on the roadmap, not on a complete reading.
- 54 of the 60 issues were not read. A smart-account or wallet proposal may
  exist among them.
- What the Universal Commerce Protocol, AP2 and x402 require of a wallet was
  not read at source. In particular, whether any of them accepts a
  smart-account signature is not known.
- Whether any company serves `poppy.json` in production was not checked.
  Issue 37's author reported finding none at the authors' and launch
  partners' domains on 2026-10-25; that is one person's report from before
  version 1.0. Sierra's and Meta's posts of 2026-11-13 say that Muse, Meta's
  personal agent, supports the protocol and that Shopify publishes the file
  for every store (read as summaries only, not tried).
- No code was run. Nothing in section 6 has been tried.

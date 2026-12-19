# Personal Agent Protocol ("Poppy") and the wallet: preparation for an evaluation

**Status:** Preparation only, written on 2026-12-18 at the Chairperson's
request ("for the next phase, I'd like us to evaluate integrating Poppy with
our account abstraction wallet"; the Chairperson confirmed the same day that
Poppy means the Personal Agent Protocol). The Chairperson answered the five
questions of section 10 the same day, and the first step of the plan, the
reading at source, was then done (sections 2 to 6 and 11). Nothing here is
built, no transaction was sent, and nobody outside the project was
contacted. The Chairperson approved the plan of section 9 on 2026-12-18
("section 9 proposed plan is approved"), so it is the plan of phase 30. Its
first step is done; by the fifth decision of section 10 the prototype waited
until phase 29 closed, which it did on 2026-12-19. The plan's second step,
the threat analysis of shapes A, B and C, was done on 2026-12-19 and is
docs/PERSONAL_AGENT_THREATS.md; three statements of this document that it
found too strong were corrected the same day (section 1 item 4, shape C in
section 7, and two rows of section 8). The plan's third step, the
prototype, was done on 2026-12-19 in three slices, the last of which sent
test-network transactions (section 9, step 3). The recommendation that
closes the evaluation is docs/PERSONAL_AGENT_DECISION.md. This document says what the protocol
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
   (features 18 and 69, both proven live), in the dimensions those policies
   have: which calls, how much per call, how many operations, until when.
   They do not enforce a total amount per period, which is what a mandate
   such as "up to $50 a week" means (docs/PERSONAL_AGENT_THREATS.md,
   section 7.5). The confirm screens already show
   exact terms and sign nothing above them. A smart-account payment leaves a
   public receipt that could serve as evidence that a payment settled.
5. **The public discussion upstream has reached stablecoins but not smart
   accounts.** Open proposals name x402, USDC on Base, AP2 and passkey
   signatures. None of the fifteen roadmap issues read for this document
   mentions a smart account, account abstraction or an on-chain spending
   limit (section 5).
6. **Every role the protocol defines is an internet-hosted party.** A
   company must serve a file from its own domain and, to offer sign-in, run
   an OAuth server; a personal agent must publish its keys at an HTTPS
   address. The wallet runs no server of its own. Any integration in which
   the wallet itself speaks the protocol therefore needs a hosted component,
   which the project has never had (section 7).
7. **Reading the adjacent standards at source changed how well the three
   shapes under evaluation fit** (sections 6 and 7).
   - *Signing an approval:* the place for it exists and the format does not.
     An approval may carry members a company ignores, and draft 1.1 lets a
     company require a kind of approval; but no signature is defined, the
     terms have no canonical form to sign, and every format proposed
     upstream is Ed25519, P-256 or WebAuthn, none of them the wallet's
     secp256k1 keys or a smart-account signature. The wallet's passkey
     signer is the nearest thing it has.
   - *Paying for an approved operation:* weaker than the first version of
     this document assumed. x402's default method, as specified, expects a
     signature that recovers to the payer, which a smart account cannot
     give; its two routes for a smart account are an ERC-7710 delegation,
     which Kernel's permission validator does not provide, and a
     "transaction-proof" in which the account sends the transfer itself and
     pays the gas. UCP and AP2 define nothing for payment from a blockchain
     account.
   - *A session key as a mandate:* still unmatched anywhere upstream, which
     is its strength and its difficulty. ERC-7715 and ERC-7710, both drafts,
     grant a delegation redeemed through a contract, not a session key, and
     the wallet's own code already says it cannot answer ERC-7715
     compliantly. The protocol's guides leave a limit such as "up to $50 a
     week" for the agent to enforce on itself.
8. **Recommendation for the evaluation, unchanged:** treat the wallet as the
   user's approval and payment instrument beside a personal agent, not as a
   company and not as an agent, and test that with a prototype on test
   networks against a local mock company. What item 7 changes is what the
   prototype should try first (section 9, step 3). Whether to propose
   anything upstream is a decision for the Chairperson after the evaluation
   (section 10).

## 2. Sources

All read on 2026-12-18. Each repository was cloned shallowly into a new
folder of its own and only read: no script, package or other code from any
of them was run, and nothing was posted anywhere.

| Source | Pinned at | How it was read | Used for |
|---|---|---|---|
| The protocol's repository, `github.com/personal-agent-protocol/personal-agent-protocol` (the source of personalagentprotocol.org) | commit `b34f347ff3db8d9403cde67292febe4699620a71` (2026-12-18) | Cloned and read directly. In full: sections 1 to 7 and 10 of the 1.0 specification (`content/versions/1.0/spec.mdx`), the Operations extension version 3 (`content/versions/1.0/extensions/operations.mdx`) and every difference in its draft 1.1 text (compared line by line with `content/versions/1.1/extensions/operations.mdx`), and the introduction with the roadmap and the partner list (`content/shared/introduction.mdx`). In part: the UCP extension (`content/versions/1.0/extensions/ucp.mdx`, sections 1, 6 to 10 and the example), the guides (`content/versions/1.0/guides.mdx`, the sections on the Session header, storing tokens, choosing and doing sign-in, native apps, and both Operations sections) and the changelog (`content/shared/changelog.mdx`: its status, draft 1.1's major changes, the publication dates) | Sections 3 and 4; every quotation from the protocol |
| The same repository's issues and metadata, through GitHub's public REST API | issues 37, 42, 61, 70, 71 and 128 as saved earlier on 2026-12-18; the nine other open issues under the labels "roadmap: approvals" and "roadmap: payments" at about 22:08 UTC; the repository's metadata at 22:14 UTC | Unauthenticated read-only requests: the label lists, each issue's text and every comment | Sections 3 and 5 |
| The Universal Commerce Protocol, `github.com/Universal-Commerce-Protocol/ucp` | branch `main` at `85acc4d13a26a8edc97178cf6e1cf04eddfcddc2` (2026-12-17); the stable release tag `v2026-08-25` (`87dd4b1fcff9105d68173120897237fa784c74ef`) only for the absence of blockchain terms | Cloned and read directly | Section 6.1 |
| AP2, the Agent Payments Protocol, `github.com/google-agentic-commerce/AP2`, which ap2-protocol.org (fetched 2026-12-18) links as its source repository | `main` at `e1ea56db72a6385bce3e5c1112b3a56ce60acb43` (2026-04-29) | Cloned and read directly | Section 6.2 |
| x402, `github.com/x402-foundation/x402`, the only GitHub repository x402.org (fetched 2026-12-18) links to; GitHub's API reports `coinbase/x402` as a fork of it | `main` at `60254227619f7a4e9d4462db1d40e31f23f813fa` (2026-12-18) | Cloned and read directly: the specifications and, separately, the reference facilitator's TypeScript signature check | Section 6.3 |
| The Ethereum ERCs repository, `github.com/ethereum/ERCs`: `ERCS/erc-7715.md`, `ERCS/erc-7710.md` and `ERCS/erc-3009.md` | `master` at `899c3000c277870836e9985f36102da250c09cb4` (2026-12-18) | Sparse clone of `ERCS/`, read directly | Sections 6.3 and 6.4 |
| Sierra's post, `sierra.ai/blog/poppy` | dated 2026-10-09 | summary | Who announced the protocol and when |
| Sierra's post `sierra.ai/blog/releasing-poppy` and Meta's post `muse.ai/blog/poppy-personal-agent-protocol` | both dated 2026-11-13 | summary | The one statement in section 11 about who is reported to use the protocol |
| The company implementation kit in the clone, `kit/company/milestones/foundation.md` | commit `b34f347` | read directly | How small a Company may be (section 7, shape D) |
| `github.com/descope/poppy-agent` | first, on 2026-12-18, not pinned and read only as a summary of the README; on 2026-12-19 cloned at commit `91b685682f37190755e04694a8317497c130fefa` and its source read in full before any of it was run (all 23 files of `src/`, both examples, `test/mock-company.ts`, the documents; the record is the entry of step p30-3a in docs/phases/phase-30.md) | read directly | The community TypeScript client, used as the personal agent in the prototype of section 9, step 3 |
| This repository at `4098fd2`, and at `828b33d` for `packages/chains-evm/src/kernel-permissions.ts` and `docs/AA_FRAMEWORKS.md` | — | read directly | What the wallet has today (section 8); what the project already recorded about ERC-7715 and ERC-7710 (section 6.4) |

The first version of this document also read personalagentprotocol.org,
ucp.dev and ucp.dev's "UCP and AP2" page through a tool that summarises
each page. No statement in sections 3 to 6 rests on those summaries any
longer: each was checked against, or replaced by, what the repositories
above say. "(summary)" now marks only what still rests on the blog posts.

Not read: sections 8, 9 and 11 of the specification (conversations, task
coverage, references) except where cited; the rest of the guides and of the
UCP extension; the other four extensions (Browser Control, Disclosures,
Links, Mediated Sign-In); the Assertion Sign-In proposal; the company
implementation kit apart from its first milestone; the validator and its
tests; the closed issues under the two labels other than issue 37; issues
under other labels other than issue 42; and any personal agent's or
company's live implementation. Section 11 lists what follows from that.

## 3. What the protocol is

Quotations in this section are from version 1.0 of the specification
(`content/versions/1.0/spec.mdx`), cited by its section numbers, unless
another file is named. Link markup is removed from quotations.

**The parties** (specification, section 2): the User, "the person a Personal
Agent acts for"; the Personal Agent, "software acting for the User"; the
Company, "an entity that implements the protocol so Personal Agents can work
with it"; and the Company Agent, "a Company's own agent, reached through a
supported conversation protocol".

**Discovery** (section 3). "A Company MUST publish its `poppy.json` document
at `https://{domain}/.well-known/poppy.json` over HTTPS, where `{domain}` is
the Company's domain or a subdomain it controls." The file has a
`protocol_version` and an `organization` (name, domain, optional logo), and
lists "at least one of `agent`, `apis`, or `web`": the Company Agent's
conversation endpoints, a list of APIs, and the website with an optional
`browser_session_endpoint` (3.1). Optional members are `auth` (scope
descriptions and scope hints, an `issuer` and a `disabled` flag), `tasks`
and `extensions` (3.1). A correction to the first version of this document,
which said the file names the company's OAuth issuer: ordinarily it does
not. "The Personal Agent finds the issuer from the protected resource
metadata (RFC 9728) of `https://{organization.domain}`", and `auth.issuer`
is required only "If the domain's protected resource metadata lists more
than one authorization server" (3.2, 3.1). The issuer confirms the link from
its side by listing the domain in its `protected_resources` (3.2). "A
Company that offers sign-in MUST have an OAuth issuer. A Company without one
can offer signed-out Sessions, including APIs, conversations, feedback, and
browser join, without running an authorization server" (3.2). Every URL the
protocol defines or exchanges must be HTTPS (section 3). An extension that
is not the protocol's own must have a name that starts "with a domain they
control, such as `example.com/gift-wrap`" (3.3).

**The agent's identity** (4.1). "A Personal Agent's `client_id` MUST be an
HTTPS URL that returns its metadata document", following the OAuth Client ID
Metadata Document draft. That document names a `jwks_uri`, which "MUST be an
HTTPS URL on the same domain as `client_id`"; the keys published there sign
client assertions (`private_key_jwt`, RFC 7523) and delegations. A client
assertion is addressed to the Company's issuer and lasts at most five
minutes. "Companies MUST accept client assertions signed with `ES256` and
with `PS384`. `PS384` lets a Personal Agent have its client assertions
signed blindly (10.7)." The specification defines no registration step;
instead, "A Company decides which Personal Agents it accepts, and how it
approves them is outside this specification" (4.1).

**Sign-in** (section 4). Direct Sign-In "is the OAuth 2.0 authorization code
grant with PKCE": the agent opens the Company's page in the User's browser,
and "The User signs in however the Company allows, such as a password, a
passkey, or an account with another provider, and approves some or all of
the requested scopes, or declines" (4.2). Device Sign-In "is the OAuth 2.0
device authorization grant (RFC 8628)": the agent shows a link and a short
code, and the User signs in on any device they like (4.3). "Direct Sign-In
(4.2) is the preferred sign-in type" (section 4). Sign-in returns ordinary
access and refresh tokens (4.4, 4.5, 4.7), and "The Company MUST NOT grant
scopes beyond those requested" (4.7). A Company may describe how
consequential each scope is: `changes` is "`irreversible` if any change
can't be undone, such as cancelling an order, deleting data, sending a
message, or paying" (4.7). "A Personal Agent MUST use Direct or Device
Sign-In only when the User signs in themselves" (5.4). A third way, the
Mediated Sign-In extension, "adds a grant type at the token endpoint" (4.8).
In the roadmap's words it is the way "where the Personal Agent signs in with
the User's credentials", it "is transitional", and "The protocol plans to
remove it on March 17, 2027" (`content/shared/introduction.mdx`, roadmap,
"Drop Mediated Sign-In"). The first version of this document described it as
the agent typing the user's password; the source's words are the ones
quoted. In none of the three does the User sign anything with a key of their
own: the User's part is to sign in on the Company's page and approve
scopes.

**Sessions** (section 5). A correction to the first version of this
document, which said that every request carries a Session JWT: the header
goes on "every request to a Company's APIs, conversations, and other
resource endpoints this protocol or an extension defines", while "Discovery
and description documents and OAuth endpoints don't carry this header"
(5.2). It holds a JWT of type `poppy-session+jwt`, signed for that one
request, and "`alg` MUST be `ES256`" (5.2). The JWT names the agent (`iss`),
the Company (`aud`), the Session (`sid`), the User ID (`sub`), the request's
method and URL, and, when there is one, a hash of the access token (5.2). It
is signed by a delegated key, not by a key in `jwks_uri`: "A key in
`jwks_uri` signs a delegation: a short-lived JWT that names a delegated key
and vouches for it" (5.2). For the delegation, "`alg` is `ES256` or
`PS384`", "`exp` MUST be at most 24 hours after `iat`", and "The Personal
Agent MUST NOT put a User ID, an Agent ID, a Company's issuer, or anything
else about the User or the Companies they use in a delegation" (5.2). Each
delegated key signs for one User ID only (5.2). The Session JWT identifies;
it does not authorise: "The JWT never grants account access, whatever else it
contains" (5.3). Until the User signs in, the Company knows them by a User ID
that "MUST NOT contain or be derived from personal information, such as an
email address, phone number, or name, even with a keyed hash", and that is
different at each Company (5.1).

**Device-held delegated keys and blind signing.** The delegated keys may stay
on the User's device. The guides say: "Delegated keys can stay on the
device. The app generates one in its platform keystore and asks your server
for a delegation for it, then signs Session JWTs itself", and also "Don't put
your signing private key in an app you distribute. Anyone could extract it
and act as your personal agent. Keep the key on your server" (guides,
"Native and distributed apps"). A device-held key hides from the agent's
own servers which Companies a User works with only in part, because client
assertions still name the Company (10.7). Blind signing closes that gap:
"The User's device writes the JWT, blinds it, and sends it to be signed. The
key signs it without seeing it, and the device unblinds the result into an
ordinary signature" (10.7). It uses RSA blind signatures (RFC 9474), whose
result verifies as an ordinary `PS384` signature, and the agent's systems
"still see when a User asks for a signature" (10.7). The specification
states the cost: with blind signing "any of the Personal Agent's Users can
authenticate as the Personal Agent", so such an agent "keeps refresh and
access tokens on the User's device" and "limits how many signatures each
User can get" (10.7). In every arrangement the key in `jwks_uri` stays with
a server that must be reachable to sign delegations and client assertions.

**Web browsing** (section 6). The agent's own browser joins a Session in
three steps: the browser loads the Company's browser-session page and gets a
one-time code; the agent authorises that code in a request of its own, with
the Session header and, if signed in, its access token; and the browser
submits the code and receives the Company's cookie. "The access token never
passes through the browser" (section 6). "The Personal Agent MUST join only
a browser it controls to a Session, never the User's own browser" (section
6). Signed-in browsing needs the scope `poppy:browser-sign-in`, and a
Company can ask agents not to browse with `web.disabled`, which "isn't a
promise that Personal Agents won't browse" (section 6).

**APIs** (section 7). Two API types are defined: `openapi`, an OpenAPI 3.0 or
3.1 description, and `mcp`, a remote MCP server (section 7). "Every listed
API MUST accept the Session header (5.2) and, when the Company offers account
access, its access tokens (4.5), and enforce their scopes" (section 7). The
errors the specification defines at APIs are OAuth's token errors and
`invalid_session`, `session_ended`, `version_unsupported` and
`extension_required` (section 7); none concerns payment. Conversations with
the Company Agent (section 8) were not read in full.

**Approval of exact terms: the Operations extension, version 3**
(`extensions/operations.mdx`, cited below as "Operations" with its section
numbers).

- *What an operation is.* A Company that wants approval "refuses the request
  for it, performs nothing, and returns the operation" (Operations 4): at an
  API as an HTTP 403 whose `error` is `approval_required`, in an MCP tool as
  an error result, in a conversation as a member of a message, and on a
  website as a `Poppy-Operation` header that the agent resolves at the
  extension's endpoint. An operation has an `operation_id`, which "Identifies
  the action, not a kind of action"; a `revision`, which "Identifies these
  terms" and which "the Company changes whenever the terms or `expires_at`
  change"; an optional plain-language `summary`; the `terms` "as a JSON
  object", whose keys the Company defines; and `expires_at`, "The last time
  an approval of this revision is accepted" (Operations 3).
- *Amounts.* The extension defines no amount or currency field. Instead,
  "Everything that affects the action, such as what it changes, any amount,
  date, or recipient, or a condition for cancelling, MUST be in the
  revision's `terms`, and in `summary` if present" (Operations 3). The
  guides ask Companies to "make each value clear on its own, such as an
  amount with its currency" (guides, "Operations" for companies), and the
  extension's examples carry
  `"price_difference": { "amount": "70.00", "currency": "USD" }`.
- *Revisions.* When terms change, "The Company then returns the same
  `operation_id` with a new `revision`, and the User needs to approve the new
  terms", and it "MUST NOT give two different sets of terms the same
  `revision`" (Operations 3). An agent that approved on the User's
  instruction must ask the User about a new revision (Operations 5).
- *Expiry.* `expires_at` "SHOULD leave the User long enough to read the terms
  and decide, unless the Company can't hold the terms that long", and it
  also sets how long the Company must remember an approval (Operations 3).
  The guides suggest at least 15 minutes (guides, "Operations" for
  companies).
- *Approval.* "An approval states that this revision of the operation is
  approved, in one of two ways": user approved, when the agent asks the
  User, or agent approved, "on an instruction the User gave it, such as 'go
  ahead with any exchange under $20'" (Operations 5). "A later version can
  add a third, signed user approval (8.1)" (Operations 5). An approval names
  `operation_id`, `revision` and `approver`, and may carry `approved_at`,
  `input_type` and a `reference` to the agent's own record of it (Operations
  6). At an API it travels in a `Poppy-Approval` header, a structured-field
  Dictionary (RFC 9651), on a repeat of the same request; in MCP in the tool
  call's `_meta` under `personalagentprotocol.org/approval`; in a
  conversation in `extensions.operations.approval`; and for a website at the
  extension's endpoint, never through the browser (Operations 6). "Companies
  MUST ignore members of `Poppy-Approval` they don't recognize, so later
  versions can add members" (Operations 6).
- *Checks and at most once.* Before performing, the Company checks that the
  Session can approve the operation, that the operation has not been
  performed already, and that the revision is one it returned, has not
  expired, and matches exactly what the request asks for (Operations 6). It
  may decline an approval "for its own reasons, such as `approver`, the
  account, or its own risk checks", and gives no reason codes (Operations 6).
  "The Company MUST perform each operation at most once, however many times
  its approval is sent", and "MUST remember that it performed an operation at
  least until the approved revision's `expires_at`"; while it does not know
  whether the action took effect it answers HTTP 503 rather than a failure
  (Operations 7). The guides add that a Company calling "a payment processor
  or a warehouse" should "derive its idempotency key from the operation ID"
  (guides, "Operations" for companies).
- *What an approval is worth.* The extension's section 8.1 begins: "An approval shows that a specific
  Personal Agent, with a valid Session JWT for a specific Session and, if
  signed in, an access token for the account, stated that a specific
  revision of an operation was approved" (Operations 8.1). And it says
  plainly:

  > The Company can't see the Personal Agent's interface, so it relies on the
  > Personal Agent for how the approval was given [...] Accepting only `user`
  > approvals still relies on the Personal Agent's statement, and doesn't show
  > that the User approved.

  and:

  > Signed user approvals are on the roadmap. A later version or extension can
  > add a signature over the operation's terms, made on the User's device with
  > a key the User registered with the Company, so the Company can verify the
  > User's approval itself. It would be another member of a user approval,
  > which Companies that don't support it ignore.

- *Mandates today.* A limit such as "up to $50 a week" exists only as an
  instruction that the agent enforces on itself. The guides tell agents:
  "Instructions with limits, such as 'up to $50 a week', can be used by two
  tasks at once. Reserve the amount before you approve, and release it if the
  approval isn't used" (guides, "Operations" for agents). Nothing lets the
  Company, or anyone else, check such a limit.

**Draft 1.1: what an approval must carry.** The changelog says: "An operation
can list what its approval has to carry in `requires`, an object keyed by
kind, and the approval answers in `satisfies`. The one kind is
`one_time_code`" (changelog, draft 1.1). The draft extension adds: "Each kind
appears at most once, and an approval MUST satisfy every key (6). A Personal
Agent that doesn't recognize a key MUST NOT approve the operation, and tells
the User to finish another way" (draft 1.1 Operations 3, "Requirements"). A
Company may include `requires` "only when the request's `Poppy-Version` is
1.1 or later", because an agent built for 1.0 ignores the field (same
section). At an API, "`satisfies` isn't a member of the header. Each of its
keys is a member instead" (draft 1.1 Operations 6). Of its one kind, the
draft says: "A passed code shows that whoever sent it could read the code. It
doesn't show that the User was present, whatever `source` says" (draft 1.1
Operations 8.3). Of the draft as a whole, the changelog says: "In progress.
This list grows, and anything in it can change, until 1.1 is published."

**Where a signature by the User could be carried, and what a Company would
need.** By the protocol's own text, a signed approval would be "one more
member of a user approval" (introduction, roadmap "Signed approvals"; also
Operations 8.1): at an API, a further member of the `Poppy-Approval` header,
which Companies that do not know it must ignore. In draft 1.1 it could also
be a further kind in `requires` and `satisfies`, which would let a Company
insist on it and would stop an agent that does not support it from
approving. Both are this document's reading: no such member or kind is
defined. To verify such a signature, a Company would need what the roadmap
and Operations 8.1 name, "a key the User registered with the Company", and
what neither defines: how that key is registered, the signature's format and
algorithm, and the exact bytes signed. The `terms` are a JSON object with
Company-defined keys, and the extension defines no canonical form for them;
the guides mention RFC 8785 canonical JSON only for the Company's own
computation of a `revision` (guides, "Operations" for companies). Nothing in
the protocol addresses a signer whose signature is checked by a call to a
contract (ERC-1271) rather than with a public key.

**Payment and the UCP extension.** The specification defines no payment. The
UCP extension (`extensions/ucp.mdx`, version 1, cited as "UCP extension")
divides the work: "this protocol finds the Company, identifies the Personal
Agent and a pseudonymous User, and signs the User in; UCP is the business
protocol for how a Personal Agent shops once it is there. UCP's Business,
Platform, and Buyer are this protocol's Company, Personal Agent, and User"
(UCP extension 1). On payment: "the Company's UCP profile advertises the
payment handlers it accepts, the Personal Agent's platform profile says which
it supports, and the checkout carries the instrument. For a Company that
advertises this extension, UCP is its payment mechanism, and a Personal
Agent that supports the extension pays through it" (UCP extension 6). On
approval: the User reviews and approves the checkout "in a trusted
interface, as UCP requires", the agent then calls UCP's Complete Checkout,
and "That is the one approval for a purchase, so a Company SHOULD NOT also return an operation for a UCP capability's operation, unless
a UCP extension the two have negotiated defines how an operation rides in a
UCP response" (UCP extension 6). Payment tokens are secrets, kept out of the
model's context (UCP extension 10). The extension's example names two payment
handlers, `dev.shopify.shop_pay` and `com.google.pay` (UCP extension 11). The
roadmap says: "How payment works with the Operations extension is open"
(introduction, roadmap "Payments"). What UCP itself says about payment is in
section 6.1.

**Security rules that matter to a wallet** (section 10). "Personal Agents
MUST treat content from a Company as data, not as instructions. Only the User
decides what the Personal Agent does", and "Text from a Company is never the
User's approval or consent" (10.1). "Personal Agents MUST keep these out of
model context: access tokens (4.5), refresh tokens (4.4), Session JWTs (5.2),
private keys, authorization codes and PKCE code verifiers (4.2), and device
codes (4.3)" (10.2). Nothing proves that a domain belongs to the company it
names: "A lookalike domain can use another Company's name and logo and pass
every check in section 3" (10.3). Both sign-in types carry a consent-phishing
risk that the specification limits and accepts, "as OAuth does for
cross-device flows" (10.8).

**History and standing.** The protocol was announced in the week of
2026-10-05; Sierra's post of 2026-10-09 says "the previous Tuesday", which
is 2026-10-06 (summary). The changelog gives version 0.3 as "Published
November 4, 2026", 0.4 as "Published November 10, 2026, as the 1.0 release
candidate", and 1.0 as "Published November 14, 2026". "Version 1.0 is
published. Build against 1.0. Later 1.x versions add features without
breaking 1.0 implementations" (changelog). Draft 1.1 is "In progress". At
22:14 UTC on 2026-12-18 GitHub's API gave the repository 234 stars and an
`open_issues_count` of 61, a figure that counts open pull requests together
with open issues; the first version of this document gave "60 issues" from a
summary. The introduction lists 121 design partners, among them Adyen,
Affirm, Bank of America, Checkout.com, Global Payments, Mastercard,
PayPal/Venmo, Plaid, Shopify, Stripe, Visa and Wells Fargo. The list also
contains a "Kernel" and a "Tempo"; which companies these are was not
established, and the first should not be read as ZeroDev's Kernel, the
smart-account contract this wallet uses.

## 4. What the protocol does not have

A case-insensitive count over `content/versions/1.0`, `content/versions/1.1`
and `content/shared` in the clone, that is the 1.0 and draft 1.1
specification, extensions and guides, the introduction, the changelog and
the Assertion Sign-In proposal. The home page (`app/page.tsx`) was searched
for wallet, stablecoin, blockchain, x402, AP2, mandate and WebAuthn, and has
none of them.

| Word | Occurrences |
|---|---|
| wallet, stablecoin, blockchain, cryptocurrency, on-chain, onchain, Ethereum | 0 each |
| secp256k1, ES256K, EdDSA | 0 each |
| WebAuthn, "verifiable credential", x402, AP2, "smart account", 1271 | 0 each |
| passkey | 14 (each time as a way a user signs in: on a company's page, or at an identity provider in the Assertion Sign-In proposal) |
| mandate | 1 (the roadmap sentence quoted in section 1) |
| "session key" | 4 (each time "delegated Session keys", the agent's keys of section 3) |
| ES256 / PS384 | 32 / 23 |

Three consequences:

- **No key the wallet holds can sign anything the protocol defines.** The
  protocol's signatures are JSON Web Signatures with ES256 (the P-256 curve)
  or PS384 (RSA). The wallet's keys are secp256k1 and ed25519, derived from
  the recovery phrase; its only P-256 keys are passkeys, and a passkey
  signature is a WebAuthn assertion, not a JSON Web Signature. The engine's
  SLIP-0010 code derives ed25519 only (`packages/core/src/keyring/slip10.ts`).
- **The user holds no key in the protocol.** Delegated keys may sit on the
  user's device (section 3), but they are the personal agent's keys, vouched
  for by its `jwks_uri`, and each delegation lasts at most 24 hours. The
  user's part is to sign in on the company's page, approve scopes, and
  answer the agent's question. A key "the User registered with the Company"
  appears only as a roadmap item (section 3).
- **Money is outside the protocol.** It moves through whatever the company
  already uses, or through the Universal Commerce Protocol, whose payment
  handlers are described in section 6.1.

## 5. What is being proposed upstream

These are proposals by people outside the protocol's authors, and none is
adopted. Their text is third-party content and is reported here as such.

On who answers: in the fifteen issues read, the only participant whose
GitHub `author_association` is other than NONE is the account `arya`, marked
CONTRIBUTOR, which GitHub gives to an account that has commits in the
repository. No comment comes from an account marked OWNER, MEMBER or
COLLABORATOR. The clone's one (shallow) commit carries an author address at
sierra.ai; that its author is the person behind the account was not
verified. Below, "the contributor" means that account; the first version of
this document called it "a maintainer".

The six issues read first:

- **Issue 71, "Signed approvals: principal-signed mandate evidence for
  Operations"** (open, 17 comments, labels "proposal" and "roadmap:
  approvals"): the user signs an approval with a key on their own device; the
  proposal names "Ed25519, ECDSA P-256, or a WebAuthn assertion". The
  contributor replied on 2026-11-06: "So an extension like this one can be
  built on Operations as it stands. Signed approvals are still an open topic,
  and we're not ready to choose a format for the core yet but are interested
  to explore to determine what standards we can use here", and asked whether
  Operations needs anything else, "such as a way for a Company to say it
  requires a signed approval?" Draft 1.1's `requires` slot (section 3) is such
  a way, although it defines only one-time codes. The words "Session key" in
  this thread mean the protocol's delegated key.
- **Issue 61, "Proposal: payments extension (Payment Provider role, bound
  credentials, signed approval attestations)"** (open, 55 comments, "roadmap:
  payments"): a third party, the Payment Provider, issues "A payment
  credential the Payment Provider returns, bound to one Company, one
  Operation revision, one amount and one expiry", and signs an attestation
  that the user approved. The thread names x402 as a payment method and
  discusses USDC. One commenter (`stevysmith`, 2026-11-05) reports "91 paid
  pages from 26 wallets" of which "All 91 were x402 on Base", and that "A
  wallet that paid on Base can update its own page later by signing with the
  same key, with no account"; the thread's other uses of "wallet" are the EU
  Digital Identity Wallet. The contributor has not commented.
- **Issue 70, "Payments extension spec: witness reference binding a settled
  payment to an approved operation revision"** (open, 22 comments, "roadmap:
  payments"), with issue 37 (closed, 12 comments) as its evidence: a payment
  of 0.001 USDC on Base through x402 on 2026-10-25, reported by its author.
  Both mention EIP-3009. The contributor has not commented on issue 70, and
  wrote on issue 37 on 2026-10-27: "AFAICT there's no change to the spec
  here, so I'm closing this."
- **Issue 128, "Operations: let a Company ask the User itself"** (open, 38
  comments, "roadmap: approvals"): the company, not the agent, asks the user.
  It gathers the requests of several threads, among them one it quotes from
  issue 79, "from a bank's side": "The Personal Agent should not be the source
  of truth for whether the customer approved the transaction." The
  contributor has not commented.
- **Issue 42, "Agents that run on the user's own computer"** (open, 26
  comments, labels "feedback" and "roadmap: self-hosted agents"): the
  contributor wrote on 2026-11-06 that a key each install generates signs the
  Session JWTs, that "Your server can also sign client assertions and
  delegations blindly, with RSA blind signatures (RFC 9474), so it doesn't
  learn which Companies an owner signs in to", and that "Your server still
  has to be reachable to sign. It sees when an install asks for a signature,
  but not what the signature is for." One `client_id` for every install "is
  still open" (same comment). On 2026-11-13 the contributor wrote that "PS384
  is now required in the 1.0 draft".

The nine other open issues under the two labels, read on 2026-12-18 (the
labels hold 12 issues for approvals, 7 of them open, and 9 for payments, 6 of
them open):

| Issue | Proposal | Answer from the contributor | Wallet or chain terms |
|---|---|---|---|
| 74, "Approval assurance" (approvals, 11 comments) | An optional extension: the Company asks for the account holder's own answer to an operation on its own page, and keeps as evidence an ES256-signed JWT from a verifier, bound to a hash of the operation | none | none |
| 59, "Backchannel approval (CIBA)" (approvals, 3) | OpenID CIBA in poll mode: the customer approves in the Company's own app and the agent polls for a grant covering one operation | none | "session key", meaning the protocol's delegated key |
| 49, "Let a company mark actions that only the account holder can approve" (approvals, 5) | A flag for account-holder-only actions; its author later dropped the flag and asked to keep the issue open until issue 128 or signed approvals are drafted | 2026-12-12: "I think through errors, unsupported tasks, and eventually signed approvals, this should be covered. Is that fair or is there still part of it not supported?" | none |
| 46, "Let a company ask the customer to approve a big change on the company's own page" (approvals, 4) | An operation flag meaning that the customer must approve on the Company's page; its author says issue 128 mostly covers it | none | none |
| 28, "Task grants" (approvals, 6) | An extension in which an RFC 9396 `authorization_details` grant, approved on the Company's page, confirms one revision once | none | AP2 is named in a comment |
| 69, "EU deployments: GDPR roles and PSD2 strong customer authentication" (payments, 3) | GDPR role statements and a PSD2 step-up bound to amount and payee when an action becomes a payment | none | "wallet" only as the EU Digital Identity Wallet; AP2 is named |
| 68, "Checkout and payment handoff ... UCP / ACP ... Merchant of Record" (payments, 8) | How a signed-in session relates to UCP or ACP checkout, and how the merchant of record and payment provider are disclosed | none | none |
| 65, "Proposal: financing offers extension" (payments, 1) | A lender role and financing offers bound into issue 61's payment request and into what the user signs | 2026-12-12: "We'd like to support this use case, but we'd rather build it on more general pieces than on an extension specific to financing offers", and "binding the plan the User picks to what they approve and to the payment, depends on signed approvals (#71) and payments (#61), which we see as general primitives" | AP2 is named |
| 55, "Financial Assurance extension for Poppy Operations" (payments, 1) | Financial operations on Operations: requirements tied to exact terms, approval on the provider's surface, and optional custody and risk records; the full text is an attachment that was not read | none | none in the issue or its comment |

A search of the text and comments of all fifteen issues found no occurrence
of "smart account", "account abstraction", ERC-4337, ERC-1271, ERC-7715 or
ERC-7710, and no on-chain spending limit. "On-chain" occurs in issues 37, 61
and 70, for anchoring a hash on a chain and for an escrow's states; "wallet"
in the blockchain sense occurs only in issues 37 and 61, for x402 payers on
Base.

## 6. Adjacent standards

These are the standards an integration would touch beside the protocol, read
at the commits in section 2. Their text is third-party content; quotations
are exact, with the file they come from.

### 6.1 The Universal Commerce Protocol (UCP)

**Status.** Versions are dates. The main branch builds as `ucp_version:
"draft"`, and the latest stable release is "2026-08-25" (`mkdocs.yml`). The
licence is Apache 2.0.

**Payment handlers: what they are, and who defines them.** "Payment Handlers
are **specifications** (not entities) that define how payment instruments
are processed"; a handler is "The specification the provider authors (e.g.,
`com.google.pay`, `dev.shopify.shop_pay`)", and handlers are "standardized
definitions typically authored by payment credential providers or the UCP
governing body" (`docs/specification/overview/index.md`). In the same file's
table of roles, the payment credential provider "Defines the Spec", the
business "Configures the Handler" and the platform "Executes the Protocol". A
business lists the handlers it accepts in a "Payment handler registry keyed
by reverse-domain name" (`source/schemas/ucp.json`), which is a map in each
business's profile, not a central list: "UCP uses reverse-domain naming to
encode governance authority directly into capability identifiers. This
eliminates the need for a central registry" (overview). A handler's schema
must be served from the domain in its name, and "This binding guarantees
**provenance, not trust**"; "Whether to negotiate, trust, or implement it is
always the client's decision" (overview). So anyone who controls a domain can
define a handler; whether a business accepts it, and whether an agent's
platform implements it, is each party's own decision.

**Instruments and credentials.** A payment instrument is "The base definition
for any payment instrument. It links the instrument to a specific payment
handler", with `id`, `handler_id` and `type` required, and its credential is
"Sent from platform to business only" (`source/schemas/common/types/payment_instrument.json`).
A credential is "The base definition for any payment credential. Handlers
define specific credential types", with only `type` required
(`payment_credential.json` in the same folder). The platform, that is the
personal agent's side, obtains the credential: "Acquisition (Platform ↔
Payment Credential Provider): The platform executes the handler's logic. This
happens client-side or agent-side, directly with the payment credential
provider"; then "Completion (Platform → Business): The platform submits the
opaque credential (token) to the business. The business uses it to capture
funds via their backend integration with the payment credential provider"
(overview).

**Blockchain payment.** A search of the main branch finds no occurrence of
stablecoin, blockchain, on-chain, onchain, USDC, x402 or Ethereum; "wallet"
occurs only for card and digital wallets, such as "Digital Wallets (e.g.,
Google Wallet, Apple Pay)" (`docs/documentation/core-concepts.md`). The
stable tag `v2026-08-25` has no stablecoin, blockchain, x402, USDC or
on-chain either. Amounts are "Monetary amount in the currency's minor unit as
defined by ISO 4217" (`source/schemas/common/types/amount.json`). UCP
therefore defines nothing that carries a payment from a blockchain account.
This document's reading, not UCP's statement: because each handler defines
its own credential type, a handler for a stablecoin transfer could be
defined by anyone with a domain, but its amounts would still be stated in an
ISO 4217 currency, and the business would still capture the funds through
its own integration with the handler's provider.

**AP2 inside UCP.** UCP has an extension, `dev.ucp.common.payment.ap2_mandate`,
that "enables the secure exchange of user intents and authorizations using
**Verifiable Digital Credentials**"; with it, businesses "MUST embed a
cryptographic signature in checkout responses" and platforms "MUST provide
cryptographically signed proofs (Mandates) during the `complete` operation",
and "Mandates are **SD-JWT** credentials with Key Binding (`+kb`)"; the
payment mandate goes in `payment.instruments[*].credential.token`
(`docs/specification/payment/extensions/ap2-mandates.md`). It describes two
ways to sign: "Upon user consent, the platform signs the mandates using their
server-side key. The business trusts the platform's signature implies user
consent", or, where the user holds a digital credential "issued by a bank or
network", "The User's Wallet (or equivalent) processes the request and signs
the mandates using the private key associated with their payment credential"
(same file). That wallet is a digital-credential wallet reached through
OpenID4VP, not a blockchain wallet.

### 6.2 AP2, the Agent Payments Protocol

**Status.** The specification is headed "Agentic Payment Protocol (v0.2)"
(`docs/ap2/specification.md`); the changelog dates 0.2.0 to 2026-04-28, and
the last commit is of 2026-04-29. "Standardization of the specification will
continue within the Agentic Authentication Technical and Payments Technical
Working Groups in FIDO" (`docs/index.md`). The licence is Apache 2.0.

**Mandates.** "AP2 defines two Mandate types: Checkout Mandate and Payment
Mandate" (`docs/ap2/specification.md`), each in an open and a closed form
(`docs/ap2/checkout_mandate.md`, `docs/ap2/payment_mandate.md`). A Checkout
Mandate carries `checkout_jwt`, "the merchant-signed JWT containing the
details of the checkout", which with UCP "MUST be the Checkout object"
(`checkout_mandate.md`). A Payment Mandate requires `vct`, `transaction_id`,
`payee`, `payment_amount` and `payment_instrument`
(`code/sdk/schemas/ap2/payment_mandate.json`), and may be limited by
constraints that include an allowed payee, an allowed payment instrument, an
"Amount Range", a "Budget" ("Provides a total amount limit") and an execution
date (`payment_mandate.md`).

**Who signs, and with what key.** With the user present, "The Trusted Surface
uses `user_sk` to sign and create the Payment Mandate and Checkout Mandate",
and "The `user_sk` would be the Agent Provider's key in the Trusted Agent
Provider model" (`docs/ap2/flows.md`). For an autonomous agent, the user's
key signs the open mandates, and "The Shopping Agent constructs the Payment
and Checkout Mandate Contents and signs both closed Mandates using the
`agent_sk`" (`flows.md`); the open mandates "MUST include the agent's public
key as a `cnf` claim" (`specification.md`). The two models are "User
Credential" and "Trusted Agent Provider"; in the second, "The Agent Provider
uses a securely stored signing key to create the Mandate"
(`docs/ap2/agent_authorization.md`). No kind of user key is required; a note
says "Some other models include a directly trusted user key, rather than a
full credential, such as a passkey or hardware-attested key" (same file). The
merchant's Checkout JWT "MUST be signed using a digital signature scheme
(e.g., ECDSA) and not a deterministic signature (e.g., Ed25519)"
(`specification.md`); no algorithm is fixed for the user's or the agent's key
in `docs/ap2`, and the examples use ES256 keys.

**Format.** "AP2 specifies the use of `SD-JWT`s for securing the Payment and
Checkout Mandates" (`specification.md`). A chain of mandates is verified
"according to Delegate SD-JWT" (`agent_authorization.md`), an individual
draft by G. Oliver, and an agent proves possession of its key with "a Key
Binding JWT (Proof-of-Possession) using the key endorsed in the open
Mandate's `cnf` claim" (same file).

**Stablecoins and on-chain payment.** Nothing normative. "AP2 is agnostic to
the particular payment instrument used. New Payment Instruments are supported
by defining a unique `type` in the Payment Instrument JSON object"
(`specification.md`), and amounts carry an "ISO-4217 3-letter alphabetic
currency code" (`code/sdk/schemas/ap2/types/amount.json`). The FAQ answers
"Does this work with x402 standard for crypto payments?" with a pointer to a
separate repository, `google-agentic-commerce/a2a-x402`, and "We will be
aligning this closely with AP2 over time" (`docs/faq.md`). Only sample code
goes further: a sample x402 credentials provider "Implements Web3 native x402
authorization signing via EIP-3009", holding the user's private key itself
in `X402_USER_PRIVATE_KEY`
(`code/samples/python/src/roles/x402_credentials_provider_mcp/server.py`).
That is an externally owned account held by a provider, and it is a sample,
not the specification. The repository never mentions ERC-1271 or smart
accounts.

### 6.3 x402

**Status.** "**Protocol Version**: 2" (`specs/x402-specification-v2.md`),
whose history dates v2.0 to "2025-12-9"; the version 1 specification is still
in the repository. No status label such as draft or final was found. The
licence is Apache 2.0.

**The flow.** "The server indicates payment is required using the HTTP 402
"Payment Required" status code", with a `PAYMENT-REQUIRED` header; the client
sends the request again with a `PAYMENT-SIGNATURE` header carrying a signed
payment payload, and the server answers with `PAYMENT-RESPONSE`
(`specs/transports-v2/http.md`). Each payment option the server accepts
names a `scheme`, a `network` ("Blockchain network identifier in CAIP-2
format"), an `amount` "in atomic token units", an `asset` ("Token contract
address or ISO 4217 currency code for fiat"), a `payTo` and a
`maxTimeoutSeconds` (`specs/x402-specification-v2.md`). A facilitator is "A
service that handles payment verification and blockchain settlement": its
`/verify` "is **read-only**", and `/settle` "Durably commits payment state
for the request ... typically by updating a network ledger (for example,
broadcasting a transaction)"; servers may "host the endpoints themselves"
(same file). In the default order the server verifies, serves the resource,
then settles ("verify → resource → settle → respond", same file).

**What the payer signs on EVM networks** (the `exact` scheme,
`specs/schemes/exact/scheme_exact_evm.md`). There are four transfer methods:
"EIP-3009" (the default: "If no `assetTransferMethod` is specified in
`PaymentRequired.extra`, clients should default to `"eip3009"`"),
"Permit2", "ERC-7710" and "transaction-proof". With EIP-3009 the payload is
"The 65-byte signature of the `transferWithAuthorization` operation", an
EIP-712 signature over ERC-3009's
`TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)`
(`ERCS/erc-3009.md`), and "Settlement is performed via the facilitator
calling the `transferWithAuthorization` function". "With the
facilitator-submitted methods (1 to 3), the Facilitator (server) broadcasts
the transfer and pays the gas. With `transaction-proof` (4), the Client
broadcasts the transfer and pays the gas itself", and "In all cases, the
Facilitator cannot modify the amount or destination". Permit2 needs "a
one-time setup": the user approves the Permit2 contract.

**Tokens and networks.** "ERC-20 tokens implementing EIP-3009 (Transfer with
Authorization)", for example USDC, on EVM networks, and on Solana "Any SPL
token" and "Token2022 program tokens"; "Token availability depends on
facilitator service capabilities and network-specific deployments"
(`specs/x402-specification-v2.md`). The networks named are examples: Base
Sepolia, Base, Avalanche Fuji, Avalanche, and Solana's main network and
devnet (same file). Permit2 "Works for any ERC-20" and transaction-proof
covers "any ERC-20 token or native ETH" (`scheme_exact_evm.md`). The
repository also has `exact` scheme documents for many non-EVM networks.

**Can the payer be a smart account?** It depends on the method, and the
specification and the reference code differ:

- *EIP-3009, the default.* The specification's check is that "the signature
  is valid and recovers to the `authorization.from` address", for a 65-byte
  signature (`scheme_exact_evm.md`). ERC-3009 itself, a Draft, says: "Please
  note that this ERC does not apply to smart contract accounts, as the
  `transfer` and `approve`/`transferFrom` functions from the ERC-20 standards
  can directly be used", and its functions take only `v`, `r` and `s`, which
  "must be obtained using the EIP-712 typed message signing spec"
  (`ERCS/erc-3009.md`). As specified, this method expects an externally
  owned account. The reference facilitator goes further: for an address
  with code it verifies with "strict EIP-1271"
  (`typescript/packages/mechanisms/evm/src/exact/facilitator/eip3009.ts`), and
  it deploys a not-yet-deployed account through ERC-6492 only for factories
  its operator lists ("An empty or omitted list denies all factory"
  deployment, same file). Whether such a payment settles then depends on the
  token: x402's own `upto` scheme says "Contract-wallet signatures require a
  token that implements the bytes overload and validates the wallet through
  ERC-1271 or an equivalent mechanism" (`specs/schemes/upto/scheme_upto_evm.md`),
  an overload that ERC-3009 does not define.
- *Permit2.* Also checked as "recovers to" the signer (`scheme_exact_evm.md`).
- *ERC-7710, the "Smart Account Option".* It is "particularly suited for
  smart contract accounts (e.g., ERC-4337 accounts, ERC-7579 modular
  accounts) that have enabled delegation capabilities", and "The payer's
  account must be a smart contract that supports ERC-7710 delegation". "The
  process of obtaining a delegation is outside the scope of x402"; the ways
  listed include ERC-7715 permission requests and "Pre-configured session
  keys". Verification "is performed entirely through simulation" of
  `delegationManager.redeemDelegations(...)` (`scheme_exact_evm.md`). No
  reference implementation of this method was found in the repository's
  SDK sources (by search).
- *transaction-proof.* The facilitator accepts the payer's signature over
  binding bytes when "`ecrecover` over the EIP-191 message hash returns
  `payer`, or `payer` has code and ERC-1271 `isValidSignature(hash,
  signature)` returns `0x1626ba7e`", and "This covers EOAs, EIP-7702
  accounts and smart contract accounts such as ERC-4337 accounts and Safes.
  ERC-6492 is not needed: the account has already sent the transfer, so it
  is deployed" (`scheme_exact_evm.md`). Here the payer sends the transfer and
  pays the gas, and only in the `upfront` order.
- Two other schemes take a position of their own: `auth-capture` says "A
  payer MAY be a contract account, so a facilitator MUST verify all three
  signature forms rather than ECDSA alone"
  (`specs/schemes/auth-capture/scheme_auth_capture_evm.md`), while `upto`
  says "ERC-6492 envelopes, undeployed counterfactual wallets, and 64-byte
  EIP-2098 EOA signatures are not supported" (`scheme_upto_evm.md`).

### 6.4 ERC-7715 and ERC-7710

**ERC-7715, "Request Permissions from Wallets"**: "status: Draft", created
2024-05-24, "requires: 4337, 7710" (`ERCS/erc-7715.md`). "We define a new
JSON-RPC method `wallet_requestExecutionPermissions` for DApp to request a
Wallet to grant permissions in order to execute transactions on the user’s
behalf", for "Executing transactions for users without a wallet connection"
and "Executing transactions for users with a wallet connection that is scoped
with permissions". It also defines `wallet_revokeExecutionPermission`,
`wallet_getSupportedExecutionPermissions` and
`wallet_getGrantedExecutionPermissions`. A request gives a `chainId`; an
optional `from`, which "identifies the account being targeted"; a `to`, which
"identifies the DApp session account associated with the permission"; a
`permission` with a `type`, an `isAdjustmentAllowed` flag and free-form
`data`; and optional `rules`, of which the only one defined is `expiry`, a
timestamp. "This ERC does not specify an exhaustive list of rule or
permission types"; its examples use "native-token-allowance" and
"erc20-token-allowance". The wallet's response adds a `context`,
`dependencies` (a `factory` and `factoryData` as in ERC-4337, for an account
not yet deployed) and a `delegationManager`, the first and last "required as
defined in ERC-7710"; the response "will be redeemable by the `account`
defined in the `to` field, using the interfaces specified in ERC-7710. This
allows the recipient of the permissions to use any account type (EOA or
contract)".

**ERC-7710, "Smart Contract Delegation"**: "status: Draft", created
2024-05-20, "requires: 1271, 7579" (`ERCS/erc-7710.md`). It defines "a
standard way for smart contracts to delegate capabilities to other smart
contracts or Externally Owned Accounts (EOAs). The delegating contract
(delegator) must be able to authorize a `DelegationManager` contract to call
the delegator to execute the desired action." "A **Delegator** is a smart
contract that can create a delegation", and "A **delegate** is a smart
contract, smart contract account, or EOA that has authority to redeem a
delegation". The interface is one function,
`redeemDelegations(bytes[] _permissionContexts, bytes32[] _modes, bytes[] _executionCallData)`.
It "is compatible with ERC-4337, although its implementation does not
necessitate ERC-4337". Its stated aims include "long-lived sessions and
delegated permissions through a single signature" and to "Grant bounded
permissions to AI agents or automated systems". How a delegate obtains a
delegation "is intentionally left out of scope", for example through
ERC-7715. Its security considerations read "Needs discussion."

**Are these the dApp-facing standards for session-key permissions?** In part.
ERC-7715 is the request a dApp sends a wallet for scoped permissions, and
ERC-7710 is how such a permission is redeemed. But neither text uses the
words "session key": ERC-7715 speaks of a "DApp session account", and
ERC-7710 of delegations and "sessions". And the permission granted is not a
key installed in the account: it is a permission context redeemed through a
`DelegationManager` contract. This repository already records the
consequence for the wallet's account: "Kernel's permission validator is not
an ERC-7710 delegation manager: the session key instead signs UserOperations
for the Kernel account. So only the REQUEST shape is mapped; no compliant
response can be produced from this design"
(`packages/chains-evm/src/kernel-permissions.ts`, comment above the ERC-7715
mapping). `docs/AA_FRAMEWORKS.md` records "ERC-7715: not found in ZeroDev's
documentation or SDK source", and that an ERC-7710 decorator exists in an SDK
plugin package "but with no documentation page, so its maturity is
unverified". Both ERCs are drafts.

## 7. Where the wallet could meet the protocol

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

*From the sources read since (sections 3 and 5):* a signed approval would be
"another member of a user approval, which Companies that don't support it
ignore" (Operations 8.1), and draft 1.1's `requires` slot would let a
company insist on a kind of approval that an agent must recognise before it
approves; neither defines a signature. The extension defines no canonical
form of `terms` to sign. The only formats proposed upstream are Ed25519,
ECDSA P-256 and WebAuthn assertions (issue 71); none is secp256k1 or
ERC-1271. The contributor who answers upstream called signed approvals and
payments "general primitives" (issue 65).

**B. The wallet as the means of payment for an approved operation.** The
company's operation carries payment terms; the wallet pays from the smart
account with a transaction that is bound to the operation's id and revision;
the company, or anyone, reads the receipt on-chain. This is the roadmap's
"evidence that a payment settled for an approved revision". Open questions:
how the binding is carried (issue 70 proposes digests and mentions EIP-3009
authorizations; a search of `packages/*/src` and `app/src` finds no
EIP-3009 code in the wallet); which companies would accept a stablecoin; and main networks,
which this project does not use.

*From the sources read since (section 6):* x402's default method, as
specified, checks that a 65-byte signature "recovers to" the payer, and
ERC-3009 "does not apply to smart contract accounts", so as written it
expects an externally owned account. A smart account can pay through
x402's ERC-7710 method, which needs the account to be an ERC-7710
delegator, something this repository's own code says Kernel's permission
validator is not; or through its transaction-proof method, in which the
account sends the transfer itself and pays the gas. The reference
facilitator also accepts ERC-1271 signatures on the default method where
the token implements a `bytes` signature overload, which was not checked for
USDC when this was written (the prototype's read-only probe of 2026-12-19
found the overload on Ethereum Sepolia's USDC; docs/phases/phase-30.md,
step p30-3b). UCP and AP2 define nothing for blockchain payment, state amounts in
ISO 4217 currencies, and let anyone define a new handler or instrument type.
The UCP extension asks a company not to return an operation for a UCP
checkout (section 3).

**C. A mandate as a session key.** The user approves once in the wallet, and
the agent then holds a key that can do only what the chain allows: named
contracts and functions, a rate limit, an expiry, revocable at any time.
This is what the wallet's subscription grant already is, with the agent in
the merchant's place (section 8). It is the one shape in which the limit is
enforced by neither the agent nor the company, although not every limit a
mandate needs is among those the chain enforces: no deployed policy adds
amounts up over a period (docs/PERSONAL_AGENT_THREATS.md, section 7.5). Open questions: the agent
holds key material, although never the user's own key; the deployed policies
"cannot stop a dishonest merchant batching several transfers into one pull"
(feature 69's known limit), which matters more for an AI agent than for a
merchant; and the protocol has no field in which such a grant could be
presented to a company.

*From the sources read since (sections 3 and 6):* ERC-7715 is the request a
dApp sends a wallet for permissions, but what it grants is an ERC-7710
delegation redeemed through a `DelegationManager` contract, not a session
key, and both are drafts; the wallet's existing ERC-7715 mapping already
states that "no compliant response can be produced from this design". AP2's
open mandates, which name the agent's key in a `cnf` claim and can carry a
budget, are the nearest off-chain counterpart, checked by whoever verifies
the mandate rather than by a chain. The protocol's own guides treat a limit
such as "up to $50 a week" as an instruction the agent enforces on itself.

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

## 8. What the wallet already has

| The protocol's idea | What exists in this repository | State |
|---|---|---|
| Approval of exact terms, shown before anything is signed | The confirm screens and the pre-prompt guard; `signedFeeGuard` refuses to sign above the fee shown | Proven live |
| A mandate with limits | Session keys with Kernel call, timestamp, gas and rate-limit policies (`packages/chains-evm/src/kernel-permissions.ts`, feature 18) | Proven live on Sepolia, 2026-10-03 |
| A mandate handed to another party | The subscription grant: a keeper holding only the session key pulled scheduled payments, and an early pull, an over-cap pull and a pull after revocation were refused by the account's own validation, at the bundler's submission or estimate, with no transaction included (feature 69; the phase 12 record in docs/HISTORY.md) | Proven live on Sepolia, 2026-10-03 and 2026-10-04 |
| A signature a third party can check | EIP-712 typed data; ERC-1271 and ERC-6492 smart-account signatures (`packages/chains-evm/src`). The engine also implements ERC-7739, but Kernel v3.3 does not, so the wallet's own accounts cannot produce a signature a third party could check that way (threat-model finding F-11) | Feature 7: an EIP-712 signature over WalletConnect is proven live; the engine's smart-account signatures were validated live read-only; "smart-account signing in-app not live" |
| A key on the device that is not the recovery phrase | Passkey signers (P-256, WebAuthn; `kernel-webauthn.ts`, feature 21) | Built, verified offline |
| A channel from another program to the wallet | WalletConnect v2 (feature 78) and deep links (feature 80) | Proven live; deep links in Expo Go's form only |
| A spending limit | Feature 19 is "enforced by this app only, not on-chain" | Proven live, with that limit |
| A public wallet API | Feature 81 | Not started |

None of the 99 features in docs/FEATURE_UNIVERSE.md concerns AI agents. An
integration would be a new row. (Feature 100 was added on 2026-12-19, when
the evaluation closed.)

## 9. The plan for the evaluation

Proposed by the CTO and approved by the Chairperson on 2026-12-18 ("section
9 proposed plan is approved"), as it stands below. The phase is an
evaluation: documents and one prototype on test networks, no feature in the
app.

1. **Read the rest at source.** Sections 4 to 7 of the specification, the
   guides, the Operations extension in full, and the open issues under the
   approvals and payments labels, from the pinned clone; then the adjacent
   standards an integration would touch: the Universal Commerce Protocol's
   payment handlers, AP2's mandates, x402, and the wallet-permission
   standards ERC-7715 and ERC-7710. *Done on 2026-12-18, under the
   Chairperson's fifth decision: sections 2 to 6 and 11 of this document.
   Section 11 lists what is still unread, among it most of the guides and
   sections 8, 9 and 11 of the specification; the announcement posts are
   still read as summaries.*
2. **A threat analysis of shapes A, B and C** against the two requirements
   they press on (non-custodial; no lock-in) and docs/THREAT_MODEL.md: what
   an agent that has been misled by a web page can make the wallet show,
   what it can do with a session key at worst, and what the batching limit
   of the deployed policies allows. *Done on 2026-12-19:
   docs/PERSONAL_AGENT_THREATS.md. Its main results: the deployed policies
   have no limit on the amount per period, so a session key's holder can
   take the account's whole balance of the allowed token in one batched
   operation; shape C is the only shape in which a key leaves the phone;
   and a misled agent controls almost everything the approval screen
   shows.*
3. **A prototype with no real company and no real money.** A local mock
   company that returns an operation with payment terms; the community
   client (`descope/poppy-agent`, pinned, run in an isolated folder, never
   added to the app) as the personal agent; the wallet's engine signing the
   approval (shape A) and paying on a test network (shape B); and one run of
   shape C with a session key in the agent's place. The purpose is to learn
   what does not fit, not to ship anything. After the reading of step 1,
   what to try first: for shape A, an approval signed by the wallet's
   passkey signer beside one signed by the smart account and checked through
   ERC-1271, to see what a company would have to do for each; for shape B,
   x402's transaction-proof method, the one its specification says covers
   ERC-4337 accounts, and separately whether the test networks' USDC accepts
   a smart account's signature on the default method, which was not
   checked. *Done on 2026-12-19: the community client read at
   source and pinned (section 2), and the first slice, shape A, in
   scripts/prototypes/personal-agent/ (the record and its findings are steps
   p30-3a and p30-3b of docs/phases/phase-30.md); and the second slice,
   shapes B and C by read-only simulation against Sepolia's real contracts
   (step p30-3c; its results are section 12 of
   docs/PERSONAL_AGENT_THREATS.md); and the third slice, the script for the
   live run of shapes B and C, checked in its dry run (step p30-3d); and
   the live run itself on Ethereum Sepolia through ZeroDev's bundler, with
   a throwaway account and 0.0024 test ETH (step p30-3e; its results are
   section 13 of docs/PERSONAL_AGENT_THREATS.md). No company, no hosted
   component and no real money were involved.*
4. **The go or no-go document**, with a recommendation per shape, the new
   feature-universe row and, if the result supports it, the outline of a
   proposal that could be made upstream. *Done on 2026-12-19:
   docs/PERSONAL_AGENT_DECISION.md. The row is proposed there and has not
   been added to the feature universe.*
5. **Reported to the Chairperson before anything leaves the project.**
   *Reported on 2026-12-19 with the decision document. Nothing has left
   the project.*

## 10. Decisions needed from the Chairperson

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

## 11. Not verified

- What is still marked "(summary)" was read through a tool that summarises a
  page and may misreport it: the announcement date in section 3, the two
  posts of 2026-11-13, and the community client's README. Every quotation in
  this document was taken from a clone or from GitHub's API and is exact,
  with link markup removed.
- The specification was read in full only in sections 1 to 7 and 10, the
  Operations extension in full, the UCP extension and the guides in part,
  and the other four extensions and the Assertion Sign-In proposal not at
  all. A statement here that the protocol "does not" define something rests
  on that reading and on the word counts of section 4, not on a reading of
  every page.
- Fifteen issues were read: the nine open ones under the two roadmap labels
  besides the six read first. Not read: the closed issues under those
  labels other than 37 (45, 39, 38, 24, 14, 44 and 20), the attachment that
  holds issue 55's full proposal, issues 79, 115, 127 and 132, which issue 128
  cites, and every issue under other labels except 42. A wallet or
  smart-account proposal may exist among them. Who is behind the account
  `arya`, and what role it holds in the project, was not verified.
- UCP was read on its main branch, which builds as "draft"; the stable
  release `v2026-08-25` was compared only for the absence of blockchain
  terms. The Google Pay and Shop Pay handler specifications, which are
  hosted outside the repository, were not read.
- AP2's repository was last changed on 2026-04-29, and its standardisation
  is said to continue at FIDO; whether a newer text is published elsewhere
  was not checked. The `google-agentic-commerce/a2a-x402` repository that its
  FAQ points to was not read.
- x402: no draft or final status label was found, and the x402 Foundation's
  charter was not read. Only the TypeScript reference facilitator's
  signature check was read, not the Go or Python ones. Whether USDC on Base
  Sepolia or on the other test networks implements the `bytes` signature
  overload that a smart-account payment through the default method needs
  was not checked when this was written. On 2026-12-19 the prototype's
  read-only probe found it on Ethereum Sepolia's USDC only, with a separate
  path for an authoriser that has code. The prototype's second slice then
  showed, in simulation, that token accepting a deployed Kernel account's
  ERC-1271 signature and moving the funds
  (docs/PERSONAL_AGENT_THREATS.md, section 12, item 6). No other network
  was probed. Whether a
  facilitator can verify a transaction-proof
  payment whose transfer an ERC-4337 account sent through a bundler was not
  checked. The absence of a reference implementation of the ERC-7710 method
  rests on a search of the SDK sources only.
- ERC-7715 and ERC-7710 are drafts and may change; the sparse clone carries
  no history of either file. Whether ZeroDev's Kernel, or the ERC-7710
  decorator that `docs/AA_FRAMEWORKS.md` mentions, could make the wallet's
  account an ERC-7710 delegator was not established.
- Whether any company serves `poppy.json` in production was not checked.
  Issue 37's author reported finding none at the authors' and launch
  partners' domains on 2026-10-25; that is one person's report from before
  version 1.0. Sierra's and Meta's posts of 2026-11-13 say that Muse, Meta's
  personal agent, supports the protocol and that Shopify publishes the file
  for every store (read as summaries only, not tried).
- No code was run. Nothing in section 7 has been tried.

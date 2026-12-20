# Phase 32: from a demonstration to an MVP of agent payments

This file is the record of phase 32. The plan below was proposed by the
CTO on 2026-12-20, in answer to the Chairperson's question of that day:
"what is next to finalize implementation for x402 and poppy MVPs?" The
CTO's closing report of phase 31 ended "Say "go" on parts 1 and 2 and
Doge starts." The Chairperson's next message, on 2026-12-20, was, word
for word: "ready for phase 32". The CTO reads that as approval of
parts 1 and 2, which opened the same day. Part 3 is a list of decisions
that stay with the Chairperson, and the message answers none of them.

## Where the phase comes from

Phase 31 ended with a demonstration that works end to end on a test
network: the personal agent "Scout" buys from the mock company's shop
under either of two protocols, and the user approves the exact terms in
the wallet (docs/phases/phase-31.md; docs/DEMO.md, step 57). What makes
it a demonstration and not yet an MVP:

- Both counterparties are this project's own programs. No code written
  by anyone else has spoken either protocol to the wallet.
- Only the good case has been seen on a device. No warning form of the
  purchase card or of the payment line, no refused or lost settlement,
  no rejection by the user and no expired operation has been seen with
  the real wallet.
- It has run in Expo Go on the Android emulator only, with the smart
  account as the payer only.
- The wallet's part sits behind a Developer switch that turns itself
  off when the app restarts.
- For the Personal Agent Protocol the signed approval and the payment
  step are this project's own extension, because the protocol defines
  neither.

## The plan (proposed by the CTO on 2026-12-20)

Limits for every step, as in phase 31: test networks only; no hosted
component; third-party code only at a pinned commit, in an isolated
folder, after its source has been read, never as a dependency of the
app or the engine; nothing is posted anywhere without the Chairperson;
a run with an AI model states its model, limits and likely cost first.

Part 1, what the wallet has not yet been seen to do (needs no decision):

1. The warning forms on the emulator: the purchase card and the payment
   line against a shop that changes the amount, the payee or the terms
   between the approval and the payment, and an operation that has
   expired. The mischievous shop of p31-9b is extended to the run with
   the real wallet.
2. The failure paths with a real node: the user rejects in the wallet;
   the settlement of Path 2 is refused (a fee cap set too low) and its
   answer is lost (the connection cut after sending); what the agent and
   the shop then say.
3. The regular account as the payer in Path 2. This is x402's standard
   case (a signature that recovers to the payer) and has never been run.
4. A development build on the emulator in place of Expo Go.

Part 2, other people's code (the test that makes it an MVP):

5. x402: read and pin x402's own reference facilitator and a reference
   resource server, run both on the development Mac, and pay them from
   the wallet, first with the regular account and then with the smart
   account. The evaluation read that the reference facilitator checks an
   account that has code with "strict EIP-1271"
   (docs/PERSONAL_AGENT_PROTOCOL.md, section 6.3); whether a payment from
   this wallet's smart account then settles through it has not been
   tried. The first step establishes which test networks and tokens the
   reference code supports; x402's own example uses Base (eip155:8453).
6. The Personal Agent Protocol: run the protocol's own validator against
   the mock company, and the pinned community agent against the shop as
   a second agent beside Scout. Whether that agent can carry the three
   signature members is not known; the evaluation recorded that it drops
   members of an operation it does not know.

Part 3, decisions for the Chairperson before or during the phase:

7. Whether the purchase card and the payment line leave the Developer
   switch and become an ordinary feature on test networks (still one
   removable module). The CTO's recommendation: yes, after parts 1 and 2.
8. Whether the model is measured and not only illustrated: for example
   one hundred runs on stand-ins against shops with hostile text. The
   eleven trials of phase 31 cost about 0.10 dollars each, so a hundred
   would cost about 10 dollars; the exact plan and figure are stated
   before any run.
9. The comment on the Personal Agent Protocol's issue 71, which the
   Chairperson held back on 2026-12-20, and any follow-up to the x402
   issue once it is posted.

Not in this phase: a main network; a mandate held by the agent as a
session key (a no-go with the policies deployed today,
docs/PERSONAL_AGENT_DECISION.md); a hosted component; a real company.

## Entries

### The opening (2026-12-20)

State found at the opening: main at 4271839, clean; the emulator, its
caffeinate and Metro (worktree wt-app at b3e4a28, so without p31-10)
still running from phase 31, the device mapping for port 8081 in place;
no development build installed on the emulator (only Expo Go), and the
newest development build kept in .local/builds is of 2026-10-29. The
x402 repository and the community agent are still in
.local/p30/third-party/ at the commits phase 30 pinned (6025422 and
91b6856); the clone of the Personal Agent Protocol's own repository,
which holds the validator, is not there.

The order the CTO chose: first, side by side and without the emulator,
the demonstration's code for items 1 and 2 (one builder) and the two
readings of other people's code for items 5 and 6 (one reader each,
running nothing); then the emulator passes one at a time; item 3 after
the x402 reading, because the reading decides what the regular account
must send; item 4 after items 1 to 3, because a development build is a
separate app on the emulator with a wallet of its own that has to be
set up and funded.

### p32-6a (2026-12-20): the protocol's own validator and the community agent, read at source (Part 2, item 6; nothing run)

One subagent (Opus) cloned the Personal Agent Protocol's repository at
the commit phase 30 pinned (b34f347) into the git-ignored
.local/p30/third-party/personal-agent-protocol and read the validator in
full (kit/company/validate/: 31 files, 10,839 lines) and the four files
of the community agent that carry an operation (1,655 lines; the agent
stays at 91b6856). Nothing was installed or run. The full report is kept
in the git-ignored .local/p32/p32-6a-report.md. The CTO checked the main
statements by search at the pinned commits.

- **The validator has no check of the approval exchange.** No file under
  its checks/ sends or reads an approval, and its own text says that
  extension checks "are limited to what a signed-out run can see". A run
  against the mock company therefore says nothing about Path 1. It
  checks the layers around it: TLS, the discovery document, Session
  tokens, an OpenAPI description, conversations, tasks.
- **It is safe to run as it is.** A TypeScript command-line program with
  no dependency and no install; it imports only Node's built-in modules;
  no process is started, no string evaluated, nothing imported
  dynamically outside its test folder; it reads two environment
  variables (one allows private addresses, one turns colour off). It
  takes only https targets and refuses private addresses unless told
  otherwise. It writes a `.poppy/` folder where it is started and, inside
  a git work tree, appends to .gitignore, so it is started from a folder
  outside the repository.
- **Predicted for the shop as it is:** refused at the first check,
  because the shop speaks plain HTTP and serves no discovery document.
  Predicted behind an outside TLS layer that serves a truthful discovery
  document and OpenAPI description: discovery, the session-start checks
  and the OpenAPI checks pass; eighteen checks that send forged Session
  tokens fail, shown as warnings, because the shop verifies no Session
  token; everything that needs an issuer or sign-in is skipped. These
  are predictions from reading.
- **The community agent** keeps five members of an operation, the whole
  `terms` object among them (operations.ts, parseOperation), and its own
  approval call writes at most six standard members (the function
  `members` in the same file), so the three members this project's
  extension adds cannot go through its approval call. A header built by
  the caller passes through untouched when that call is not used
  (session.ts). Unwrapped it cannot reach the shop at all (it refuses
  http and 127.0.0.1). With a wrapper outside its folder (a fetch
  function that maps an https name to the shop and supplies the
  discovery documents, and a header built by this project's engine) it
  can carry Path 1 as transport while the wallet makes both signatures.
  Its source is not edited.

Not verified: everything above that is a prediction; how the validator
behaves under Node 24; the validator's tests and the rest of the kit;
the parts of the agent's session.ts and discovery.ts outside the ranges
the report names.

### p32-5a (2026-12-20): x402's reference facilitator and resource server, read at source (Part 2, item 5, and item 3; nothing run)

One subagent (Opus) read x402's reference code at the commit phase 30
pinned (6025422, the clone in .local/p30/third-party/x402, whose sparse
checkout it widened; HEAD unchanged, tree clean): 27 files in full
(about 3,730 lines) and parts of ten more, and this project's side of
Path 2. Nothing was installed or run. The full report, with a path and
line for every statement, is kept in the git-ignored
.local/p32/p32-5a-report.md. The CTO checked the statements marked
"checked" below at the pinned commit.

- **Ethereum Sepolia and the test USDC need no edit of x402's code**
  (checked). The reference's own table of default assets lists
  eip155:11155111 with the token 0x1c7D…7238, name "USDC", version "2"
  (typescript/packages/mechanisms/evm/src/defaultAssets.ts), the token
  the demonstration already uses. Networks are registered by the
  operator; Base Sepolia is not needed.
- **Neither published example runs as it is.** The example facilitator
  and server hard-code Base Sepolia and Solana, require a Solana key,
  take the settlement key from the environment or a .env file, listen
  on every interface, and the library's default facilitator address is
  the hosted https://x402.org/facilitator (checked:
  core/src/http/httpFacilitatorClient.ts lines 15 and 379). A run needs
  two small files of this project's own, outside the third-party folder,
  that use the reference packages (@x402/core, @x402/evm, @x402/express,
  @x402/extensions) with Sepolia, 127.0.0.1 only, a local facilitator
  address and a key file.
- **Installing is a larger step than phase 30's.** The packages need
  pnpm 11.1.1 (not on this Mac; corepack would download it), are built
  with tsup, and the workspace's lock file lists 1,644 packages (viem,
  express and zod among the run-time ones). Phase 30's third-party agent
  had no dependency at all. The CTO put this to the Chairperson before
  any install (see "Questions put to the Chairperson").
- **How the reference checks the payer** (checked:
  evm/src/shared/verifySignature.ts). An address without code: the
  signature must be exactly 65 bytes and recover to the payer. An
  address with code: one call of isValidSignature(digest, signature) on
  the payer, which must return the ERC-1271 magic value, with no
  fallback to recovery. An ERC-6492 wrapper (an account not yet
  deployed) is refused unless the operator lists its factory. Then the
  payee, the window (validBefore at least 6 seconds ahead), the exact
  amount, and a simulated transfer.
- **How it settles** (checked: evm/src/exact/facilitator/eip3009-utils.ts,
  transferWithAuthorizationArgs). A 65-byte signature goes to the
  token's v, r, s function; any other length goes to the bytes function
  unchanged. The wallet's smart-account signature is 86 bytes (a mode
  byte, the validator's address and the owner's 65 bytes), so the
  reference would make the same ERC-1271 call over the same digest and
  the same bytes call as the settlement of p31-8b. By reading it should
  pass and settle while the account is deployed; only a run shows it.
- **The regular account** (item 3). The app needs no change: a
  regular-account connection already signs this typed data with a
  65-byte signature and shows the built-in ERC-3009 card. This project's
  own side does not accept it: the engine's verifyX402Payment refuses a
  payer without code (checked:
  packages/chains-evm/src/agent-payments/x402-exact.ts, "an EOA is not
  supported here"), and Scout ends a connection made as the regular
  account. Whether the token's bytes function accepts an EOA's 65-byte
  signature on Sepolia is not verified on chain.
- **What stops Scout from paying the reference server today:** the
  reference server has no catalogue, order or receipt routes and its
  unpaid answer carries no order id; it rebuilds the requirement and
  compares it with what the client accepted; a failure comes back as a
  402 whose reason Scout does not read. The reader recommends a thin
  adapter in this project's server file, which keeps Scout's own checks
  of the catalogue, over a "pay one address" mode in Scout.

Not verified: viem's behaviour (fees, gas, the simulation's sender; viem
is in neither repository); pnpm 11's filter and build rules; whether the
Sepolia token is FiatToken v2.2 and takes an EOA signature on either
function; whether Account 1's smart account is still deployed (no
network read was made); the x402 specification files were not compared
again with the code.

### Questions put to the Chairperson (2026-12-20)

1. Pushing. The rules allow a push only when the Chairperson's
   instructions for the session say so. Until then the commits of this
   phase stay local and CI is not checked.
2. Installing x402's reference packages. The plan's limit says
   third-party code runs only "after its source has been read". The
   reference packages themselves were read (p32-5a), but they cannot run
   without their own dependencies, which nobody can read in full: the
   workspace's lock file lists 1,644 packages. The CTO's proposal: an
   isolated folder outside the repository; pnpm 11.1.1 through corepack;
   the lock file frozen; install scripts off; every run inside a macOS
   sandbox that allows the network only to this Mac and to one keyless
   public Sepolia node, so that no keyed endpoint is ever given to that
   code; the only key it is given is the mock company's throwaway key,
   through a file; nothing added to the app or the engine. Nothing is
   installed until the Chairperson says so.
   ANSWERED on 2026-12-20, word for word: "if risk is low, Doge's
   proposal is acceptable (it seems low, just want to confirm)". The
   CTO's answer: the risk to funds is low as proposed (test networks
   only; the user's tokens move only on a signature the user approves in
   the wallet for an exact amount and payee; the throwaway key holds
   about 0.005 test ETH). The risk to this Mac is low only with two
   additions the proposal lacked, which the CTO made conditions: the
   sandbox also denies that code every file under the user's home folder
   except its own folder and the Node installation, so that it cannot
   read the secrets folder or any other key on this Mac, and the build
   step runs in the sandbox with no network at all. And one condition on
   the whole: the sandbox is first proved on this Mac with plain Node
   (what must fail does fail); if it cannot be enforced, nothing is
   installed and the question returns to the Chairperson. Slice p32-5b
   was started under these conditions, with no key and no network
   beyond the package registry and GitHub.
3. Whether the mock company should verify Session tokens so that it
   passes more of the protocol's validator. The CTO recommends no: it
   proves nothing new about the wallet. A firmer estimate comes with
   p32-6b.

### p32-6b (2026-12-20): the protocol's own validator run against the mock company (Part 2, item 6, first half)

Commit b82260b. Five new files in
scripts/prototypes/personal-agent/validator/ (808 lines; prototypes are
not part of npm test): a starter for the unchanged shop, an outside TLS
layer, a macOS sandbox profile, a summariser and a README that says how
to repeat both runs. The shop was not changed. Engine and app counts
unchanged; repo suites 756 across 6 (was 754: the removal check counts
the two new marked files, 38 was 36).

**How it was run.** One subagent (Opus) ran the validator at the pinned
commit b34f347 by absolute path with Node 24's type stripping, from a
folder outside any git work tree, with the shop on the stand-in chain.
The validator, the shop and the layer all ran under `sandbox-exec` with
a profile that refuses every outbound connection except to this Mac and
every file write except in the run folder; a connection to an outside
address was refused with EPERM before the runs. The CTO read the patch
in full, applied it in a clean worktree and repeated both runs under
the same sandbox, with the same counts. The clone was clean before and
after.

**Run 1, the shop as it is:** refused. The validator takes only https;
against the plain-HTTP shop the check `discovery.https` fails (a MUST),
one check passes and 131 are skipped because no discovery document
could be loaded.

**Run 2, behind the outside layer:** exit status 0, no MUST failure. Of
133 checks: 21 pass, 0 fail, 18 warnings, 94 skipped. The layer is a
TLS listener on 127.0.0.1 with a certificate made at run time; it
serves a discovery document (version 1.0, no issuer, no sign-in, one
OpenAPI entry, the Operations extension at version 3), an OpenAPI
description of the six routes the shop really has, and the validator's
two public test-identity files, and forwards everything else to the
shop unchanged. It verifies nothing and changes no answer of the
shop's. The 18 warnings are one missing subsystem: the shop answers 200
to sixteen forged Session tokens and to two wrong protocol versions,
because it reads no Session header. They are warnings and not failures
because the probe address (`/catalogue`) uses no Session claims. The 94
skips are what the mock company does not have: an issuer, sign-in,
conversations, tasks, feedback, a browser interface.

**The validator found no defect in what the shop does implement, and
cannot test what the demonstration is about.** No check of it sends or
expects an approval, so the runs say nothing about Path 1.

**Found by reading the Operations extension while writing the discovery
document, and not by the validator** (none fixed in this slice; the CTO
checked the first two against the specification's text and the shop's
code):

1. The shop returns an operation to a request that does not declare the
   extension. The extension says a company "MUST NOT return operations
   in response to a request that doesn't declare it" (operations.mdx,
   lines 62 to 65 at the pinned commit); the shop reads no
   Poppy-Extensions header. Confirmed on the running stand-in shop.
2. The approval is taken at another request than the one that returned
   the operation. The extension says the agent "sends the same request
   again, with the same method, target URI ..., and content, and the
   approval in the `Poppy-Approval` header" (lines 426 to 431); the
   shop returns the operation to `POST /orders` and takes the approval
   only at `POST /orders/<id>`. Confirmed on the running stand-in shop:
   the same `POST /orders` with an approval started a second order. An
   agent that follows the extension to the letter never gets its
   approval to the shop. Scout sends it to `POST /orders/<id>` by
   design.
3. From reading only: an approval that does not hold is answered 422
   and ends the order, where the extension uses 403 `approval_declined`
   or the operation again with a new revision; an expired order gets
   410.
4. From reading only: a repeated approval gets 409, where the extension
   asks for the first answer again for an operation already performed.

Points 1 and 2 are real differences from the protocol, and they matter
for the second half of item 6, because a second agent written by
someone else will follow the extension and not Scout's habits. The CTO
scheduled a slice that brings the shop and Scout into line on both
(p32-6c) before the community agent is tried. Points 3 and 4 depend on
how this project's own signature extension is read and are left as
they are, recorded.

**An estimate, for the Chairperson's decision, of Session verification
in the shop** (nothing built): about 350 to 500 lines in the shop
(parsing and checking the Session token and its delegation with ES256
and PS384 through Node's own crypto, fetching the agent's metadata and
keys over https, a session store, the error answers), about 300 to 400
lines of checks, and Scout would need an identity of its own and would
have to sign Session tokens. The validator's test identity could be the
only one trusted beside Scout's. The CTO's recommendation is unchanged:
not now, because it proves nothing about the wallet.

Not verified: anything about Path 1; the 18 warnings as failures (the
validator's `--probe-session` was not used, because no route of the
shop uses Session claims); the validator's tests; the draft 1.1 text.
macOS's own curl could not complete a TLS 1.3 handshake with the layer;
Node could, and the cause was not looked into. The result files of the
CTO's repeat are kept in the git-ignored .local/p32/p32-6b/.

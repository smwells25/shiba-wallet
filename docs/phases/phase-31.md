# Phase 31 — full progress record

The full record of each phase 31 step, in order. AGENTS.md keeps the plan
and a summary of at most five lines per entry and points here.

Phase 31 was opened on 2026-12-19, when phase 30 closed. Starting point:
main at the closing commit of phase 30; engine 1,469 tests, app 13,086
checks across 71 suites (phase 30 changed no code under app/ or
packages/).

## Where the phase comes from

The Chairperson answered the six decisions of
docs/PERSONAL_AGENT_DECISION.md (section 9) on 2026-12-19. The answers,
word for word:

1. "3 recommendations approved"
2. "optionality for either protocol would be nice to demo flexibilty"
3. "sure if you think that makes sense"
4. "schedule all that you think should be scheduled for now, or note
   items that should be delayed"
5. "proposed feature #100 makes sense, though I'm not familar enough with
   leadership page"
6. "yes, and prepare phase 31 to start design/implementation"

And, with them: "if you do make mock company, let's keep the theme in line
with the Shiba Inu theme... Shiba Wallet complement could be Shiba Co or
Shiba Inu Inc etc... punny is good but not necessary... something to show
off in MVP demo is what we're going for so not absolutely formal but
skewed more towards that audience".

How the CTO reads them, and what follows from each:

- Answer 1: shape A is a go as a proposal and has no product feature yet;
  shape B is a no-go as a product feature now; shape C does not go beyond
  the prototype with the policies deployed today.
- Answer 2 was given to the question whether anything goes upstream. THE
  CTO READS IT AS A WISH FOR THE DEMONSTRATION, not as permission to post:
  the wallet should be shown working with either protocol (the Personal
  Agent Protocol and x402), which shows requirement 4, flexibility. So
  NOTHING IS SENT UPSTREAM, to either project, and Part 2 below plans a
  demonstration with both. This reading is put back to the Chairperson
  (R1 below).
- Answer 3: the CTO's reading of requirement 1 stands as a decision,
  recorded in AGENTS.md (Key decisions). Requirement 1 concerns the
  user's own keys: the recovery phrase, every key derived from it and
  every imported private key. None of them leaves the device. A session
  key is not one of them. It is made outside the seed tree, the account
  accepts it only within a grant that the account's contracts enforce, it
  expires, and the owner can revoke it. Such a key may be held by another
  party. The CTO attaches three conditions: the preferred form is that
  the other party makes its own key and the wallet installs a grant for
  its address, so that no private key the wallet made leaves the phone;
  the wallet says on screen what the grant does not limit, the total
  amount above all; and test networks only until the audit conditions
  are met. The subscription hand-over of feature 69, which exports a key
  the wallet made, stays as built with its statement on screen. Shape C
  stays a no-go by answer 1: the decision removes the question of
  principle, not the batching gap.
- Answer 4: Part 1 below schedules all four fixes now and lists what is
  delayed, with the reason for each.
- Answer 5: feature 100 was added to docs/FEATURE_UNIVERSE.md on
  2026-12-19, and the leadership page was updated to match. The
  "leadership page" is the private web page that shows the feature
  universe as cards; it is kept in step with the document at each
  refresh and is shared with nobody.
- Answer 6: phase 30 is closed and this phase is opened.

## The plan (proposed by the CTO on 2026-12-19)

Limits that apply to every step: test networks only; no hosted component
(the mock company and the agent run on the development Mac); third-party
code only at a pinned commit, in an isolated folder, after its source has
been read, never as a dependency; nothing is posted to the protocol's
repository or to any other; one agent drives the emulator at a time.

### Part 1: the fixes the evaluation found (answer 4; may start)

1. **A summary and a warning for a transfer authorisation (ERC-3009) in
   the typed-data review.** Today the request gets the generic card, with
   no warning and the amount in base units, and for a deployed smart
   account on Ethereum Sepolia the signature moves USDC. The standard is
   read at source first. Engine or app code, a check suite, both
   languages, an emulator pass. Part 2 depends on this card if its x402
   path uses such an authorisation.
2. **Minimum terms for every grant requested through ERC-7715.** A
   required fee budget, a longest expiry, and a refusal or a plain
   warning for a token-transfer grant with no rule on the recipient or
   the amount. Today the engine accepts a request with none of them
   (docs/PERSONAL_AGENT_THREATS.md, section 12 item 5).
3. **A revoke that cannot be held back.** Design first, then build. A
   revocation from the app waits today behind an earlier operation of the
   same phone that is still pending. The two candidates are a revocation
   on a free lane of the account, and the owner's direct transaction,
   which worked on the live network in phase 30 but needs test ETH at the
   owner address.
4. **The documents that disagree with the code**, with the decision on
   requirement 1 written in: the first invariant, section 3.4 and D6 in
   docs/ARCHITECTURE.md; row T-35 and a new row for the session-key
   hand-over in docs/THREAT_MODEL.md; docs/SESSION_KEYS.md; the words
   "refused on-chain" in feature row 69. The full list is section 10 of
   docs/PERSONAL_AGENT_THREATS.md.

Delayed, each with its reason:

- A policy contract that adds amounts up over a period, the real fix for
  the batching gap. It is a new contract that would need its own audit,
  and the firm for the audit already planned has not been chosen.
- Shape C in the app. A no-go by answer 1.
- A real passkey on a device, for an approval that needs no chain. It
  needs a development build and a domain from the Chairperson (feature
  21). The demonstration signs as the smart account instead.
- A proposal upstream. Nothing is sent (answer 2 as read above).

### Part 2: the demonstration (the design may start; building waits for R1 and R2)

The goal in one sentence: on the emulator, a personal agent buys
something from a Shiba-themed mock company for the user, the user
approves the exact terms in Shiba Wallet, and the same purchase can be
completed under either of two protocols.

- **Path 1, the Personal Agent Protocol.** The company returns an
  operation. The agent hands it to the wallet. The wallet shows an
  approval card with the company, the item, the amount, the payee and the
  expiry, and signs as the smart account. The company verifies the
  signature through ERC-1271, the wallet pays with an ordinary
  smart-account send, and the company reads the receipt.
- **Path 2, x402.** The company answers "402 Payment Required" with its
  payment requirements. The wallet shows what is being paid and signs.
  The company's side settles on Ethereum Sepolia. The design chooses the
  x402 method: a transfer authorisation, which the company submits and
  pays the fee for (it depends on fix 1, and for a deployed smart account
  it was shown in simulation only), or the transaction-proof method, in
  which the account pays (its signature part was verified on the live
  network in phase 30).
- **What both share.** The hand-over from the agent to the wallet goes
  through WalletConnect, where the app already has typed-data signing and
  batched calls. Smart-account sessions over WalletConnect are built and
  verified offline only (feature 78), so the demonstration is also their
  first live run. Each protocol is one module behind one seam in the
  engine, in the manner of the chain adapters, which is what makes
  "either protocol" a statement about the architecture and not only
  about the demonstration.
- **What phase 30 leaves to redo.** Its approval signs two digests, so a
  card built on it could show neither the amount nor the payee. The
  design defines a version with readable terms.

Steps:

5. **The design**, docs/PERSONAL_AGENT_DEMO.md: the storyline a presenter
   follows, the mock company, the scripted agent, the hand-over, the
   approval format with readable terms, the x402 method, the seam in the
   engine, what the phone shows at each step, what runs on the Mac, and
   what the demonstration does not prove.
6. **The mock company and the scripted agent**, in the repository, with
   their own checks, run locally.
7. **Path 1 in the app:** the approval card and the payment.
8. **Path 2 in the app.**
9. **The rehearsal on the emulator, the walkthrough in docs/DEMO.md, and
   the leadership refresh** (the status of feature 100).

What the demonstration will not be: a product feature for real
companies, a main-network payment, or an AI. The agent is a script that
follows the protocol's messages.

### Readings and choices put to the Chairperson with this plan

- **R1.** That answer 2 means "show both protocols in the demonstration"
  and that nothing is posted upstream.
- **R2.** That the demonstration may add screens to the app, on test
  networks only and labelled as a demonstration. The recommendation
  approved for shape A says "no feature in the app yet"; the CTO reads
  that as "no product feature" and the demonstration as wanted. If the
  Chairperson prefers, the demonstration can stay outside the app, with
  the wallet's part shown through the existing typed-data and send
  screens only.
- **R3.** Names. Proposed: the company is "Shiba Supply Co.", its line is
  "Much supply. Very checkout.", and it sells treats and toys priced in
  test USDC. The Chairperson's own "Shiba Co" and "Shiba Inu Inc" fit as
  well, and "Bark & Mortar" is the punning alternative. The agent is
  proposed as "Scout". ("Fetch" was the first idea and is avoided,
  because a company in this field carries that name.) A name is one
  constant and can change at any time.
- **R4.** That the agent is scripted. An agent driven by an AI model
  would need a model service and a key, which the limits above rule out
  unless the Chairperson asks for it.
- **R5.** A throwaway key for the company's side, funded with a little
  test ETH from the dev address and kept outside the repository, if the
  design chooses the method in which the company submits the transfer.

## Entries


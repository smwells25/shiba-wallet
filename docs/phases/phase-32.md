# Phase 32: from a demonstration to an MVP of agent payments (PROPOSED, NOT APPROVED)

This file is the record of phase 32. The plan below was PROPOSED BY THE
CTO on 2026-12-20, in answer to the Chairperson's question of that day:
"what is next to finalize implementation for x402 and poppy MVPs?" The
Chairperson has not approved it. Nothing in it has been started.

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

None yet.

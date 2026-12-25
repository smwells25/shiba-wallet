# Personal Agent Protocol and the wallet: go or no-go

**Status:** Written on 2026-12-19 as step 4 of the phase 30 plan
(`docs/PERSONAL_AGENT_PROTOCOL.md`, section 9). It is a recommendation to
the Chairperson and decides nothing by itself. Nothing in it has left the
project: nobody outside was contacted, nothing was posted to the protocol's
repository or to any other, and no feature was added to the app. The
evidence is in three places: what was read at source
(`docs/PERSONAL_AGENT_PROTOCOL.md`), the threat analysis
(`docs/PERSONAL_AGENT_THREATS.md`), and the prototype
(`scripts/prototypes/personal-agent/`, recorded as steps p30-3a to p30-3e
of `docs/phases/phase-30.md`). Where this document says "observed", a
script run recorded it; where it says "judgement", it is the CTO's
reading.

**Answered:** the Chairperson answered the six decisions of section 9 on
2026-12-19. The answers are quoted word for word, with the CTO's reading
of each, at the head of `docs/phases/phase-31.md`. The three
recommendations are approved. The text below is left as it was written.

## 1. The answer in short

The Chairperson asked whether the wallet should integrate with the
Personal Agent Protocol ("Poppy"), the open protocol by which a person's AI
agent works with a company. Three ways the wallet could take part were
evaluated.

| Shape | What the wallet would do | Recommendation |
|---|---|---|
| A | Sign the user's approval of an operation, on the phone | **Go, as a proposal upstream; no feature in the app yet** |
| B | Pay for an approved operation from the smart account | **No-go as a feature now; watch** |
| C | Give the agent a session key as a mandate | **No-go beyond the prototype with the policies deployed today** |

Shapes D and E (the wallet as a company, the wallet as a personal agent)
were described only, by the Chairperson's first decision of 2026-12-18.
Each needs a hosted service, and nothing found since changes that.

The protocol, as published, has no place for a wallet. It has no
signature a wallet key can make, no payment and no on-chain limit
(`docs/PERSONAL_AGENT_PROTOCOL.md`, section 4). Its roadmap names signed
user approvals and evidence of payment, and neither has a format. So there
is nothing to integrate with today. The question the evaluation could
answer is where the wallet would fit if those items arrive, and whether
the wallet has something to contribute to them. For shape A it does.

Independently of the protocol, the evaluation found four weaknesses in
the wallet as it stands that the wallet can fix alone (section 6). In the
CTO's judgement these are worth more to the product than any of the three
shapes.

## 2. Shape A: the wallet signs approvals

**Recommendation: go, as the basis of a proposal upstream. Build no app
feature until a format exists or the Chairperson decides to propose one.**

What was observed (step p30-3b):

- A signed approval works end to end against a mock company, in two
  forms. Signed as the smart account (ERC-1271, wrapped per ERC-6492 for
  an account that is not deployed yet), the company needs the account's
  address, a node for the right network and two requests, about 330 ms
  per approval. Signed with a P-256 key as a WebAuthn-style assertion,
  the company needs only the registered public key and about 7 ms, with
  no network.
- All ten altered or stale approvals were refused by the company, and the
  approval cannot be replayed as a token authorisation.
- No private key leaves the phone. Shape A is compatible with
  requirement 1 without any reading of it.

Why it is a proposal and not a feature:

- **There is no format to implement.** The protocol says a signed approval
  would be "another member of a user approval, which Companies that don't
  support it ignore", and defines none. The formats proposed upstream
  (issue 71) are Ed25519, P-256 and WebAuthn assertions; none is a
  smart-account signature. A feature built now would implement a format of
  our own that no company accepts.
- **A version 1.0 agent cannot be told that a signature is wanted.** The
  community client drops every member of an operation beyond the five it
  knows, and the protocol has no error for "signature required" (observed).
  Draft 1.1 has a `requires` slot that could carry it.
- **The signature does not protect the user from a misled agent by
  itself.** When the agent altered the amount, the wallet showed the user
  the false amount and signed it; only the company's own check caught it
  (observed; threat PA-A1). The protection is real only when the company
  verifies the signature against the terms it issued. That is a rule for
  the protocol to state, not something the wallet can enforce.
- **How a company registers the user's key or account is not addressed
  anywhere upstream.** One registered account also links the user across
  companies (PA-A5).

What the wallet could contribute is in section 8: a smart-account kind of
signed approval next to the passkey kind, and the three observations above.
The passkey kind fits the upstream proposals as they are. The wallet's
passkey signer is built and verified offline and is not proven on a
device: it needs a development build and a domain (feature 21).

## 3. Shape B: the wallet pays for an approved operation

**Recommendation: no-go as a feature now. Keep it as a watch item.**

- **The wallet can already pay.** Sending to an address is a basic
  feature of the wallet. What shape B adds is a binding between a payment and an
  operation, and that binding is not defined by the protocol. Nothing on
  the chain connects the two: a second identical payment for the same
  operation was included (observed in simulation, PA-B2).
- **There is no counterparty.** The project knows of no company that
  accepts a payment from a smart account for a protocol operation. None
  was looked for beyond the sources read, and the project uses test
  networks only.
- **The nearest payment standard, x402, fits a smart account worse than
  assumed.** Its default method expects the signature of a regular
  account. Its transaction-proof method does cover a smart account, and
  the binding signed as the account verified through ERC-1271 over a real
  transaction (observed live). But the specification's third check for a
  native payment made by an internal call is a call trace, and neither
  keyless node used serves one (observed live).
- **Two findings belong here and are worth keeping.** First, on Ethereum
  Sepolia the USDC contract accepts a deployed smart account's signature
  on a transfer authorisation (ERC-3009), so such a signature moves funds
  (observed in simulation). That is a risk in the wallet today, taken up
  in section 6. Second, since the Glamsterdam upgrade a receipt does show
  an internal native transfer (EIP-7708), which x402's text says it
  cannot. A rule that accepted that log would remove the need for a trace
  (`docs/PERSONAL_AGENT_THREATS.md`, section 13 item 6).

Come back to shape B when the protocol defines evidence of payment, or
when a company that accepts on-chain payment for an operation exists.

## 4. Shape C: a mandate as a session key

**Recommendation: no-go beyond the prototype with the policies deployed
today.**

Shape C is the one that looked most like the product's strength: a limit
enforced by the chain and not by the agent's good behaviour. The
evaluation found that the limit a mandate most needs is the one the
deployed policies do not enforce.

- **No deployed policy adds amounts up.** The call policy checks each
  transfer of a batch on its own, and the rate limit counts operations,
  not transfers. In simulation one operation carried 1,800 transfers that
  were each within the cap. On the live network ZeroDev's bundler accepted
  and included an operation with two transfers under a rule of one
  operation per period, so no bundler rule stands in the way either
  (observed live, step p30-3e). A mandate of "5 USDC a week" therefore
  bounds nothing: whoever holds the key can take the account's whole
  balance of that token in one operation (PA-C1).
- **A grant without a fee budget lets the holder spend the account's ETH
  on fees** (observed in simulation, PA-C2). The wallet's own subscription
  template sets a budget; a grant requested through ERC-7715 need not.
- **Shape C is the only shape in which a key that can move the user's
  funds is held off the phone.** Whether requirement 1 allows that is the
  Chairperson's decision, already asked (`AGENTS.md`, Open decisions). The
  subscription hand-over of feature 69 already does it.
- **What does work:** the limits the account enforces (the payee, the cap
  per transfer, the period, the count, the expiry) were each refused when
  exceeded, by the real bundler; the session key cannot sign for the
  account; and the owner can revoke with an ordinary transaction that
  needs no bundler (all observed live).

If the Chairperson's reading of requirement 1 allows a delegated key and
shape C is wanted later, these are the conditions under which the CTO
would propose it. All are judgement:

1. A separate account for each mandate, funded with the mandate's total
   and no more. This is the only measure in reach today that bounds the
   loss.
2. The agent generates its own key and the wallet installs a grant for
   its address, so that no private key the wallet made leaves the phone.
3. The wallet builds the grant from a template of its own, with a fee
   budget and a short expiry. A grant written by the agent is refused.
4. A revoke that does not wait behind another pending operation.
5. For a real fix, a policy contract that sums amounts over a period.
   None is deployed. A new one would need its own audit, and the project
   has not yet chosen a firm for the audit already planned.
   *Note of 2026-12-25 (phase 33):* "None is deployed" is out of date.
   Contracts by MetaMask and by Rhinestone that sum amounts are
   deployed on Ethereum Sepolia and held a total on a Kernel v3.3
   account in read-only simulation. The design that follows from this,
   with what is still not established, is `docs/AGENT_MANDATE.md`.

## 5. What the evaluation established and what it did not

Observed on Ethereum Sepolia with real operations (step p30-3e): a payment
and deployment by a throwaway smart account; an approval and an x402
binding verified through ERC-1271; a mandate installed for a key the agent
made; a payment within it; three forbidden attempts refused; the batch of
two included; the owner's direct revoke; every receipt read on two nodes.
The run moved 0.00025 test ETH and paid about 0.00000000015 in fees.

Observed by read-only simulation against the same contracts (step p30-3c):
the size of the batch, the fee drain, the transfer authorisation on USDC,
a grant with no rules, the double payment.

Observed against a mock company (step p30-3b): the signed approval in both
forms and the behaviour of the community client.

Not established, and stated so that nobody takes this further than it
goes:

- No real company, no hosted component and no real money took part. The
  company was a mock in the same process.
- The wallet app was not part of any run. The scripts used the engine and
  the app's helpers. The hand-over from an agent to the wallet (through
  WalletConnect or a deep link) was a function call.
- One bundler, one network, small figures. No main network.
- A real passkey on a device was not used.
- The ratings of the eighteen threats are judgements.
- What the protocol's authors intend. The roadmap was read; nobody was
  asked. Section 11 of `docs/PERSONAL_AGENT_PROTOCOL.md` lists what was
  not read.

One mistake of the evaluation is recorded here because it changed a
finding. The live-run script first expected that a receipt holds no log
for a native transfer and removed such logs from its dry run as an
artefact of simulation. They are real (EIP-7708), and the project's own
app code already handled them. The live run showed the mistake, and the
script and the records were corrected the same day (step p30-3e).

## 6. What the wallet can fix alone

These four came out of the evaluation and do not depend on the protocol.
None is built. Each would be a small slice of its own and needs the
Chairperson's approval, since phase 30 was approved as an evaluation with
no feature in the app.

1. **A summary and a warning for a transfer authorisation (ERC-3009) in
   the typed-data review.** Today such a request gets the generic card,
   with no warning and the amount in base units, and for a deployed smart
   account on Ethereum Sepolia the signature moves USDC. Token permits and
   Permit2 already have their own summaries and warnings. Already put to
   the Chairperson on 2026-12-19.
2. **Minimum terms for every grant requested through ERC-7715.** Today
   the engine accepts a request for a token transfer with no rule on the
   recipient or the amount, no rate limit and no fee budget, and an expiry
   as far ahead as the largest 48-bit time
   (`docs/PERSONAL_AGENT_THREATS.md`, section 12 item 5). The fix is a
   required fee budget, a longest expiry, and a refusal or a plain warning
   for a transfer grant without a recipient and an amount rule.
3. **A revoke that cannot be held back.** A revocation from the app goes
   through the same guard as any other operation and waits while an
   earlier operation of the same phone is pending. Either revocations are
   let through, or the app offers the owner's direct transaction, which
   worked live.
4. **The documents that disagree with the code.** The architecture's
   first invariant says no private key leaves the device, while the
   subscription hand-over exports a session key; the threat model has no
   row for that hand-over; feature row 69 says "refused on-chain" where
   the refusal happens at the bundler with nothing included. The full
   list is section 10 of `docs/PERSONAL_AGENT_THREATS.md`.

## 7. The feature-universe row, proposed

`docs/FEATURE_UNIVERSE.md` has 99 features and none concerns AI agents.
The row below was proposed here and not added at first, because adding it
changes the count to 100, the summary by tier, and the leadership page.
The Chairperson approved it on 2026-12-19 ("proposed feature #100 makes
sense"), and it was added the same day with one sentence more, which
records that approval.

| # | Feature | Tier | Status | Evidence |
|---|---|---|---|---|
| 100 | Personal-agent approvals (Personal Agent Protocol) | 3 | Designed | Evaluated in phase 30 (2026-12-18 and 2026-12-19): the protocol read at source, a threat analysis of three shapes, and a prototype outside the app (`scripts/prototypes/personal-agent/`). A signed approval was accepted by a mock company in two forms (smart account through ERC-1271, and a P-256 key as a WebAuthn-style assertion). Payment for an operation and a session-key mandate were run with real operations on Ethereum Sepolia from a script. No app feature exists, the protocol defines no format for a signed approval, and no real company took part. Recommendation: `docs/PERSONAL_AGENT_DECISION.md`. |

"Designed" is the status the document defines for a feature of which only
a design document or an engine interface exists. Tier 3 is proposed
because the feature depends on a protocol item that is not yet specified.

## 8. The outline of a proposal upstream

Nothing below has been sent. By the Chairperson's fourth decision of
2026-12-18 nobody posts to the protocol's repository during the
evaluation, and the fifth step of the plan is a report to the Chairperson
before anything leaves the project. If the Chairperson wants a proposal
made, this is what the evaluation supports. Whether to make it, under
which name, and whether to say that the evidence comes from a wallet
project, are the Chairperson's decisions.

**To the Personal Agent Protocol, on signed approvals (its issue 71):**

1. A signed approval as an optional member of a user approval, with a
   `kind` so that more than one form can exist. Two kinds are supported by
   a working prototype: a WebAuthn assertion with a P-256 key, and a
   smart-account signature (the account's address and chain, verified by
   `isValidSignature`, with ERC-6492 for an account not yet deployed).
2. What is signed: the company, the operation's id and revision, its
   expiry, and digests of the terms and of the summary shown to the user.
   The Operations extension defines no canonical form of `terms`; a signed
   approval needs one.
3. A rule that the company verifies the signature against the terms it
   issued, with the observation that a signature checked only by the agent
   protects nobody when the agent is the party that was misled.
4. A way for a company to require a signed approval that a version 1.0
   agent understands, with the observation that the community client
   drops unknown members of an operation and treats a decline as final.
5. What each kind costs a company: for the smart-account kind a node and
   an answer that depends on the chain's state at that moment; for the
   passkey kind nothing but the registered key.
6. Open and not solved by the prototype: how the user's key or account is
   registered with the company, and that one account links the user
   across companies.

**To x402, separately, on its transaction-proof method:** the remark that
on networks with EIP-7708 the receipt does carry a log for an internal
native transfer, so the call trace the specification requires could be
replaced by a rule on that log, and that such a rule must say what
several matching logs in one transaction mean.

## 9. Decisions for the Chairperson

1. Whether to accept the three recommendations of section 1.
2. Whether anything goes upstream, to the Personal Agent Protocol or to
   x402 (section 8). Until this is answered, nothing is sent.
3. Whether requirement 1 covers a bounded, revocable session key held by
   another party. Asked on 2026-12-19; it decides whether shape C can
   ever go beyond a prototype, and it also concerns feature 69 as built.
4. Which of the four fixes of section 6 to schedule. The first was asked
   on 2026-12-19.
5. Whether to add the row of section 7 to the feature universe and its
   leadership page.
6. Whether phase 30 closes with this report.

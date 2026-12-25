# Phase 33: a spending limit the chain enforces for the agent, the backlog, and agent payments outside Expo Go

This file is the record of phase 33. The CTO wrote the plan on
2026-12-25, after the Chairperson's message of that day, word for word:
"can you also prepare phase 33 in the meantime". That message named no
subject, so the CTO proposed one (parts 1 to 4 below) and named two
other subjects the phase could have instead. The Chairperson's answer,
the same day, word for word: "phase 33 approved, okay to start the
other two outstanding tasks mentioned in phase-33.md under "Two other
subjects the phase could have instead"".

The CTO reads that answer as follows. Parts 1 and 2 have the go. Part 3
keeps its own condition, which the plan states and the answer does not
lift: it starts only if the design document of item 6 recommends a go
and the Chairperson agrees to it then. Part 4 is a list of decisions
that stay with the Chairperson. The two other subjects are approved to
start as well; the plan said each "would get its own plan", and those
plans are parts 5 and 6 below, written by the CTO after the answer and
not yet seen by the Chairperson. The limits stated for every step
apply to all six parts. The answer does not say that phase 32 is
closed, so phase 32 stays open until the Chairperson says so; the
record of anything that repairs or shows a slice of phase 32 goes on
in docs/phases/phase-32.md until then.

## Where the phase would come from

Phases 30 to 32 took agent payments from an evaluation to an MVP on a
test network. The personal agent buys from a shop under the Personal
Agent Protocol or under x402; the user approves the exact terms in the
wallet; x402's own reference facilitator and server and the protocol's
community agent have each been paid by the emulator's real wallet
(docs/phases/phase-32.md, p32-5e and p32-6h); the warnings a hostile
request should raise have been seen on a device.

What that MVP does not have is the part that would make it this
wallet's own: in every run so far THE USER APPROVES EACH PAYMENT ON THE
PHONE. An agent that has to wake its owner for every purchase is a
slow checkout, and any wallet can offer it. Account abstraction is the
project's differentiator (requirement 3), and what it can add here is a
mandate: the user grants the agent a budget once, and the chain, not
the agent's good behaviour, keeps the agent inside it.

The phase 30 evaluation looked at exactly this ("shape C") and
recommended against going beyond its prototype
(docs/PERSONAL_AGENT_DECISION.md, section 4). Its reasons, and what has
changed since:

- No deployed policy adds amounts up: the call policy checks each
  transfer on its own and the rate limit counts operations, so a
  mandate of "5 USDC a week" bounded nothing (PA-C1, observed live).
  UNCHANGED. This is the question the phase would have to answer.
- Whether requirement 1 allows a key held off the phone was open.
  ANSWERED by the Chairperson on 2026-12-19 (AGENTS.md, "Requirement 1
  and session keys"): a session key is outside the seed tree and may be
  held by another party; the preferred form is that the other party
  makes its own key and the wallet installs a grant for its address,
  and the wallet says on screen what a grant does not limit.
- The same section lists five conditions under which the CTO would
  propose shape C: a separate account for each mandate, funded with the
  mandate's total and no more; the agent's own key; a grant built from
  the wallet's own template with a fee budget and a short expiry; a
  revoke that does not wait behind another pending operation; and, for
  a real fix, a contract that sums amounts over a period. The first
  four are in reach with what is deployed. The revoke was built in
  phase 31 (p31-3a, p31-3b; not yet seen on a device).

## The plan (proposed by the CTO on 2026-12-25)

Limits for every step, as in phases 31 and 32: test networks only; no
hosted component; third-party code only at a pinned commit, in an
isolated folder, after its source has been read, never as a dependency
of the app or the engine; nothing is posted anywhere without the
Chairperson; a run with an AI model states its model, limits and
likely cost first; no contact with ZeroDev or Offchain Labs.

Part 1, what phase 32 leaves unseen (needs no decision; device passes
need the emulator's window in front):

1. On the emulator: the notice of p32-7g and the waiting line of
   p32-7i (a request that expires while its answer is being carried
   out); the forms of p32-1e's sixteen that have not been run again
   since slice p32-7c changed words of the payment line; the refusals
   of p32-6c; the revocations of p31-3a and p31-3b.
2. The smart account in the development build, once the Chairperson
   has typed a bundler address into its throwaway wallet (the
   Chairperson's answer of 2026-12-25).
3. The documents read against phase 32 and corrected where they
   differ (since p32-7b the purchase card and the payment line need no
   switch and act on every request on a test network): docs/DEMO.md,
   docs/THREAT_MODEL.md, docs/PERSONAL_AGENT_DEMO.md, feature row 100
   and the leadership page.

Part 2, the question (reading and simulation only; no code under app/
or packages/):

4. What can add amounts up today. Each candidate is read at source, at
   a pinned commit, and checked on Ethereum Sepolia with read-only
   calls before anything is said about it. The candidates the CTO
   knows of, none of them verified yet for this purpose:
   - the token's own allowance: the account approves the agent's own
     address for the mandate's total, and the token contract subtracts
     every transfer from it. This needs no module and no session key,
     and it bounds the total by construction; what it does not bound
     (the payee, the time, the fee) has to be established;
   - a separate account for each mandate, funded with the total and no
     more, with a grant for the agent's own key that limits the payee,
     the amount per transfer, the count and the expiry (condition 1 of
     the decision document);
   - whatever policy or module for a spending limit over a period has
     been published for Kernel v3.3 or for ERC-7579 accounts since
     2026-12-19, and the comparable mechanisms of other account
     stacks, read only to learn how they add up. Whether any is
     deployed on a network the wallet uses, and audited, is not known
     to the CTO and is part of the question.
5. A threat analysis of each shape that survives item 4, in the form
   of docs/PERSONAL_AGENT_THREATS.md: what whoever holds the agent's
   key can take, in one operation and over time; what a hostile shop
   can make the agent do; what the user sees; how a revoke can be
   delayed.
6. A design document, docs/AGENT_MANDATE.md: the shape the CTO
   recommends, what the wallet would show before the user grants it,
   what the grant does not limit, how it ends, and a go or no-go
   recommendation for the Chairperson.

Part 3, a prototype outside the app (only if item 6 recommends a go and
the Chairperson agrees; scripts/prototypes/, a throwaway account,
Ethereum Sepolia):

7. The mandate installed for a key the agent made itself; Scout buying
   from the mock company under both protocols WITHOUT a prompt on the
   phone, inside the budget; each way of exceeding it refused by the
   chain and not by the program (a transfer too large, a payee not
   named, one more purchase than the budget holds, a batch of
   transfers, after the expiry, after the owner's revoke); every
   receipt read on two nodes.
8. The same against x402's own reference facilitator and server, as in
   p32-5e, with the agent's key paying.

Part 4, decisions that stay with the Chairperson:

9. After item 6: whether the mandate goes on to a prototype (part 3),
   and after part 3, whether it becomes a feature of the app in a later
   phase. A feature in the app would add a screen that grants, shows
   and ends a mandate, and is not part of this plan.
10. Whether a person practised at attacking language models tests the
    model brain (carried from phase 32, item 8).
11. The decisions carried in AGENTS.md that this phase would touch if
    they were answered: the audit firm and its scope (a new contract,
    if one turned out to be needed, would have to be in it), and the
    comment on the Personal Agent Protocol's issue 71.

## What the plan would cost, as far as it can be said now

Parts 1 and 2 spend no money except the Chairperson's credits for the
work itself and test coins: a few test USDC and a little test ETH on
Ethereum Sepolia, from the accounts that paid in phase 32. Part 3
needs a throwaway account funded with test coins (small top-ups of
throwaway test accounts need no asking; they are recorded). No part
needs a run with an AI model; if one is wanted for part 3, its model,
limits and likely cost are stated first, as before.

## What the plan does not do

It adds no feature to the app and changes no contract. It does not
write a new policy contract: if item 4 finds that only a new contract
would do, the phase ends with that finding and a recommendation,
because a contract of the project's own needs an audit that is not yet
arranged. It does not touch a main network.

## Two other subjects the phase could have instead (as proposed; both approved to start on 2026-12-25)

The CTO recommends the plan above. If the Chairperson prefers, either
of these could be phase 33 in its place, and each would get its own
plan:

- The backlog that phases 29 to 32 carried open: parallel sends seen
  with a slow or scripted bundler, the fee margin decoded against the
  fee shown, the "pay the fee in USDC" review at a gas price near
  zero, the keyboard in a development build, the remaining Spanish
  strings (AGENTS.md, "Carried open from phase 29").
- Agent payments as they are, made ready to be shown outside the
  emulator: the development and release builds, iOS, TalkBack and
  Spanish for the purchase card and the payment line. Much of this
  waits on decisions already listed as open (a real phone, the release
  signing key).

## Part 5, the backlog (the CTO's plan of 2026-12-25, after the approval)

The items are those AGENTS.md carries open from phases 28 to 31. Each
is taken to "seen" or "repaired and seen", or is written down as
waiting on a named outside input. Engine and offline work first, device
passes when the emulator's window is in front.

12. The fee margin: the limits signed in real operations decoded and
    compared with the fee the wallet showed (by script, reading
    operations already on Ethereum Sepolia; no key).
13. "Pay the network fee in USDC" on Ethereum Sepolia while the gas
    price is near zero: the charge rounds to 0 and the engine refuses
    an approval of 0. Establish what the paymaster needs in that case,
    repair, and show it by simulation and then by one send.
14. Parallel sends (feature row 26) seen for real: two to four
    operations waiting at once, the refused fifth, Max and the
    set-aside note beside a waiting operation, the guard's refusal on a
    screen other than Send, a dropped operation. This needs a bundler
    that holds operations back; see "One question" below.
15. The paths the lane guard does not cover (the session-key paths;
    an old unchecked operation counting as free), read and either
    guarded or stated on screen. Whether every smart-account confirm
    gets a notice when its operation takes a dropped one's place is a
    question already put to the Chairperson and not answered; the code
    for it is not written before the answer.
16. The keyboard in a development build on Android (the window did not
    resize in p32-4a) and the sixteen forms not checked on iOS.
17. Home's frame left 136 px short after one path through Apps; taps
    not answered during the "Approved" line, measured in a build.
18. Spanish: the strings still English for size, the twelve entries
    that quote an English phrase, and the fixes of p29-Q seen on a
    device. Every string stays an unreviewed draft: a native reviewer
    is on hold by the Chairperson.
19. The lines of phase 28 never seen on a device that need no guardian:
    the subscription and DCA Start lines, the cold-signing "submit"
    line, the Bridge quote's 60-second sentence. (The passkey and
    guardian-recovery paths wait: setting up guardians is not
    approved.)
20. Seed import on Android, in the development build's throwaway
    wallet.
21. From phase 31: the rule of p31-10 against a real node's error
    answer; the EIP-7702 set-code and guardian approveWithSig
    transactions brought under the broadcast wrappers; the
    demonstration's settlement submitter and a node's "not known".

Not in part 5, because each waits on the Chairperson (AGENTS.md lists
them): the Bitcoin protect-only slice and signet coins, Tropic Square,
address screening, the duress wallet's section 8.5, whether Lend
accepts an EIP-7702 owner, a native Spanish reviewer, the fiat
off-ramp, the disclosure decision.

## Part 6, agent payments outside Expo Go (the CTO's plan of 2026-12-25, after the approval)

Everything stays on the development Mac: the Chairperson's standing
instruction is to validate on the emulator, local builds included, and
to hold work on a physical phone.

22. The purchase card and the payment line in the development build:
    Path 2 with the regular account of a throwaway wallet (it needs
    test USDC and no bundler), then Path 1 and Path 2 with its smart
    account (it needs a bundler; see "One question" below).
23. A release build on the emulator (docs/RELEASE.md, section 11.3)
    with a throwaway wallet: the card and the line present on a test
    network, absent on a main network, no development menu or log box.
24. The iOS Simulator: the same runs as item 22.
25. TalkBack on the purchase card, the payment line, each warning and
    the sheet's footer, with the findings repaired.
26. Spanish for the purchase card and the payment line: establish
    which of their strings are translated, and draft the rest.

Not in part 6: a physical phone (on hold), the release signing key and
a store build (the Chairperson's, open).

## One question the two added parts raise (put to the Chairperson on 2026-12-25)

Items 14, 22 and 24 need a bundler for a throwaway wallet. The
Chairperson's answer of 2026-12-25 was that the bundler address may be
entered into the development build's throwaway wallet, and that the
Chairperson types it if the secrets rules give an agent no way. The
CTO proposes a way in which nobody types it and the app never holds
it: a small forwarding program of this project, kept under
scripts/testnet and started in the one way the secrets rules already
allow for a script that needs the bundler address (rule 3 of
docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md), which listens on the
development Mac only, passes on the bundler's methods and nothing
else, and never prints the address. The throwaway wallet is then given
the forwarder's local address, which is not a secret. The same
program, told to hold operations back for a stated time, is the slow
bundler of item 14. What it would change: while it runs, any program
on the development Mac could send operations through the project's
bundler account without knowing its address. The CTO takes this as a
new use of the rule and does not start it without the Chairperson's
word.

## Entries

### The opening (2026-12-25)

Opened by the Chairperson's answer quoted at the top. At the opening:
the last code commit is c30828d (slice p32-7i of phase 32); engine
1,563, app 13,892 across 74 suites, repo suites 2,276 across 15. The
emulator is running with its window in front (the Chairperson,
2026-12-25), Metro serving the app as of 8b5b14e.

### p33-4 (2026-12-25): what can add an agent's payments up on the chain today (item 4; reading and read-only simulation; no code)

Done by one Opus agent, read-only: public repositories cloned into the
session scratchpad and read as text (nothing in them was run), and
calls to a public keyless Ethereum Sepolia node limited by the agent's
own helper to eight reading methods (eth_call, eth_simulateV1 with
state overrides, and six that read the chain id, blocks, code, storage
and balances). Nothing was sent, installed or posted. The full report, with a commit for every repository read and a
line reference for every statement, is the git-ignored
.local/p33/p33-4-reading.md; its scripts and their outputs are in
.local/p33/p33-4/.

**The finding.** Two families of contracts that are deployed today add
an agent's payments up on a Kernel v3.3 account as this wallet builds
it, with no contract of the project's own. The project's documents
did not know this: docs/PERSONAL_AGENT_THREATS.md says that closing
the batching gap "means a new contract and its audit" (section 1,
point 2) and "needs a new contract, written or adopted, deployed and
audited" (section 7.5), and of Smart Sessions "Not built, not
evaluated for Kernel v3.3". Both families are deployed and were
evaluated here on Kernel v3.3; what is still missing of that sentence
is the audit of the code as deployed (below).

1. **Rhinestone's Smart Sessions, installed as a validator of the
   account**, with its ERC20SpendingLimitPolicy (a total for the life
   of the session, which counts every call of a batch) and its
   UniActionPolicy (the payee fixed). Simulated on Sepolia: with a
   limit of 8 test USDC to one shop, 3 was paid, then a batch of 2 and
   2; 2 more was refused; a batch of 0.5 and 0.6 was refused (8.1);
   1 to another address was refused; an approve was refused; 1 more
   was paid (exactly 8); one base unit more was refused; after the
   owner's removeSession nothing passed. What it lacks: a period (the
   total is for the session's life only); the account pays the network
   fee, so a holder of the key can spend the account's ETH on fees
   unless a gas policy or a paymaster bounds it (argued by reading,
   not simulated); its ERC-1271 path cannot count amounts, so it does
   not serve x402's `exact`; its core contract is under AGPL-3.0.
2. **MetaMask's DelegationManager (ERC-7710), installed as an executor
   of the account**, with its enforcers for a total per period, a
   total for the life of the mandate, the payee and an end time.
   Simulated on Sepolia: with 5 test USDC a day, 8 in all, one shop
   and three days, 2 and 2 were paid, a third 2 refused, another payee
   refused, a batch refused (single calls only), an approve refused,
   1 more paid (5 that day); next day 2 paid and 2 more refused (8 in
   all); after the end time nothing; the owner's disableDelegation and
   the uninstall both ended it. The agent pays the network fee itself.
   The redelegation to a facilitator that x402's specification
   describes for ERC-7710 also worked in simulation. Two risks of its
   own: ONCE THE EXECUTOR IS INSTALLED, ANY DELEGATION THE OWNER SIGNS
   IS A POWER OVER THE ACCOUNT (in simulation a delegation without
   caveats moved 90 test USDC and installed a module), so a wallet
   that installs it must refuse to sign such typed data for anyone but
   itself; and one key (the manager's owner on Sepolia, an address
   without code) can pause every redemption, though it cannot move
   funds.

**The other candidates, by the agent's reading.** The token's own
allowance bounds the total but not the payee, never expires, and
lowering it can be front-run (in simulation 8 was taken against an
intended 5). Permit2 adds an expiry but not a payee. Coinbase's spend
permissions cannot be used from a Kernel account (its spend reverts,
simulated). ZeroDev has published nothing since phase 30 that adds
amounts up (its call policy v0.0.5 still checks each call of a batch
alone; a reproducible source for it is now on a branch of ZeroDev's
repository, not merged, not compiled here). One candidate was added:
x402's own batch-settlement contract, deployed on Sepolia, in which
the user deposits a budget for ONE shop and the agent signs vouchers;
the payee is fixed by the contract and the total by the deposit, the
user's way out is a timed withdrawal during which the shop can still
claim, and it serves only x402's batch-settlement scheme, not `exact`.

**What fits neither protocol of the demonstration as it is.** Path 1
of the Personal Agent Protocol, as this project implements it, asks
the account for an ERC-1271 signature for each purchase, which no
bounded mandate lets the agent give. x402's `exact` with ERC-3009
needs the payer's signature for each payment; the ERC-7710 method of
x402's specification fits the MetaMask shape, but x402's reference
code does not implement it at the project's pinned commit or at its
head of 2026-12-23 (the agent's search of the reference's source; not
repeated by the CTO).

**Not established** (the report lists nine; the three that matter
most): whether the code that is deployed was audited (for Smart
Sessions, MetaMask's v1.3.0 and x402's batch settlement the audit
reports in their repositories name commits older than the deployed
code); anything a bundler does (every Smart Sessions operation was
handed to the EntryPoint by a stand-in address in simulation, so a
real bundler's acceptance under ERC-7562 and the fee are untested);
x402 with a mandate from end to end. Main networks were not read,
except for two byte comparisons of code.

**What the CTO checked.** Read the helper and the two simulation
scripts before running them (the helper refuses every method outside
its list; the scripts import only this repository's engine build and
its noble libraries, and make their own throwaway keys). Ran scripts
04 and 05 again, on block 12412585: every line of both outcomes above
came out as the agent reported, with the same refusals (the account
ended at 92 test USDC and the shop at 8 in both). Read at the cloned
sources: the three Smart Sessions addresses in Rhinestone's module-sdk
(src/constants.ts) and the three MetaMask addresses under v1.3.0 in
the framework's documents/Deployments.md, the commits of both clones
(f5aaf86 and b4b8c41) and their origins; that
SmartSession.isValidSignatureWithSender is a view function; that
pause is owner-only and redeemDelegations is the entry point. Not
checked by the CTO: the audit reports, the byte comparisons of
deployed code with the repositories, the other candidates'
simulations, and the search of x402's reference.

**Corrections owed to the project's own documents** (made with the
design document of item 6, not here): the passages of
docs/PERSONAL_AGENT_THREATS.md quoted above and its statements that
the ERC-7710 method needs a delegation manager that Kernel lacks (one
can be installed as an executor); the comment in
packages/chains-evm/src/kernel-permissions.ts that call policy v0.0.5
has no published source.

**Next.** Item 5, the threat analysis, for three shapes, each on a
separate account that holds only the mandate: the MetaMask executor,
Smart Sessions, and x402's batch settlement.

### p33-13 (2026-12-25): "Pay the network fee in USDC" at a gas price near zero (item 13; offline, with read-only calls)

Commit fe14882. Built by one Opus agent in an isolated worktree
(wt-p33-13 at 579c518) and verified by the CTO in another (wt-v33-13
at 3de385e).

**The fault** (phase 29, finding 1). The source "Pay the network fee
in USDC" (Pimlico's ERC-20 paymaster through ERC-7677) shows and
approves a maximum: the engine's bound on what the paymaster's postOp
can charge (erc7677MaxTokenCharge, which rounds down exactly as the
contract does) plus 25 percent. On Ethereum Sepolia the max fee was
some tens of wei per gas, the bound was 0, the maximum was 0, and the
engine refuses to build an approval of 0
(erc7677TokenApproveCall: "The paymaster approval must be a positive
amount"), so every Review failed.

**What the paymaster needs in that case** (the agent's read-only
eth_calls on Ethereum Sepolia at blocks 12412478 and 12412479, with
balances and allowances set by state overrides and a postOp context
the agent built at a rate of its own choosing; not repeated by the
CTO). The verified source of the deployed paymaster
(SingletonPaymasterV7._postOp, fetched from Sourcify) always calls
transferFrom, also for a charge of 0. The test USDC's transferFrom of
0 succeeds with an allowance of 0 and of 1; of 1 it needs an allowance
of 1. The paymaster's postOp at a charge of 0 succeeds with an
allowance of 0 or 1; at a charge of 1 it reverts with an allowance of
0 and succeeds with 1.

**The change.** app/src/wallet/token-gas.ts: the maximum shown and
approved is never below one base unit of the fee token
(erc7677ApprovalForBound; ERC7677_MIN_APPROVAL_BASE_UNITS). A bound of
1 or more gives the figure of before. Both rules of the source still
hold: the approval equals the maximum shown, and both are at least the
true charge. The engine is unchanged (its bound stays exact, and it
still refuses an approval of 0). When the bound is 0 the worst-case
hint of the Review ends with one more sentence: "At this gas price
that worst case is less than the smallest unit of USDC, so the maximum
shown and approved is one smallest unit, 0.000001 USDC, and that is
the figure the final terms are checked against." (new string
tokenGas.erc7677.belowOneUnit, with a Spanish draft). The Review then
reads "up to 0.000001 USDC".

**Verification.** The whole offline runner in the CTO's worktree with
the patch applied: engine 1,566 (three new tests that pin what the
repair relies on: a bound of 0 at 1 to 76 wei per gas, final terms
with a bound of 0 accepted under a maximum of 1 and refused above it,
an approval of 1 built and of 0 refused); app 13,910 across 74 suites
(check-token-gas 285, with 15 new checks and one mutant for a quote at
about 55 wei per gas; check-i18n 468); repo suites 2,276 across 15;
all green. Twelve mutations by the CTO, each caught by at least one
failing check: the floor removed, set to two units, added to every
bound, lowering a bound of 1, the headroom dropped, the old formula
kept at the quote, the hint's condition inverted or never met, the
hint showing the bound, the English sentence altered, the Spanish
sentence removed or equal to the English. The patch id was the same
in the agent's worktree, the patch file, the CTO's worktree and the
main index (507ea816e225).

**Not verified.** Nothing ran against a real paymaster service or a
bundler, or on a device: whether Pimlico's service returns final
terms for so small an operation is not known. The plan's "one send"
is still owed; it needs the gas price on Ethereum Sepolia to be near
zero at the time, or it shows only the unchanged path.

**Found beside the slice, not changed.** scripts/testnet/
token-gas-smoke.mjs computes its own displayed amount with the old
formula, so it would meet the same refusal at such a gas price. The
worst-case hint gives the max fee in gwei, which at these prices reads
"0.000000056 gwei".

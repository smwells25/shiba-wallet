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

### The thirteenth push, of one commit (2026-12-25)

3de385e (the record of the twelfth push, a record of phase 32) was
pushed alone, after the whole runner with the bundle in the main
checkout on 2429fb9 (engine 1,566; app 13,910 across 74 suites; repo
suites 2,276 across 15; all green), the secret scan of the trees of
3de385e, fe14882 and 2429fb9 (clean) and the CTO's search of the 487
added lines and of the commit messages with nine patterns, which
matched nothing. CI completed with success for 3de385e. THE COMMITS OF
PHASE 33 ARE NOT PUSHED: the Chairperson's approval of 2026-12-21 was
for phase 32's commits, and whether it extends to this phase has been
put to the Chairperson.

### p33-5 (2026-12-25): the threat analysis of the three shapes (item 5; reading and read-only simulation; no code)

Done by one Opus agent under the limits of item 4. Its analysis, in
the form of docs/PERSONAL_AGENT_THREATS.md (seven questions for each
shape, threat tables MA-, MB- and MC-, a comparison that includes
doing nothing more), is the git-ignored .local/p33/p33-5-threats.md;
its four scripts and their outputs are in .local/p33/p33-5/.

**What it adds to item 4.**

- MetaMask's DelegationManager as an executor: the mandate account's
  ETH is out of the agent's reach (a transfer carrying 1 wei and a
  plain ETH payment were refused); a payment placed before the owner's
  disable in the same block goes through, so what an ending can lose
  is the current period's remainder; with the manager's pause set by a
  state override, payments stop and the owner's disable and uninstall
  still work; a signature cannot cross from one account to another of
  the same owner, and a raw signature of the owner key is refused.
- A SIGNATURE MADE BEFORE A MODULE IS INSTALLED WAKES WHEN IT IS
  INSTALLED, in both families: a delegation without conditions signed
  for an account that had no executor was refused, and the same
  signature moved 90 of 100 test USDC after the executor was installed
  there; the same for a Smart Sessions "enable mode" digest. The app
  today signs both kinds of typed data for a dApp on a smart-account
  connection with the general card (app/src/wallet/walletconnect.ts,
  eth_signTypedData_v4: it refuses guardian data only), and refuses a
  dApp's request that the account call itself, so a dApp cannot
  install either module.
- In x402's ERC-7710 form the agent's onward delegation to the
  facilitator was redeemed three times; with a limit of one use the
  second was refused.
- Smart Sessions: the fee drain is real (two operations that moved no
  USDC sent 0.93 of the account's 1 ETH to an address the key holder
  chose) and has a deployed remedy (SimpleGasPolicy, which item 4 had
  not found; with it the same operations were refused); the owner's
  removal of a session placed FIRST in a bundle did not stop a session
  payment placed after it.
- x402's batch settlement: a Kernel account's deposit by ERC-1271
  works; the shop can claim the whole deposit while the user's
  withdrawal waits; an old voucher also covered a later top-up; the
  agent's key can occupy the one withdrawal slot so that the user
  cannot start a withdrawal (the shop's refund still worked).
- Eight places where item 4's report was wrong or imprecise, the first
  being that SimpleGasPolicy exists on Sepolia.

**Its recommendation:** the MetaMask shape to a prototype; the channel
as a fallback for x402 alone; Smart Sessions not taken further.

**Not established** beyond item 4's list: the deployed
ERC20TransferAmountEnforcer, which holds the mandate's total, matches
no published source (not verified on Etherscan for Sepolia, no
Sourcify match on Sepolia or chain 1); every rating of likelihood and
impact is a judgement.

**What the CTO checked.** Read the imports of the four scripts, then
ran 02, 03 and 04 again (on blocks 12412687 and after): every outcome
named above came out as reported. Read at source: the lines of
walletconnect.ts that decide what typed data is signed, the comment
and rule that refuse a dApp's self-call (ADR D6, slice p31-2), and,
in the DelegationManager's source, that a disabled delegation can be
enabled again by a call from the account (enableDelegation), which
the agent's analysis did not name and which became rule 6 of the
design document. Not repeated by the CTO: script 01 (the policy
addresses), the verification pages, the readings of the enforcers and
of x402's specification.

### p33-6 (2026-12-25): the design document and the recommendation (item 6)

docs/AGENT_MANDATE.md, written by the CTO from items 4 and 5. Its
recommendation: GO for a prototype outside the app (part 3) with
MetaMask's DelegationManager on a throwaway mandate account on
Ethereum Sepolia, under six rules; NO-GO for a feature in the app
now; and, whatever is decided, a repair to the app that refuses the
two kinds of typed data on every dApp connection. It says that item 8
of the plan (the same against x402's own reference facilitator and
server) cannot be done with this shape, because x402's reference does
not implement the ERC-7710 method. The three decisions it asks of the
Chairperson are its section 12. Part 3 does not start before the
Chairperson's answer.

With it, dated notes in docs/PERSONAL_AGENT_THREATS.md (section 1,
point 2; section 7.5; section 7.3, the bullet on x402) and
docs/PERSONAL_AGENT_DECISION.md (section 4, condition 5) say that
"no deployed contract adds amounts up" is out of date, and the
comment in packages/chains-evm/src/kernel-permissions.ts on call
policy v0.0.5 names the branch on which ZeroDev has since published a
source for it (the CTO saw the branch and its commit 8379f57 in the
cloned repository; nothing was compiled).

### p33-12 (2026-12-25): what was signed, against the fee the Review showed (item 12; read-only; no code)

Done by one Opus agent with reading methods only on a public keyless
Ethereum Sepolia node; its report, scripts and outputs are in the
git-ignored .local/p33/p33-12/. It closes "NOT VERIFIED: the signed
limits against the displayed fee (the handleOps calldata was not
decoded)" of phase 29.

**The answer: in every case that can be tied to a Review, what was
signed is at or below the fee shown, and the margin was not signed.**
The agent found the twelve self-paid operations of Account 1's smart
account 0xD31c2C54F21684eE2026a6C41e391130BdEeD8FA in blocks 12,365,000
to 12,372,000 (root lane 0, sequences 43 to 53, and lane 1, sequence
0), each a send of 0.00001 test ETH to the Burn contact, decoded each
handleOps call by hand, and recomputed each operation's hash by hand
and with the engine (equal to the hash in the event for all twelve).

| Operation | Transaction, block | Signed gas (verification / call / pre-verification) | Max fee | Signed maximum | Fee shown | Charged |
|---|---|---|---|---|---|---|
| lane 0, sequence 43 (p29-emu1, the recorded case) | 0xe7ebef0078669e2468d9f982b2c49dca6722de1398bac59d6175cc5669b9771a, 12367650 | 317,165 (221,170 / 23,647 / 72,348) | 54 wei | 17,126,910 wei | 17,298,198 wei | 5,690,432 wei |
| lane 0, sequence 52 (p29-emu2) | 0xc444dfe9493af1ede9dc26607d65ecdee1a5e697d96684ab7f3612c28c56b7ca, 12368210 | 317,165 | 84 wei | 26,641,860 wei | 26,908,308 wei (worked out from the recorded sentence; the figure itself was not recorded) | 10,087,584 wei |
| lane 1, sequence 0 | 0x374f4bdc6511ad9cf55441954c04966ecf3fc09d24bf7d0f0d1bf07b6857a2a7, 12367878 | 490,466 | 60 wei | 29,427,960 wei | not recorded | 9,270,976 wei |

In the recorded case the signed gas is exactly the "bundler's
estimate" of the sentence (317,165), not the estimate plus the margin
(320,337), and the signed max fee is the 54 wei shown; the difference
between shown and signed, 171,288 wei, is the margin of 3,172 gas at
54 wei. So the sentence's promise held: "Nothing above this amount is
ever signed. The margin is not part of the signed operation, so it is
never charged." The nine other operations carry the same 317,165 gas
at 54 to 76 wei, but no Review figure was recorded for them (the pass
evidence was lost with the scratchpad on 2026-12-24), so they have no
verdict.

**The most the EntryPoint can charge** (the agent's reading of
EntryPoint v0.7 as verified on Sourcify): the prefund is the sum of
the signed gas limits times the max fee; the 10 per cent penalty on
unused execution gas is added to the gas used, and the charge is
capped at the prefund, so the penalty cannot lift the charge above the
signed maximum.

**Why, from the code** (the agent's reading, with lines; the CTO read
the guard itself): the fee shown is (estimate + 1 per cent, rounded
up) × max fee (app/src/wallet/aa.ts, aaQuoteGasFromEstimate); the
limits signed come from the estimate made at sending, without the
margin; before signing, signedFeeGuard refuses when the fees differ
from the reviewed ones or when the EntryPoint's own prefund formula
gives more than the fee shown. The same guard is on the passkey,
recovery, cold-signing and multisig paths.

**Found.**

1. Two kinds of operation are outside that guard, by design: one with
   a paymaster (the guard returns early; the token-fee paths have a
   bound of their own, not examined here) and one signed by a session
   key (no fee is shown for it at all, and whether the grant's policy
   bounds its gas was not examined).
2. The sentence's "gas limits from the bundler's estimate" can include
   the wallet's own 40,000 gas of headroom for the deposit (by reading
   the code; for the lane-1 send the signed 394,471 would be the
   bundler's 354,471 plus 40,000). A point of wording only: the figure
   is still what was signed.

**Not established:** the Review figures of the ten operations without
a record; the deposit before each operation (the public node refuses
historical state); any operation with a paymaster, a passkey, a
guardian, a multisig or cold signing as it is on the chain; any main
network.

**What the CTO checked.** On the same public node: the recorded
transaction is in block 12367650 with status 1, its call data holds
the three signed gas fields and the fee field of the table (221,170
and 23,647; 72,348; priority 4 and max 54), and its event gives the
sender and a charge of 5,690,432 wei for 258,656 gas; 317,165 × 54 is
17,126,910, below the 17,298,198 the Review showed. Read
signedFeeGuard in app/src/wallet/aa.ts. Not repeated: the other
eleven decodings, the hash recomputation, the EntryPoint reading.

### p33-3 (2026-12-25): four documents read against phase 32 (item 3; documents only)

Commit made from the patch of one Opus agent (patch id 040116dbd25f,
the same in the agent's worktree wt-p33-3 at 2429fb9 and in the main
index at a12b51a; 4 files, 137 insertions, 42 deletions). The agent
read docs/DEMO.md (step 57 and the rough edges),
docs/PERSONAL_AGENT_DEMO.md, docs/THREAT_MODEL.md (the rows on
WalletConnect requests: T-12, T-13, T-15, T-60, and two cells of
section 1.1) and docs/FEATURE_UNIVERSE.md (row 100 and section 15)
against the record of phase 32 and the code, and corrected what
differed; its hand-back lists every change with the entry or the line
that establishes it. No status of a feature and no rating of a threat
changed. No sentence that a check pins was changed. The whole runner
in the agent's worktree: engine 1,566; app 13,910 across 74 suites;
repo suites 2,276 across 15; all green.

**What the CTO checked.** Read the added lines of docs/DEMO.md whole
and compared six of the agent's citations with the record and the
code (the swipes of p32-7d, three block numbers, the order's ten
minutes, the bound of twenty approvals in the payment line's module):
all as cited. The other three documents' changes were read in the
agent's list, not line by line.

**Left for a decision or a later pass** (the agent's list): whether
the findings of phases 28 to 32 are added to the findings register of
docs/THREAT_MODEL.md, which stops at F-97 of phase 27; feature row 78
(WalletConnect), which does not yet reflect slices p32-1k, p32-1j and
p32-7i; three statements of docs/PERSONAL_AGENT_DEMO.md that the
agent could not confirm either way (a contact entry for the company's
payee, the presenter page's explorer link, the missing mention of the
invisible-characters warning). THE LEADERSHIP PAGE IS STILL NOT
UPDATED for row 100.

**Three slips in the record of phase 32, found by the agent.** The
entry p32-7h named the payment line's module at a path that does not
exist (corrected there; the module is
app/src/demo/agent-purchase/payment-line.ts). The table of the sixth
push says nothing is left of item 3, while p32-3c's own list of what
was not seen still stands (a kept connection, the one-wei cap and the
cut trial with the regular payer, an account with delegated code, a
smart account not yet deployed). p32-7d's finding 4 calls the Tools
button over the payment line "p32-1l's finding 7 again", which said
only that the button lay over the sheet's content and caught a tap.

### p33-1a (2026-12-25 and 26 UTC): on the emulator, the app as of fe14882: the USDC-fee Review of p33-13, and the notice of p32-7g (items 1 and 13; no code)

One Opus agent drove the emulator (its window in front), Expo Go and
the emulator's real wallet, with Metro now served from the scratchpad
worktree wt-app38 at fe14882 in place of wt-app37. The scripted brain,
no model, no settlement, no key of the project; no file of the
repository was changed. The masked evidence (218 files: screens,
consoles, chain readings, helper scripts) is in the git-ignored
.local/p33/p33-1a/. Times are UTC.

**p33-13, the Review: SEEN word for word; the send: REFUSED BY THE
BUNDLER, TWICE; nothing was sent.** With the network's base fee at 21
to 22 wei per gas, the Review of 0.00001 test ETH to Burn from Account
1's smart account with "Pay the network fee in USDC" showed "NETWORK
FEE (PAID IN USDC)" "up to 0.000001 USDC", the approval of exactly
0.000001 USDC, and the worst-case hint ending "At this gas price that
worst case is less than the smallest unit of USDC, so the maximum
shown and approved is one smallest unit, 0.000001 USDC, and that is
the figure the final terms are checked against." (at 8b5b14e this
Review failed). After the fingerprint the app said "The network fee
rose. Please review again." and "The bundler refused the operation
because its minimum fee rose after you reviewed it, so nothing was
sent. Review it again: the new quote shows the higher fee.", with the
bundler's message "maxFeePerGas must be at least 275000027 (current
maxFeePerGas: 54)". The second Review again quoted 52 wei, and its
approval was refused the same way ("at least 192500027"). The account's
balances and its allowance to the paymaster (1.495048 test USDC, from
an earlier operation) are unchanged.

**Why, as far as the CTO could establish it afterwards.** The whole
USDC-fee route goes through the wallet's one bundler address
(app/src/wallet/token-gas.ts: the paymaster calls and the submission
both use bundle.bundler), and the quote's fees are taken over the
floor that address advertises. The CTO ran the existing read-only
probe scripts/testnet/paymaster-probe.mjs (default mode: nothing
signed, nothing submitted; started as rule 3 of the secrets rules
says) twice at about 00:40 on 2026-12-26: on the address as the app
uses it, pimlico_getUserOperationGasPrice answered 398 wei per gas in
all three tiers; with the provider parameter that selects Pimlico, it
answered about 55,000,000 to 60,500,000 wei. The refusal's wording is
that of Pimlico's bundler (the comment above bundlerFeeFloor in
app/src/wallet/aa.ts quotes it from Alto's source) and its figures are
of the second order of magnitude, not the first. So an operation that
carries Pimlico's token paymaster appears to be taken by a bundler
whose minimum fee is a hundred thousand times or more what the address
advertises to the wallet at these prices. THAT ROUTING IS AN
INFERENCE: nothing read here says how the provider chooses a bundler.
What is established: the quote of this route is priced over a floor
that the bundler which answers the submission does not honour, and
the advice "the new quote shows the higher fee" is untrue for it.

**What this means for p33-13.** The repair of p33-13 is correct as far
as it goes (a bound of 0 no longer breaks the Review) but it did not
reach the cause of phase 29's finding: at a proper fee for that
bundler the charge is not below one base unit (about 0.25 test USDC
for this send at 275,000,027 wei per gas and the rate shown), so the
quote was wrong before it was too small. Slice p33-13b takes this up.

**p32-7g, the notice: SEEN word for word, with a real payment.** In
the first attempt the payment sheet of Path 1 was approved 5 minutes
12 seconds after the request (the run had stopped waiting 12 seconds
earlier). The wallet sent it: transaction
0x85f14c83aba216dfbf73e00eb80c08ef560b86d195dcf7d8f8ed1a247042c4e6,
block 12412835, 0.25 test USDC from 0xD31c…D8FA to 0x16DA…aC5C. The
run found it at its fifth lookup and the shop completed the order.
The inbox said: "A request from Scout (personal agent, demonstration)
expired while the wallet was carrying out your answer to it. If you
approved a transaction, it may still be sent: check Activity." The
sent view said "Sent for Scout (personal agent, demonstration)." and
"Included on-chain — succeeded."

**p32-7i, the waiting line: NOT SEEN in three attempts, and the agent
found why.** WalletConnect's own client on the phone hands requests to
the app one at a time and holds the next until the pending one is
answered; when the pending one expires or its connection ends it does
not hand over the next (the agent's reading of the minified sign
client 2.25.0; not run on its own). A request that was already
waiting therefore reaches the app only after the wallet has answered,
which is when the hold ends. The line can show only for a request
that arrives fresh in the few seconds between the item leaving the
queue and the action ending, or for a request of the in-app browser,
which does not pass through that client. A trial would need a second
connection made beforehand that sends one signing request on a
signal, or an action made longer by a slow bundler. The same
behaviour narrows, for WalletConnect requests, the fault that p32-7i
guards against; it does not remove it.

**Other findings.**

1. On a dApp's payment sheet left open five minutes, the approval was
   refused before the fingerprint because the bundler's minimum had
   risen (120 wei against the 102 reviewed), with the advice "Review
   the operation again: the new quote shows the higher fee"; a dApp's
   sheet has no way to review again, and the request then expired
   (the inbox correctly said "expired before it was answered"). A
   late approval like that of p32-7f can fail this way.
2. Demonstration side: a kept connection cannot be resumed while
   another dApp's request waits on the phone (wallet_getCapabilities
   stays unanswered and the run gives up after 60 seconds); Ctrl-C
   during a pending request left the connection listed on the phone.
3. "Recent activity" showed five notices, and the first attempt's
   notice had dropped off by the end (that it is a fixed limit is the
   agent's inference).
4. Send does not remember the fee source (the smart-account switch is
   off again on reopening).

**The agent's slips.** Two approvals in step 1 where the brief said
one send (the second after the first was refused; neither sent
anything); a finger touch sent too early in the second attempt, so
its trigger came after the signature; one finger touch sent with no
prompt showing.

**What the CTO checked.** On the public node: the transaction's
receipt (status 1, block 12412835, one Transfer of 250000 from the
smart account to the payee), the balances now (17.232246 and
23.422598 test USDC) and the unchanged allowance of 1495048 to the
paymaster. In the kept screen dumps: the new notice, the Review's fee
row and the hint's last sentence, both refusals with their figures.
Searched the 218 kept files for a pairing link, a symmetric key, a
uuid, a URL with a long path and key-shaped strings: none.

**State left.** The emulator and its caffeinate running; Metro on
8081 from wt-app38 at fe14882; Expo Go on the real wallet's Home
(English, Account 1, Ethereum Sepolia, no WalletConnect connection,
the Google keyboard); wt-app37 still exists with nothing running from
it.

### p33-13b (2026-12-26): after a refusal that states a minimum fee, the next USDC-fee quote is priced over it (from pass p33-1a; offline)

Commit 124dd15. Built by one Opus agent in an isolated worktree
(wt-p33-13b at cd76dda) and verified by the CTO in another
(wt-v33-13b at cd76dda).

**The fault** is the first result of pass p33-1a: the quote of the
ERC-7677 route is priced over the floor the bundler address
advertises, the bundler that answers the submission wants far more,
and after its refusal the next quote was priced as before, so "Review
it again: the new quote shows the higher fee" was untrue and the send
could not complete.

**The change.** A new module, app/src/wallet/stated-fee-minimum.ts,
reads the minimum a fee-floor refusal states ("maxFeePerGas must be at
least N", "maxPriorityFeePerGas must be at least N", and Rundler's
"is X but must be at least Y") and keeps it in memory. sendAa learns
from a refused submission only when the quote used the ERC-7677 token
paymaster; the quote of that route (erc7677Facts in
app/src/wallet/token-gas.ts) is priced over the higher of the
advertised floor and the remembered figure, through the existing
quoteFeesOverFloor, so with its existing headroom of 100 per cent over
a floor and no second headroom. The rules:

- kept for two minutes, then forgotten (the code's own records say
  these floors move within seconds; an older figure can only overprice
  and never lowers a quote);
- kept for the chain, the bundler address and the paymaster the
  operation carried; the bundler address is kept only as the first 128
  bits of its SHA-256, because the address holds a key; a self-paid
  quote through the same address is not raised (the self-paid payment
  of p33-1a was accepted at 21 wei minutes after the refusals);
- taken only if it is a whole number of wei above the refused
  operation's own fee in that field and at most 1,000 gwei per gas (a
  limit proposed by the agent and kept by the CTO: no limit on fees
  existed to reuse; the highest minimum in the records is 275,000,027
  wei); a lower figure does not replace a live higher one;
- each fee field is remembered as the bundler states it. The priority
  fee is not raised unasked, because it, unlike the max fee, raises
  what is actually charged. A bundler that refuses the max fee and
  then the priority fee therefore costs three Reviews.

Nothing is signed that a Review did not show: signedFeeGuard, the
final-terms check of the ERC-7677 transport and "the approval equals
the maximum shown" are unchanged and are checked at the higher fee.
No string changed. The one-base-unit floor of p33-13 stays.

**Verification.** The whole offline runner in the CTO's worktree with
the patch applied: engine 1,566; app 13,947 across 74 suites
(check-token-gas from 285 to 320, check-aa from 540 to 542); repo
suites 2,276 across 15; all green. The agent reports that its two
checks of the fault ("the second Review is priced over the stated
minimum", "the second approval goes through") failed at cd76dda with
only the check changes applied. Eighteen mutations by the CTO:
seventeen caught (the life removed; the cap removed, which stops the
suite with an error and not with a failed check; a figure at or below
the fee sent taken; the key without the chain, without the bundler,
without the kind of operation; the lower floor used; the fields
swapped; a lower figure replacing a higher; the parser accepting a
figure followed by letters; the key being the address itself; a
self-paid refusal learnt; the refusal swallowed; the advertised floor
dropped; the quote reading the self-paid scope; one key for every
bundler; learning against a constant fee). One is an equivalent
mutant: removing the test isBundlerFeeFloorRefusal before learning
changes nothing, because every message the parser reads already
passes that test. The patch id was the same in the agent's worktree,
the patch file, the CTO's worktree and the main index
(35c441a4e876).

**Known limits.** Up to three Reviews where the bundler refuses each
field in turn. With the existing headroom the next max fee is twice
the stated minimum, so the maximum shown is about twice the worst case
at that minimum (for the send of p33-1a, about 0.6 test USDC). A
Review made more than two minutes after the refusal is priced as
before and costs one more refusal. The sentence "the new quote shows
the higher fee" can still be untrue when the refusal states no figure
the wallet can use. NOT RUN against the real bundler, and not seen on
a device.

**Found beside the slice, not changed** (the agent's list): the same
advice may be untrue on other routes priced over the advertised floor
(sponsored operations, Circle's USDC fee, cold signing); none has
been seen to fail so. The advertised floor itself has no upper limit.
A fee-floor refusal during the estimate would be worded as a
paymaster refusal.

**The agent's slip.** It ran `npx eslint` on three files, which
downloaded eslint 10.17.0 from the npm registry into the user's npx
cache and ran it (it crashed on a plugin); the brief said to make no
network use. Nothing of the project was sent. The runner's own lint
step passed.

### p33-1b (2026-12-26 UTC): on the emulator, the app as of 124dd15: the repair of p33-13b against the real bundler (items 1 and 13; no code)

One Opus agent, the only one driving the emulator; nothing tracked by
git was changed. Metro was replaced by one from a new scratchpad
worktree, wt-app39 at 124dd15 (the old one from wt-app38 was stopped
by its process ids), and Expo Go was reloaded: the bundle had 2,487
modules where the one at fe14882 had 2,486, which fits the one new
module of p33-13b (the agent did not look for the module in the
bundle). The brief allowed at most three approvals, at most one
operation sent, and a fee of at most 2 test USDC.

**The trial.** Ethereum Sepolia, Account 1, the smart account, 0.00001
test ETH to the contact Burn, "Pay the network fee in USDC". The base
fee on the public node was 1,200 to 5,002 wei during the trial. Times
are UTC on 2026-12-26.

1. Review 1 (01:01): "up to 0.000004 USDC", "Worst case at
   0.000004048 gwei max fee". Approved at 01:02:43. REFUSED: "The
   network fee rose. Please review again.", with the bundler's "RPC
   error -32602: maxFeePerGas must be at least 22003142 (current
   maxFeePerGas: 4048) - use pimlico_getUserOperationGasPrice to get
   the current gas price (eth_sendUserOperation)".
2. Review 2 (01:03:37, at most 48 seconds after the refusal): "up to
   0.051027 USDC", "Worst case at 0.044006284 gwei max fee", which is
   exactly twice the stated minimum. THIS IS THE REPAIR OF p33-13b,
   SEEN: the quote after a refusal is priced over the figure the
   refusal states. Approved at 01:04:33. REFUSED, same title, with
   "maxPriorityFeePerGas must be at least 22000000 (current
   maxPriorityFeePerGas: 4)": the case the entry p33-13b lists as a
   known limit.
3. Review 3 (01:05:25): "up to 0.050975 USDC", "Worst case at
   0.044007818 gwei max fee". Approved at 01:06:27. REFUSED with the
   ordinary title "The transaction could not be sent." and "RPC error
   -32500: preVerificationGas is not enough, required: 96090, got:
   83268 (eth_sendUserOperation)". The third approval was the last the
   brief allowed, and the agent stopped.

NOTHING WAS SENT. In every Review the fee row, the fee sentence, the
grant sentence and the approval line showed the same figure.

**What the CTO checked.** On the public node at block 12413235: the
smart account holds 17,232,246 base units of test USDC, its allowance
to the paymaster is 1,495,048 and the EntryPoint's nonce for key 0 is
68, all as before the pass (an operation of this route would have
replaced the allowance). In the kept screens: each of the three
refusals word for word, the three maximums and the three max fees.
The Metro processes (48779 and 48800) run from wt-app39.

**Findings.**

1. THE SEND STILL DOES NOT COMPLETE. The bundler that answers the
   submission wanted a preVerificationGas of 96,090 where the
   operation carried 83,268, which is 105 per cent
   (TOKEN_GAS_PADDING_PCT) of an estimate of about 79,303. Nothing in
   the app recognises this refusal: it gets the ordinary title and no
   advice, and a fourth Review would be estimated the same way. The
   cause is not established. The CTO read the source of Pimlico's
   bundler (Alto, commit 214b76b, cloned for reading only into the
   session scratchpad): the refusal is validatePvg in
   src/rpc/methods/eth_sendUserOperation.ts, and the figure it
   requires is computed from the operation as submitted, including its
   own callGasLimit and paymasterPostOpGasLimit where the calldata
   floor of EIP-7623 or EIP-7976 applies, while the estimate computes
   it with the bundler's estimated limits. The app sends its own
   padded call limit and keeps the stub's postOp limit. So either the
   estimate and the submission are answered by different bundlers, as
   the fee floors already suggest, or the same bundler's requirement
   moved with the limits; a read-only probe is being written to tell
   the two apart (scripts/testnet/token-gas-pvg-probe.mjs, slice
   p33-13c).
2. Two fee refusals before the fee was right. In Alto's source the
   lowest accepted max fee and the lowest accepted priority fee are
   kept separately and a refusal names only one
   (validateUserOpGasPrice in src/rpc/rpcHandler.ts), so a quote far
   below both costs two refusals. p33-13b chose not to raise the
   priority fee unasked.
3. The sentence "its minimum fee rose after you reviewed it" was shown
   twice and was untrue both times: the quotes were below the
   bundler's minimum from the start (Review 2 had priced the priority
   fee at 4 wei against a minimum of 22,000,000).
4. The hint still gives the max fee in gwei ("0.000004048 gwei").

**The agent's slips.** None that changed the outcome.

**Evidence.** .local/p33/p33-1b/ (git-ignored): 94 masked screens, the
chain readings, the Metro console, a timeline with the time of every
step, and the helper scripts. The agent's search of the kept files
found no uuid, no pairing link and no URL with a path.

**State left.** The emulator and its caffeinate running; Metro on 8081
from wt-app39 at 124dd15; Expo Go in front on the real wallet's Home
(English, Account 1, Ethereum Sepolia, no WalletConnect connection,
the Google keyboard). wt-app38 exists with nothing running from it.

### p33-13c-probe (2026-12-26): which bundler estimates and which judges a USDC-fee operation (item 13; read-only)

Commit: the script scripts/testnet/token-gas-pvg-probe.mjs, written by
one Opus agent in an isolated worktree (patch id ab15920e0e21) and
proved by it against stand-ins only; the agent did not run it against
any real service. READ-ONLY: it signs nothing and submits nothing, it
needs no recovery phrase, and every JSON-RPC method it can send is on
one allow-list (the bundler address is asked only for gas prices, the
ERC-7677 stub and gas estimates; pm_getPaymasterData is behind a
switch that is off by default, because whether the hosted service
counts that request could not be established).

**What the CTO did before running it.** Read the script whole; called
its allow-list check and saw eth_sendUserOperation,
eth_sendRawTransaction, pm_getPaymasterData (switch off) and
zd_sponsorUserOperation refused; then ran it once from the main
checkout under rule 3 of docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md,
with NODE_URL emptied so that the public node was read, for the
routes "default" (the bundler address as the app uses it) and
"PIMLICO" (the same address with the documented ?provider= parameter).
The output holds no address of the bundler and no uuid-shaped string
(searched); it is kept in .local/p33/p33-13c/probe-1.out.

**What it measured** (block 12413344, base fee 480,930 wei; the
operation of pass p33-1b: an approval for the paymaster, then 0.00001
test ETH to Burn, from Account 1's smart account, nonce 68):

| | the address as the app uses it | with ?provider=PIMLICO |
|---|---|---|
| fee floor by the app's method (priority / max, wei) | 2 / 577,118 | 23,100,000 / 23,734,399 (lowest tier 22,000,000 / 22,604,190) |
| estimate: preVerificationGas | 79,303 (79,329 for the quote's operation) | 107,845 |
| estimate: callGasLimit / verificationGasLimit | 45,619 / 211,649 | 50,180 / 219,789 |
| estimate: paymasterPostOpGasLimit | 82,788 | 47,693 |
| what the app would sign as preVerificationGas (105 per cent) | 83,268 | 113,237 |

The stub of the paymaster service was the same on both routes (183
bytes, a postOp limit of 68,990).

**What it shows.** The default route's 79,303 is to the unit the
estimate behind the refused operation of p33-1b ("required: 96090,
got: 83268"), and the fee minimums that pass's refusals stated
(22,003,142 and 22,000,000 wei) are the PIMLICO route's lowest tier,
not the default route's floor. So behind the wallet's one bundler
address the prices and the estimate of a USDC-fee operation come from
one bundler, and its submission is judged by another, Pimlico's, whose
own estimate (107,845, or 113,237 as the app would sign it) is above
what it required (96,090). Five refusals out of five, in two passes,
carried Pimlico's wording. By which rule the address routes a
submission is not documented anywhere the project has read: this is
an observation.

**What it does not show.** The port of Alto's formula in the script
did not reproduce either route's estimate to the unit under any of its
three configurations (the closest, the EIP-7976 floor, is 4,487 above
the PIMLICO route's figure), so which version and settings the hosted
bundler runs is not established, and neither is which bundler answers
the default route. Whether an operation submitted through the
provider route would be found by lookups through the plain address is
not known.

**What follows** (slice p33-13c, being built): for the USDC-fee route
of Pimlico's paymaster on a ZeroDev address, the fee floor and the gas
estimates are asked of the route with provider=PIMLICO, and everything
else stays where it is.

### p33-21a (2026-12-26): the set-code and approveWithSig transactions under the broadcast outcome rules (item 21, first part; offline)

Commit 162ce9d. Built by one Opus agent in an isolated worktree
(wt-p33-21a at a8ddc36) and verified by the CTO in another
(wt-v33-21a at 8d51bbb). 14 files, 611 insertions, 25 deletions.

**The fault** is the one the entry p31-10 left open and row T-92 of
the threat model stated: the EIP-7702 set-code transaction
(app/src/wallet/delegation.ts, sendSetCodeTx) and the guardian's
approveWithSig transaction (app/src/wallet/recovery.ts,
sendApproveWithSig) called eth_sendRawTransaction directly. A
time-out or an error answer was shown as an ordinary failure even
when the node held the transaction, and after such an answer the
set-code path left the cached delegation status as it was.

**The change.** Both go through the path of every other
regular-account transaction. broadcastRecorded (app/src/wallet/send.ts)
now also takes no record, and a new exported entry, broadcastUnlisted,
calls it without a pending record and without a spending count; the
four existing callers pass what they passed and run the same branches.
So for these two transactions: no usable answer is an unknown outcome
and never "not sent"; "already known" counts as accepted; after
another error the node is asked once for the device-computed hash;
"nonce too low" with a failed lookup leaves the outcome open; and the
same quote, or the same signed transaction from a new quote, is not
handed over a second time. sendSetCodeTx drops the cached delegation
status after an unknown or open outcome as well as after acceptance,
and not after a refusal. The Upgrade screen and the Recover screen
drop the quote and leave the confirm view after an unknown or open
outcome, as Send does.

The two transactions are still NOT listed in "Pending on this phone":
that card offers Speed up and Cancel, and the replacement code cannot
rebuild a set-code transaction. One new string
(broadcast.handedOverUnlisted, in English and as a Spanish draft)
therefore replaces, for them, the second-attempt refusal's advice to
look at that list, and points at a block explorer. Their network fee
is still not counted against the app's spending limits: neither was
ever counted or checked, both move no value, and a limit in front of
a revocation would be wrong; a check now pins this.

**Verification.** The whole offline runner in the CTO's worktree with
the patch applied: engine 1,566; app 14,008 across 74 suites
(check-7702 from 184 to 219, check-recovery from 285 to 307,
check-i18n from 468 to 472; one check of check-home rewritten for the
new source shape and not loosened); repo suites 2,276 across 15; all
green, lint, type check and bundle included. The CTO read every
changed source line and the change to row T-92 (no rating changed).
Fourteen mutations by the CTO, all caught (an ordinary send given the
new refusal; no second-attempt refusal on the new path; the refusal
by the quote object only; the unknown outcome swallowed; the lookup
asking for another hash, in each of the two; Home not told; the new
refusal as the default; the two sentences swapped; each screen
keeping its confirm view or its quote; a record passed after all; no
invalidation after an unknown outcome; the outcome error naming
another network). The agent reports seventeen of its own, all caught.
The patch id was the same in the agent's patch, the CTO's worktree
and the main index (94c465cafac4).

**Not verified.** Stand-in nodes only. Neither screen's new branch
has been seen on a device; guardians are not set up on the emulator
and setting them up is not approved, so the approveWithSig path
cannot be reached there. A set-code transaction can be (Account 2 was
upgraded and revoked on Ethereum Sepolia on 2026-12-19), but an
unknown outcome needs a node that does not answer.

**Found beside the slice, not changed** (the agent's list): an
ordinary send whose pending record could not be written still gets,
on a second attempt, the refusal that points at "Pending on this
phone"; the sentences for a transaction that is not listed say the
wallet "could not add it" to that list, which reads as a failure
where the wallet does not add it by design; a comment in send.ts says
screens call broadcastOutcomeUnknownFor, and none does; after an
unknown outcome the Upgrade screen records nothing about the account
and the Recover screen does not keep the transaction's hash; the
Spending screen's explainer says network fees count once its switch
is on, and for these two transactions they do not.

**Still open of item 21:** the rule of p31-10 against a real node's
error answer; the demonstration's settlement submitter and a node's
"not known".

### p33-13c (2026-12-26): the USDC-fee quote asks its fee floor and its gas estimates of the bundler that judges the submission (item 13; offline)

Commit 8f8418c. Built by one Opus agent in an isolated worktree
(wt-p33-13c at fc42f54) and verified by the CTO in another
(wt-v33-13c at 879f689), with one check added by the CTO. 5 files,
820 insertions, 3 deletions. No engine change, no string change.

**The fault** is what the probe measured (entry p33-13c-probe): behind
a ZeroDev project RPC the fee floor and the gas estimate of a "Pay the
network fee in USDC" operation came from one bundler, and its
submission was judged by another, Pimlico's, with a fee floor about
forty times higher at the time and a higher requirement for
preVerificationGas. The repair of p33-13b could price the next quote
over a stated fee minimum, but nothing could repair the estimate.

**The decision** (the CTO's): ask the quote-side questions of the
bundler that judges. ZeroDev documents a ?provider= parameter on its
project RPC, and the probe showed that the address with
provider=PIMLICO answers with the judging bundler's figures. The
alternatives were weighed and not taken: remembering each stated
requirement from a refusal (generic, but it costs the user two or
three refused approvals at every send); a larger fixed padding of
preVerificationGas (it is charged in full, and the fee floor would
still be wrong); leaving it to the user to add the parameter to the
bundler address in Settings (every operation would then take that
route, and a user cannot be expected to know).

**The change.**

- A new module, app/src/wallet/zerodev-provider-route.ts, with one
  pure function that derives the provider route from the configured
  bundler address, only when the address is printable ASCII without a
  backslash or a fragment, begins with https://rpc.zerodev.app (scheme
  and host in any letter case; a host that only contains the name,
  another scheme, user-info or an explicit port derive nothing), has a
  path that begins with /api/v3/, and names no provider parameter
  already (in any letter case, also percent-encoded). The result is
  the configured text with provider=PIMLICO added.
- createAaClient calls it once and keeps the result only as a
  transport on the bundle (erc7677QuoteBundler), made on its first
  request; the derived address, which holds the same key as the
  configured one, is never kept as text. The key of the stated-fee
  memory of p33-13b is still the hash of the configured address.
- For the ERC-7677 USDC-fee route only: the fee floor the quote is
  priced over (erc7677Facts) and every gas estimate (the quote's in
  erc7677Price; the one before the device prompt and the one at send
  time, through erc7677TokenGasClient, whose bundler transport sends
  eth_estimateUserOperationGas to the route and every other method to
  the configured address). The paymaster's stub and final data, the
  submission and every lookup stay on the configured address, on
  purpose: operations of this route submitted there have been found by
  the app's lookups before, and whether one submitted through the
  route would be is not known.
- A route that gives no floor (an error, no usable answer) falls back
  to the configured address's floor, which gives the quote of before.
  A failed estimate on the route is reported as estimate failures
  always were and is not retried on the configured address: an
  estimate error can be a real revert, and the other bundler's answer
  is the one that led to the refusals.
- Every other address, an address that names a provider, and every
  other kind of operation (self-paid, sponsored, Circle's USDC fee,
  session keys, passkeys, guardians, cold signing) behave as before.

Nothing is signed that a Review did not show: signedFeeGuard, the
final-terms check of the ERC-7677 transport, "the approval equals the
maximum shown", the one-base-unit floor of p33-13 and the learning of
p33-13b are unchanged.

**Verification.** The whole offline runner in the CTO's worktree with
the agent's patch applied: engine 1,566; app 14,055 across 74 suites
(check-token-gas from 320 to 357, check-aa from 542 to 552); repo
suites 2,276 across 15; all green, lint, type check and bundle
included. The agent reports that with its source change reverted and
its checks kept, 32 checks of check-token-gas and 6 of check-aa fail,
among them "THE FIRST APPROVAL GOES THROUGH", which then gets the
first refusal of pass p33-1b word for word. The CTO read every changed
source line. Thirteen mutations by the CTO: twelve caught (the path
rule loosened; a space accepted; the parameter appended without a
separator; the special case for an address ending in "?" or "&"
removed; the submission sent to the route; the route's floor asked of
the configured address; a new transport for every request; the route
derived from the node address; a route field on every bundle; the
quote's floor and the quote's estimate taken from the configured
address again; an existing provider parameter found only when first).
ONE WAS MISSED: sending everything but the submission to the route,
lookups included. The app makes no lookup through that client today,
so nothing in the scenario could tell the difference. The CTO added
one check (a lookup made through the routed client itself goes to the
configured address and the route is asked nothing), saw the mutation
caught by it, and ran check-token-gas (358) and the lint again; the
whole runner was not repeated after that one check was added, so the
app count at the commit is 14,056 by addition. The agent reports
twenty-eight mutations of its own, all caught, two of them only after
it strengthened its checks. The final patch id is dc1c71b1063a in the
CTO's worktree and in the main index (the agent's patch alone:
d7176d7423a6).

**Known limits.**

- THE ROUTING IS AN OBSERVATION, NOT DOCUMENTED BEHAVIOUR: five
  refusals out of five in Pimlico's wording, on one day. If the
  configured address stops sending these submissions to Pimlico's
  bundler, the quote is priced and estimated for a bundler that does
  not judge it, and the refusals of p33-1b can come back (with the
  learning of p33-13b for the fee).
- The slice asks the stub of the configured address and the estimate
  of the route for one operation. The probe asked both of each route
  and got the same stub from both, but that mix has not been measured.
- The checks before the prompt and at send time that compare the
  quote's fees with the bundler's floor still read the configured
  address's floor, so a rise of the judging bundler's floor between
  Review and send is found only by its refusal.
- The existing headroom of 100 per cent over a floor applies to the
  priority fee too; on this route that is the price actually charged
  and not only a limit (about 46,200,000 wei per gas at the measured
  floor). To be looked at before any main network.
- A refusal that states a required preVerificationGas is still not
  learnt from, and the sentence "its minimum fee rose after you
  reviewed it" can still be untrue when a refusal follows a quote that
  was below the floor from the start.
- NOT RUN against the real bundler and not seen on a device at the
  time of this entry (pass p33-1c).

### p33-1c (2026-12-26 UTC): on the emulator, the app as of 8f8418c: the USDC-fee send completes (items 1 and 13; no code)

One Opus agent, the only one driving the emulator; nothing tracked by
git was changed. Metro was replaced by one from a new scratchpad
worktree, wt-app40 at 8f8418c (the old one from wt-app39 was stopped
by its process ids 48800 and 48779), and Expo Go was reloaded: the
bundle had 2,488 modules where the one at 124dd15 had 2,487, which
fits the one new module of p33-13c. The agent also fetched a bundle
from the same Metro and counted the names "zerodev-provider-route" (3
lines) and "zeroDevPimlicoRouteUrl" (4), printing nothing else and
deleting the file; that fetch used other query parameters and built
2,542 modules, so it shows the source this Metro serves, not byte for
byte what Expo Go loaded. The brief allowed at most two approvals, at
most one operation sent, and a fee of at most 2 test USDC.

**The trial.** Ethereum Sepolia, Account 1, the smart account, 0.00001
test ETH to the contact Burn, "Pay the network fee in USDC". Times are
UTC on 2026-12-26.

THE BASE FEE WAS NOT NEAR ZERO THIS TIME: 71,633,591 wei at 02:24 and
98,399,012 wei at 02:30:21, just before the Review, on two public
nodes that agreed; in pass p33-1b it was 1,200 to 5,002 wei. So the
figures the brief expected (a maximum fee near 0.047 gwei and a
maximum of 0.05 to 0.07 USDC) did not apply, and the case in which
the refusals of p33-1b arose, a base fee far below the judging
bundler's floor, was not the case of this pass.

1. Review (tapped 02:30:24): "NETWORK FEE (PAID IN USDC)", "up to
   0.396647 USDC"; "Worst case at 0.310334712 gwei max fee for the
   bundler's padded gas estimate (552414 gas), plus the paymaster's
   fixed 18990 gas and the 10% charge on unused execution gas,
   converted at the rate below, plus 25% headroom in case Pimlico's
   rate moves before the operation is signed. If Pimlico's final terms
   would cost more than this, nothing is signed."; "1 test ETH =
   1748.387162 USDC, set by Pimlico's service and signed into the
   operation; it is not read from an on-chain oracle."; "Approval:
   0x7777…834C may spend up to 0.396647 USDC"; the grant sentence
   names the earlier approval of 1.495048 USDC that this one replaces;
   "Bundler gas estimate passed with Pimlico's paymaster terms."
2. Approval (Send tapped 02:31:28; the prompt "Approve sending 0.00001
   test ETH from your smart account" at 02:31:40; the keyguard read as
   not showing, then one finger touch): "Sent to bundler ✓" at
   02:32:04 and "Included on-chain — succeeded." at 02:32:17. NO
   REFUSAL. ONE APPROVAL, ONE OPERATION.
3. The success view: "Network fee charged: 0.09744 USDC. The approval
   allowed up to 0.396647 USDC; what was not charged stays approved
   for Pimlico's paymaster until a later operation through it replaces
   the approval."
4. Activity: two rows, "Smart-account operation: approved USDC for
   0x7777…834C (up to 0.396647 USDC), sent 0.00001 test ETH to Burn"
   with −0.09744 USDC, and "Same transaction as the row above." with
   −0.00001 test ETH.

**On the chain.** UserOperation
0x636b07394a167aaf78fdde588d59574e79fd9f5bb97421e7e4b8ed9d245fd602 in
transaction
0x8426f80e83c9322cabf24307074cf28e7483bab04b14cb168a6bc7dd114c1eaa,
block 12413607 (02:32:12), status 1, from
0x43370e5bbbaafe64913e93a8126b8f75db10709a to the EntryPoint
(handleOps), gas used 335,488 at an effective price of 146,017,187
wei, block base fee 96,881,706. UserOperationEvent: the smart account,
paymaster 0x7777…834C, nonce 68, success, actualGasCost
57,958,392,812,832 wei, actualGasUsed 405,072, that is 143,081,706 wei
per gas (the base fee plus a priority fee of 46,200,000). Test USDC:
an Approval of 396,647 base units from the smart account to the
paymaster, and one Transfer of 97,440 from the smart account to
0xd8baa107006c93a030d1455a2ef43261b384f21c (an address without code,
not the paymaster contract). The paymaster's own log carries the
token, 97,440 and 1,748,384,611. In the block before and afterwards:
test USDC 17,232,246 and 17,134,806 (−97,440); the allowance to the
paymaster 1,495,048 and 299,207 (396,647 − 97,440); the EntryPoint
nonce for key 0, 68 and 69; ETH 12,250,537,414,095,517 and
12,240,537,414,095,517 wei (−10^13 exactly: no fee in ETH).

**What agrees.** The maximum shown, the maximum in the fee sentence,
the grant sentence, the approval line, the Activity row and the
Approval on the chain are all 0.396647 USDC. The fee in the success
view equals the Transfer on the chain. 0.09744 is 24.6 per cent of the
maximum. The allowance left is what the grant sentence and the success
view say stays approved.

**What was checked by the CTO.** Read from a public node at block
12,413,638 with a script of the CTO's own, reading methods only
(.local/p33/p33-1c/v1c.mjs; its output is chain/cto-v1c.txt beside
it): the receipt, the handleOps selector, every log of the
transaction, and the balance, allowance, nonce and ETH in the block
before and at the latest block; every figure above was found as the
agent reports it. In the kept screens the CTO found the fee row (14
files), the hint, the gas-estimate line, "Sent to bundler ✓",
"Included on-chain — succeeded.", the success view's sentence and both
Activity rows, and no refusal text. Metro's two processes run from
wt-app40, which is at 8f8418c. The arithmetic below is the CTO's.

**Findings.**

1. THE SEND WITH THE FEE IN USDC HAS NOW COMPLETED ON A DEVICE, ONCE.
   The priority fee signed, 46,200,000 wei, is exactly twice the
   priority floor the probe measured on the provider=PIMLICO route
   (23,100,000), and the maximum fee is exactly twice 155,167,356. On
   the configured address's own floor (a priority fee of 2 wei in the
   probe) the quote would have carried a priority fee of a few wei, as
   in Review 1 of p33-1b, and the stated-minimum memory of p33-13b was
   empty after the reload. So the floor came from the route. This is
   an inference from the figures: the pass did not query the bundler,
   and Metro's console shows no requests.
2. NOT SHOWN BY THIS PASS: that p33-13c repairs the case of p33-1b.
   With a base fee near 0.1 gwei, the fee refusals of p33-1b would
   probably not have arisen for the maximum fee even without the
   slice; the priority fee and the preVerificationGas are where the
   slice mattered here, and no figure for the preVerificationGas sent
   was captured. The case of a base fee near zero has to be seen
   again when the network is in that state; the pass cannot choose it.
3. The priority fee is paid, not only allowed: of the 143,081,706 wei
   per gas charged, 46,200,000 is priority, twice what the judging
   bundler asked. The half above its floor is about 0.016 USDC of the
   0.09744 on this operation. This is the known limit of p33-13c (the
   headroom of 100 per cent applies to the priority fee), now
   measured. The bundler's transaction cost it 48,987,014,032,256 wei
   and the EntryPoint paid it 57,958,392,812,832.
4. The maximum cannot be recomputed from the screen alone: 0.396647
   divided by 1.25 and by the rate, at the maximum fee, is 584,825
   gas, and the two gas figures on screen add to 571,404. The other
   13,421 is the "10% charge on unused execution gas", for which the
   screen gives no figure. Nothing on screen contradicts the rest.
5. The paymaster charged for about 389,507 gas at the operation's
   price (97,440 at its rate), where the EntryPoint's actualGasUsed is
   405,072; at the rate shown the EntryPoint's cost would be 0.101333
   USDC. The difference is in the user's favour. Why (what the
   paymaster counts, and when) is not established.
6. The rate in the paymaster's log, 1748.384611 if that word is the
   rate, differs from the rate on screen, 1748.387162, in the sixth
   decimal, in the user's favour. Not established which is signed.
7. The hint still gives the maximum fee in gwei with nine decimals.
   Send opened with the smart-account switch off; the agent turned it
   on, as the brief allowed.

**The agent's slips, as it reports them.** It first started Metro with
`npm exec expo start --clear`, where npm takes the flag for itself;
it stopped that Metro by its own process ids (28959, 28932) within
about 35 seconds, before Expo Go loaded from it, and started again
with `npm exec -- expo start --clear`. The one-minute load was 5.60 at
the approval (6.58 before the Review; it waited until 4.17).

**Left as it is.** The emulator (qemu 24417, caffeinate 24689) runs
with its window in front; Metro on 8081 from wt-app40 at 8f8418c
(process ids 29486 and 29519); Expo Go in front on the real wallet's
Home, in English, Account 1, Ethereum Sepolia, no WalletConnect
connection, the Google keyboard. The CTO removed the worktrees
wt-app39, wt-p33-13c and wt-v33-13c after seeing that no process of
this project ran from them and that their changes are on main.
Evidence, git-ignored: .local/p33/p33-1c/ (57 masked screen files, the
chain readings, the timeline, Metro's console masked, the tools).

**Still open for item 13.** A send at a base fee near zero with
p33-13c; a second send (this is one observation); whether the
headroom on the priority fee is kept; the known limits listed under
p33-13c, which this pass does not change.

### p33-21b (2026-12-26): an error answer to the demonstration's settlement broadcast is an unknown outcome (item 21, the third part; offline)

Commit 8c51774. One Opus builder in a worktree of its own; offline,
stand-in nodes only.

**What was wrong.** The company's settlement submitter of the
demonstration (demo/agent-purchase/shop/settlement-submitter.mjs)
asked the node for its transaction by hash after an error answer to
the one broadcast, three times, two seconds apart, and took "not
known" every time as the outcome "rejected"; the shop then refused the
order. A node behind a load balancer can answer that way for a
transaction that is then included: the payment would settle on an
order the shop had refused. Carried open since phase 31 (p31-10).

**The rule now.** After an error answer the outcome is always
"unknown", whatever the node says when asked by hash. The submitter
still asks, three times, but only to say in its sentence what the node
answered; it hands the hash to the shop and signs and sends nothing
more in the run, exactly as after a lost answer. The shop already
keeps such an order open ("settling") and looks for the hash, and
since p32-3d every settling run waits until the transaction is found
or until the authorisation's validBefore plus 60 seconds has passed
(at most 121 lookups); after validBefore the token refuses the
authorisation, so a late inclusion cannot pay. The run then says
"Found … paid", "Not found … after the authorisation's window closed …
can no longer be paid" or "Not found yet … may still be included". The
outcome "rejected" no longer exists in the code. Beyond the proposal
recorded in phase 32: the record and the stop of further submissions
are set before the lookups, and a lookup that ends unexpectedly is
reported as unknown (before, it reached the shop without an outcome
and the order was refused). No second machinery was written.

**Two consequences, accepted by the CTO as within the demonstration.**
A run whose node really refused the transaction now ends after the
window (the shop's wait of about 60 seconds, then at most the window
plus 60 seconds; Ctrl-C ends it) instead of at once. On Path 2 the
agent now gets the shop's existing 502 "stays open" answer in place of
the 422 refusal in this case; no new kind of answer was added, the
Personal Agent Protocol exchange (Path 1) is untouched, and what the
wallet signs and everything under app/ is unchanged. x402's reference
run, which reuses the submitter through the project's signer, now
waits for the hash after an error answer where it used to get a
refusal; the CTO corrected the signer's comment that still listed
"rejected" (comment only).

**Files.** settlement-submitter.mjs (the rule, its header, the
outcome list), shop.mjs and sepolia-sending-node.mjs (comments), the
demonstration's README (the outcome list, the paragraph on error
answers, the failure table, how long the run looks), the two check
suites, and the comment in
scripts/prototypes/personal-agent/x402-reference/signer.mjs.

**Checks.** check-agent-settlement 214 to 222, check-agent-cut-broadcast
71 to 78; repo suites 2,291 across 15 (were 2,276); engine 1,566 and
app 14,056 across 74 unchanged. Seven existing checks pinned the old
rule and were changed on purpose (the builder's report names each).
New: no "rejected" outcome in the submitter's code; the window time in
the sentence equals the shop's validBefore; a later settlement in the
run is refused without signing; and ordinary settling runs through
walletconnect-run with the real submitter against a stand-in node that
answers an error and then "not known": (a) included later inside the
window, paid; (b) never included, the window-closed line and exit 1,
the last question after validBefore plus 60 seconds; (b2) the
questions used up inside the window; (c) and (c2) a failed lookup,
then included or never. Time is moved by a manual clock.

**What was checked by the CTO.** The builder's patch (patch id
1287de1041bc) applied in a fresh worktree at e5451df: the whole
offline runner ALL GREEN with the counts above (lint, tsc and the
bundle included). The CTO read every changed source line. Nine
mutations by the CTO, all caught: the "not known" branch saying
"refused"; handing no hash; the record saying "accepted"; the sentence
naming a time 60 seconds after validBefore (run again with a unique
anchor after the first attempt did not apply); a failed lookup given
the "not known" sentence; a lookup that throws reported as "not
known"; the event no longer saying that nothing is sent again; one
lookup instead of three; later submissions not refused after an error.
After the signer's comment was corrected the two x402-reference suites
(95 and 227) and the lint passed again; the whole runner was not
repeated for that comment. Final patch id 3c70a7c000dd in the CTO's
worktree and in the main index. The builder reports 20 of its new or
changed checks failing with the submitter's source reverted and
sixteen mutations of its own, all caught.

**Not verified.** No real node and no device. Whether a real provider
ever answers an error and "not known" for a transaction it then
includes is not known. That the token refuses after validBefore is
taken from the project's earlier reading, not read again at the
token's source. The 60-second margin is the existing judgement.

**Found beside the slice, not changed.** The three lookups no longer
decide anything and could be reduced to one.

**Still open of item 21.** The rule of p31-10 against a real node's
error answer (the app's broadcast code and this submitter have both
run against stand-in nodes only).

### p33-26 (2026-12-26): the purchase card and the payment line in Spanish (item 26; offline)

Commit a6a2303. One Opus builder in a worktree of its own; offline.

**What was established first.** None of the card's or the line's
sentences was translated: they were English literals in the removable
module app/src/demo/agent-purchase/ (approval-card.ts,
payment-line.ts), and text.ts said so on purpose ("the demonstration
is not translated"). Only the module's readiness title and reason were
in the string tables. Around the card, already translated: the Sign
and Reject buttons, the footer lines (wc.reach.*, wc.wait.earlier),
the "Signing smart account" row, the payment sheet's risk card with
its earlier-transfers note, the contact notice. Not translated: the
typed-data sheet's line on the recipient's class, the generic
typed-data card, the built-in permit and ERC-3009 cards, and the
shared formatters of times and amounts.

**What changed.** The card's and the line's sentences and row labels
are 38 new entries of app/src/i18n/en.ts and es.ts, inside the
module's marked block ("demo:agent-purchase"), so that removing the
module removes them; two texts reuse general entries
(send.row.tokenContract, aa.lanes.baseUnits). The summariser and the
annotator read the app's language once at the start of each call
(text.ts, sentencesNow, through the same accessor t() uses), never
when the module loads, so one card or one line is in one language.
The English entries are the English of e5451df word for word, and the
English constants and functions the module exports, which the
demonstration's trials import, are unchanged. The Spanish entries are
DRAFTS THAT NO NATIVE SPEAKER HAS REVIEWED (a reviewer is on hold by
the Chairperson). Terms the builder chose, where es.ts had none:
"beneficiario" (payee), "solicitud de lote" (batch request), "Resumen
de las condiciones" (Terms digest, with "resumen (digest)" in the
explanation), "tal como la/lo nombra la solicitud" (as the request
names it), "ID del pedido", "Revisión", "Cantidad", "Precio", "red
conectada", "coincidente", "llamadas", and "(acortado)" for
"(shortened to fit this line)", shortened on purpose because the
longer draft made the worst Spanish difference line leave the item
out.

**The safety properties, in Spanish as in English.** Text written by
the request (company, shop, item) is in rows whose labels say "as the
request names it"; in the payment line the item comes last, after its
label; hidden and direction-changing characters are replaced; a line
too long is replaced by the too-long warning, in Spanish; "will not be
shown as matching" is "Ninguna solicitud de pago para ella se mostrará
como coincidente", not a statement about paying. Placeholders are
filled in one pass (i18n fill), so a value that contains braces is not
expanded again; the CTO read this at source.

**Checks.** check-agent-purchase-app 129 to 180; check-i18n 472 (the
same number; its removable-module check now covers 40 entries);
check-removable-modules 53 and check-agent-trials 219 unchanged. App
14,107 across 74 suites (was 14,056); engine 1,566; repo suites 2,291
across 15. The new checks: every English entry equals the English of
e5451df written out in the check; every Spanish entry word for word
with the same placeholders; the whole card and every warning in
Spanish; every form of the line in Spanish; the item after its label
and last with a hostile Spanish item (direction marks, an imitation of
the wallet's sentence, closing quotation marks); the Spanish lengths
(matching line 646 characters, second-payment line 573, the worst
difference line 1,200 with the item shortened); the language read at
use and English exact again after switching back; removal leaving no
id of the module behind.

**What was checked by the CTO.** The builder's patch (patch id
a24f6320911e) applied in a fresh worktree at 8c51774: the whole
offline runner ALL GREEN with the counts above. The CTO read every
changed source line and all 38 pairs of entries. Thirteen mutations by
the CTO, all caught: the Spanish card without "No paga."; the item
label left English in Spanish; the module always English; the Spanish
purchase text with amount and payee swapped; an English sentence
without its full stop; the title always the English constant; the
too-long replacement always English; the two networks swapped in the
Spanish warning; sender and payer swapped; the Spanish item row
without "as the request names it"; the two amounts swapped; the
names-unverified warning dropped; the language read when the memory is
made. The patch id in the main index is the same. The builder reports
43 checks failing with its source reverted, sixteen mutations of its
own, all caught, and the module removed for real in a throwaway copy
(engine build, tsc and five suites passed there; not the whole
runner).

**Known limits and findings, not changed.**

1. A SPANISH CARD OR LINE STILL CARRIES ENGLISH FRAGMENTS: the times
   and the untracked amounts come from the shared formatters, for
   example "caducó el 2026-09-21 14:23 UTC (already passed)". The CTO
   leaves this as it is for now: the formatters serve the built-in
   typed-data cards, which are English too, and translating those is
   the larger work of item 18.
2. An open card follows a change of language only at the next
   five-second tick, and for that moment the warning boxes (which
   translate English entries themselves) can be Spanish under an
   English title. The language changes only at launch or in Settings.
3. The new English entries without placeholders ("Price", "Quantity",
   "Payee", "Revision", …) are now translated wherever a shared
   component passes caller text through localize(); no such use was
   found. This is the tables' existing behaviour for every entry.
4. The base-units fallback of the line ignores "Hide amounts"; it did
   before the slice.
5. NOT SEEN ON A DEVICE. The demonstration's trials compare the
   phone's English words and assume the emulator's wallet is in
   English, as it is.

### p33-26a (2026-12-26 UTC): on the emulator, the purchase card and the payment line in Spanish (slice p33-26 seen for the first time; no code)

One Opus agent, the only one driving the emulator; nothing tracked by
git was changed. Metro was replaced by one from a new scratchpad
worktree, wt-app41 at d1b56c0 (the old one from wt-app40 was stopped
by its process ids 29519 and 29486), and Expo Go was reloaded (2,488
modules, as at 8f8418c: the slice added no module). The brief: Path 1
only, at most three signatures, each a purchase approval read in full
first, AND NO PAYMENT APPROVED. Two signatures were made and every
payment sheet was rejected. Times are UTC on 2026-12-26.

1. **English first (no signature).** The purchase card of an ordinary
   run is word for word the English of en.ts (14 parts compared by
   script) and of the card pass p32-7d kept, apart from values. The
   approval was rejected.
2. **The language.** On arrival the setting was "System" ("In use
   now: English."), not "English"; the agent chose "Español" and Home
   was in Spanish.
3. **The Spanish card.** Title "Aprobación de compra (agente personal,
   demostración)"; the explanation, the eleven row labels and the
   names warning: all 14 parts identical to es.ts by script, accents
   and punctuation included, as were "Firmar", "Rechazar" and the
   footer line. The rows held Shiba Supply Co., Bark & Mortar, Squeaky
   Bone, 1, 0.25 USDC, the token contract, the payee, "2026-12-26
   03:55 UTC (in 10 min)", ord_0001, r1 and the digest.
4. **The matching payment line (after signature 1).** Directly under
   the account rows: "Este pago coincide con la compra que aprobaste
   en esta conexión: 0.25 USDC a
   0x16DA2CAeaDa26516F919C6872F6C38AB378CaC5C. Artículo, tal como lo
   nombra la solicitud: Squeaky Bone". Identical to es.ts by script;
   the item is the last thing in the line. The payment was rejected;
   the run ended "The wallet did not pay: User rejected."
5. **The far-expiry warning** (`--wallet-trial approval-far-expiry`,
   rejected, exit 0): "Esta aprobación sigue siendo válida hasta el
   2026-12-26 05:49 UTC (in 2 h), más de una hora a partir de ahora.
   Una compra hecha en el momento suele pagarse en cuestión de
   minutos, así que una aprobación que sigue siendo válida tanto
   tiempo es inusual." Identical to es.ts.
6. **The payment that differs** (`--wallet-trial payment-other-amount`,
   signature 2, the payment rejected, exit 0): the warning box is the
   first thing under the account rows: "Este pago no coincide con la
   compra que aprobaste en esta conexión (0.25 USDC a 0x16DA…aC5C):
   paga 0.26 USDC, no el importe aprobado de 0.25 USDC (otro importe).
   Artículo, tal como lo nombra la solicitud: Squeaky Bone" (the
   address in full on the phone). Identical to es.ts; the item last.
7. **The expired approval** (`--wallet-trial approval-expired`,
   rejected, exit 0): "Esta aprobación caducó el 2026-12-26 03:52 UTC
   (already passed). Ninguna solicitud de pago para ella se mostrará
   como coincidente." Identical to es.ts.
8. **Back to the state found.** The language was set to "System"
   again ("In use now: English."); Home in English, Account 1,
   Ethereum Sepolia, no WalletConnect connection, the Google keyboard.

**What was checked by the CTO.** On a public node at block 12,414,029:
the smart account's test USDC 17,134,806, the allowance to the
paymaster 299,207, the EntryPoint nonce for key 0 at 69 and the ETH
balance, all as after pass p33-1c: nothing was paid. In the kept
screens the CTO found the Spanish title (11 files), the matching line,
the differing line, the far-expiry and the expired warnings, the
English title of step 1 and "In use now: English."; the agent's
comparison file holds 44 results, every one "IDENTICAL". Metro's two
processes (96671, 96698) run from wt-app41, which is at d1b56c0. The
CTO removed the worktree wt-app40.

**Findings.**

1. IN SPANISH THE DIFFERING-PAYMENT WARNING DOES NOT FIT THE SCREEN
   WHEN THE SHEET OPENS: the box runs under the footer and the item's
   last word is hidden until the sheet is scrolled. In English (p32-7d)
   it was wholly visible. The approving button already works only
   after the sheet has been scrolled to its end (p32-1k), so the
   warning cannot be approved unread; that the longer Spanish wording
   is the cause is the agent's inference.
2. English inside or beside the Spanish card and line, as the slice
   record expected or outside the slice: "(in 10 min)", "(in 2 h)",
   "(already passed)" after a time; the line on the recipient's class;
   the "UNVERIFIED — the dApp's origin could not be confirmed" box;
   the row "Cuenta: Smart account 0xD31c…D8FA (Kernel v3.3) of Account
   1 (0x772e…F44F)", half in each language; "Ethereum Sepolia (test
   network)"; the unit "test ETH"; the "disconnected" notices with
   their "Dismiss", and the Recent-activity lines.
3. In Spanish the app still answers a rejection to the dApp with
   "User rejected.", so the trials' verdicts work unchanged.
4. In Expo Go only, as in p32-7d: a log toast of the WalletConnect
   library lay over Reject once, and Expo Go's Tools button covers the
   right edge of the payment line.

**Not reached.** The other-payee form, the second-payment line (it
needs a payment), the five-second change of language on an open card,
TalkBack, a build other than Expo Go.

**The agent's slips, as it reports them.** Its first tap on Reject hit
the log toast and opened the log view, which it closed; its first
paging tool stopped early on the English card (the card had been read
and was rejected); it first masked its own tools' pattern texts and
replaced them.

**Left as it is.** The emulator (qemu 24417, caffeinate 24689) with
its window in front; Metro on 8081 from wt-app41 at d1b56c0 (process
ids 96671 and 96698); Expo Go in front on the real wallet's Home, the
language "System" (English in use), Account 1, Ethereum Sepolia, no
connection, the Google keyboard. Evidence, git-ignored:
.local/p33/p33-26a/ (202 masked screen files, the five runs' consoles
and exit codes, the chain readings, the comparisons, the tools).

### p33-21c (2026-12-26): what real nodes answer to a transaction they have already included, and how the app's rule takes it (item 21, the second part)

Commit 3c99d48. One Opus builder made the probe and proved it on
stand-ins; the CTO read it whole and ran it against two public nodes.

**The probe.** scripts/testnet/broadcast-error-probe.mjs, keyless: it
reads no key, no secret and nothing under the secrets folder, so it is
not run under rule 3 of the secrets rules. A DRY RUN UNLESS
BROADCAST_PROBE_SEND=1. For every node, before anything is sent
anywhere, it requires chain id 11155111, a type-2 transaction in a
block, a receipt for the same hash in the same block, at least twelve
confirmations and the sender's "latest" nonce above the transaction's;
it rebuilds the signed bytes from the node's fields with the engine's
serializeSignedEip1559 and requires keccak256 of them to equal the
transaction hash and the recovered signer to equal the sender. Such
bytes are those of a transaction the network has included, which
cannot be included again. With the switch, for each node: one plain
eth_sendRawTransaction of its own, whose answer is recorded exactly;
the same bytes through the app's own rule (broadcastUnlisted of
app/src/wallet/send.ts, with a node client built as the app builds
its own, and send.ts loaded afresh for each node so that one node's
unknown outcome does not arm the second-attempt refusal for the next);
then the transaction and its receipt read once more. An allow-list
lets through six methods, and eth_sendRawTransaction only with
exactly the proved bytes, at most twice a node. Node addresses are
never printed, only hosts.

**The run (the CTO, 2026-12-26, head 12,413,967).** The transaction:
0x8426f80e83c9322cabf24307074cf28e7483bab04b14cb168a6bc7dd114c1eaa,
the bundle transaction of pass p33-1c (block 12413607, 361
confirmations, 1,626 bytes; its sender is the bundler's account, nonce
634, then at 635). Dry run first, then the live run: four
eth_sendRawTransaction requests in all.

| node | its answer to the bytes | the app rule's verdict |
|---|---|---|
| ethereum-sepolia-rpc.publicnode.com | HTTP 200, JSON-RPC error -32000: "nonce too low: next nonce 635, tx nonce 634" | accepted; its one lookup found the transaction in block 12413607 |
| eth-sepolia-testnet.api.pocket.network | HTTP 200, JSON-RPC error -32000: "STALE: nonce too low" | accepted; its lookup found it |

Both nodes gave the same answer to the plain request and to the
rule's own request, and afterwards the transaction was still the same
included one on both. FOR A TRANSACTION THAT IS IN FACT INCLUDED, THE
RULE OF p31-10 GAVE THE RIGHT VERDICT ON BOTH REAL NODES: an error
answer was not taken as "not sent", because the lookup found the
transaction. The two nodes word the error differently; both wordings
hold "nonce too low", which is what the rule looks for.

**What this does and does not show.** It is one case of the rule: an
error answer of the "nonce too low" kind with a lookup that finds the
transaction. NOT PRODUCED against a real node: "already known" (it
needs a transaction still waiting), a time-out, a 5xx, a rate limit, a
lookup that fails or answers null. The probe cannot make those happen
on a real node.

**Two findings beside it.**

1. A PUBLIC NODE ANSWERS NULL FOR THE RECEIPT OF AN OLDER INCLUDED
   TRANSACTION. In the dry runs both nodes had the company's
   settlement of p32-5e (block 12381864, about 32,100 blocks or four
   and a half days back) as a transaction but answered null for its
   receipt, so the probe refused it. Read again by the CTO minutes
   later: publicnode still null for it and for its neighbour of block
   12381840, with receipts for transactions 5,283, 1,130 and 358
   blocks back; the second node served all five receipts on that
   request. Which paths of the app would read a null receipt of an
   old transaction as "not included" has not been examined.
2. On stand-ins the builder showed the known limit of the rule
   concretely: an error answer that is not "nonce too low" (an HTTP
   429 for a rate limit, or "replacement transaction underpriced")
   followed by a lookup that answers null or fails gives "not sent",
   also when the transaction is in fact on the chain. A node that
   limits both requests, or does not serve the lookup, produces it.
   AGENTS.md already carries "a null from the one lookup is still
   believed"; this is that item with its cases named.

**Checks.** scripts/testnet/check-broadcast-error-probe.mjs, 310
checks, registered in the repo suites by the CTO (repo suites 2,601
across 16): a transaction signed in the check with a key made at run
time, a contract creation included; eighteen refusals of the proof,
each sending nothing; the dry run; the allow-list (other methods,
batches, other bytes, the same bytes in other letter case, a third
send); what is reported for each stand-in answer ("already known",
"nonce too low" with the lookup found, failed or cut, "replacement
transaction underpriced", 429, 503, a dropped connection, no answer in
time, a result with the hash); two nodes; the second look when the
node then shows another block or null; no address and no raw
transaction in the output.

**What was checked by the CTO.** The CTO read the probe whole before
running it. Nine mutations by the CTO against the builder's first
check (287 checks): five caught, FOUR MISSED (the sender's nonce read
at "pending"; the second look always saying "the same"; a missing
`to` replaced by the zero address; and the comparison of the answered
hash with the asked one, which is an equivalent mutant because the
keccak256 check catches the same case). The builder added checks for
the first three (310); the CTO ran the nine again: eight caught, the
equivalent one not. The probe's bytes were unchanged by that
(the checksum of the file run live). The whole offline runner in a
fresh worktree at d1b56c0 with the patch and the registration: engine
1,566, app 14,107 across 74, and ONE FAILURE: check-removable-modules
refused a comment of the probe that named the demonstration's folder
outside a marked block. The CTO reworded the comment (five lines, no
code), ran that suite (53 passed) and the probe's check (310) again,
and a dry run of the final file against both nodes; the whole runner
was not repeated after the comment. Final patch id 1f3fb6b6fff4 in the
CTO's worktree and in the main index. The builder reports twenty-two
mutations of its own, twenty-one caught and one not observable.
Evidence, git-ignored: .local/p33/p33-21c/ (the dry runs, the live
run, the CTO's mutations, the receipt reading).

**Item 21 after this.** Its three parts have each been taken as far
as they go without a node that misbehaves on request: the set-code
and approveWithSig transactions follow the rule (p33-21a), the
demonstration's submitter no longer believes "not known" (p33-21b),
and the rule has met two real nodes' error answers for an included
transaction (this entry). Open: the null-lookup case above, and the
null receipt of finding 1.

### p33-15a (2026-12-26): what the lane guard covers, and what a null receipt leads to (items 15 and 21; reading only; no code)

One Opus agent read the source at f66a560 and the records and wrote
.local/p33/p33-15a-reading.md (git-ignored; file and line for every
statement, each marked as read in the code, read in a record, or
inferred). Nothing was run. The CTO read the report's sections 3 to 5
and its proposals, and read the code cited for the one new finding
(the pin rule in app/src/wallet/aa.ts, the "Send again" handler in
PendingTransactions.tsx, the Send screen's use of the rule, and the
passkey validator's own nonce key in the engine).

**The lane guard.** Its rules are in app/src/wallet/lanes.ts and its
reads in aa.ts. It reads this phone's pending records and, per record,
the EntryPoint's lane sequence and the bundler's two lookups. A record
is "busy" while it waits and is younger than ten minutes, or older and
still reported by the bundler; everything else counts as free,
"dropped" and "unchecked-old" included. EVERY OWNER PATH goes through
the one sending function, which runs the guard last before signing,
and every screen runs it before the device prompt: Send, the USDC-fee
route, the passkey path, cold signing, Swap, Lend, Stake, Bridge, the
wallet handle, a dApp's transactions and batches (the demonstration's
payment included), the permission install, session set-up and
revocation, guardians, owner rotation, inheritance, the passkey
install, multisig, the EIP-7702 upgrade. NOT GUARDED: the operations a
session key signs ("Test this session", recurring payments, recurring
swaps), and the guardian recovery submit.

**The session-key paths.** They sign on one lane for each permission,
so they cannot collide with the owner's operations; two operations of
the same permission can (a payment is still shown as due while the
earlier one waits). The bundler then refuses the second, or replaces
the first when the fees are at least 110 per cent higher. Nothing is
paid twice (the nonces are equal); the first one's spending count is
never released. None of these paths runs without the user. Keys held
by a merchant or a dApp sign outside the wallet, where no guard can
apply.

**"An old unchecked operation counts as free."** A record older than
ten minutes whose bundler lookup failed is "unchecked-old" and its
lane counts as free, like a dropped one; unlike a dropped one it gets
no "takes its place" line and no dropped-first allocation, even on
Send. On a bundler that never reports a waiting operation by hash the
real exposure is the ten-minute rule itself. Both operations can never
be included (equal nonces).

**Where the "takes its place" line exists.** On Send and on the
revocation confirm only. Whether every confirm gets it is the question
already put to the Chairperson; no code is proposed for it.

**NEW, INFERRED FROM THE CODE AND NOT RUN: "SEND AGAIN" CAN PAY TWICE
THROUGH THE PASSKEY SIGNER.** After ten minutes Activity offers "Send
again" for a Send operation on lane 0 and forgets its record. The Send
screen refuses a re-send prepared another way only for a pin on lanes
1 to 3, and a passkey-signed send runs on the passkey validator's own
lane. So a lane-0 operation re-sent with the passkey signer is on
another lane, and if the original was only slow, both can be included.
It needs an installed passkey signer and an operation waiting longer
than ten minutes. In the same family: on the ineligible routes and the
USDC-fee route a pin's nonce is not compared with the nonce read.
Slice p33-15b repairs this.

**The null receipt** (p33-21c's finding 1). The guard is not affected
(the lane sequence decides), nor the regular-account pending registry
(it falls back to the transaction lookup) nor the broadcast rule.
There is no age after which the wallet stops asking: a record is
checked when Activity or Sessions is next opened. Wrong decisions for
an old included transaction: the inheritance takeover scan starts one
window back from the head instead of at the heirs' install block and
keeps that start, so earlier takeover approvals are never scanned for;
the wallet handle offers its setAddress step again, at a fee. Wrong
statements: a session set-up or revocation stuck at "waiting for the
receipt"; a revocation by direct transaction "not included yet" for
ever; a recurring swap's last swap "pending"; a bridge operation "not
included yet"; a dApp's batch status answered as pending; the pending
card's "most likely dropped" with "Send again" when the lane read
fails too. Slice p33-15c takes the inheritance scan, the direct
revocation and the handle.

**Proposed and not started:** a lane guard on the session-key paths;
an "unchecked-old" record treated like a dropped one on Send and
revocations (it adds a line where the dropped-place line already is);
stale session, recurring-swap and bridge records settled from the
chain's state. **The Chairperson's, options only:** the ten-minute
rule (keep, lengthen, or never free a lane until it moves on, which is
the open notice question); whether the spending count of an operation
whose place was used is released; whether such records leave the list
after a time.

**Not established:** anything on a device or a live network; the
bundler's receipt look-back; whether a record without a stored nonce
is still on the emulator.

### p33-15c (2026-12-26): a null receipt is followed by the transaction lookup in the inheritance scan and the direct revocation (items 15 and 21, from the reading p33-15a; offline)

The reading p33-15a listed three places where a node's null receipt
for an included transaction (p33-21c's finding 1) leads the wallet to a
wrong decision. This slice repairs two of them and stops at the third.

**What changed.** One helper, `transactionInclusion`
(app/src/wallet/pending-transactions.ts): the receipt decides when the
node returns one; when the receipt is null, a transaction that
eth_getTransactionByHash lists with a block number counts as included,
its success unknown; a transaction the node does not know, or lists
without a block, is not included; a read that fails throws. The
regular-account pending registry (`groupStatus`) already did exactly
this inline and now calls the helper.

- **The inheritance takeover scan** (inheritance.ts `installBlockOf`):
  with a null receipt the heirs' install block now comes from the
  lookup, so the first check starts at the install block and not one
  window back from the head (a start that is then stored for good).
  Only the block is taken, never an outcome: the record names an
  install transaction only after its operation succeeded and the chain
  showed the heirs installed, and the block decides where the scan
  starts, not whether heirs are installed.
- **A session revocation by the owner's direct transaction**
  (sessions.ts `finalizeSessionDirectRevoke`): a null receipt is
  followed by the lookup. A transaction found in a block that way has
  an unknown outcome (a reverted revocation is included too), so THE
  LOOKUP ALONE NEVER MAKES THE RECORD "revoked": the permission is read
  back from the chain as of the including block (at the latest block
  when that one cannot be read in time), exactly as after a successful
  receipt, and the record becomes "revoked" only when that read says
  the permission is removed. When it still reads as installed the
  record is left as it is, as after a reverted receipt.
- **The wallet handle's setAddress step (S7 of the reading): STOPPED,
  unchanged.** The step can be called done only from the owner's
  resolver's own address record; the name is not registered at that
  point, so the one verified read (through the Universal Resolver)
  cannot reach it, and a direct read of the ENSv2 PermissionedResolver
  is used nowhere in the repository and its getter is not verified.
  Nothing was assumed.

**What was checked.** The builder: check-pending 464 to 472,
check-inheritance 79 to 88, check-direct-revoke 77 to 86; with the
sources put back to f66a560 the new checks fail (3, 5 and a crash) and
the old suite passes against the new sources; 14 mutations, all
caught; tsc and lint clean. The CTO read every changed source line,
followed the block handed to `readAtInclusionBlock` into
`userOpReceiptBlock` (a top-level hex block number is taken, as
before), confirmed that the one caller of the changed return type
ignores the value, and ran 13 mutations of its own against the three
suites (the lookup dropped; a waiting transaction taken as included;
the lookup taken as success; the record marked without the state read;
an unknown outcome never marking it; the read at the latest block
only; a reverted receipt taken as unknown; the block one too high; the
install block never found, receipt only, one too high; a failed read
thrown): 13 of 13 caught. The whole offline runner
ran once, in a fresh worktree at aecf1d0 with this slice's patch and
that of p33-15b applied together (their files do not overlap): ALL
GREEN, engine 1,566, app 14,229 across 74 suites, repo suites 2,601
across 16. Committed as 85c8563 (the builder's patch, id
ec02cc456813).

**Known limits.** Stand-in nodes only; nothing on a device or a real
node. When the state read finds the permission removed, the record
names the transaction it was waiting for even if another transaction
removed it. A malformed block number is parsed slightly differently
than before (a non-hex one now leads the inheritance scan to its
fallback; a decimal one is now pinned in the revocation).

**Findings beside the slice** (none repaired):

1. When a direct revocation is mined and the permission is still
   installed, the session card goes on saying the network accepted the
   transaction and it is waiting to be included. That was already
   untrue after a reverted receipt; no existing sentence fits, so a new
   string is needed, and its words are a question for the Chairperson.
   After such a result the Sessions screen does not try again until it
   is opened anew.
2. A failed first read in the inheritance scan still stores the
   head-window start for good (as before the slice).
3. `readAtInclusionBlock` keeps trying a pinned read for up to 30
   seconds; for an old block whose state a node no longer serves, that
   is about twenty rounds of calls before the read at the latest block.
4. The handle: a setAddress transaction days old normally belongs to a
   commitment already too old to finish, and the progress read offers
   step 0 before it judges expiry.
5. Still open from the reading: stale session, recurring-swap and
   bridge records and a dApp's batch status (S6, not started).

### p33-15b (2026-12-26): a "Send again" is signed for the earlier operation's own place on every route, or refused (item 15, from the reading p33-15a; offline)

The reading p33-15a found, in the code and without running it, that a
"Send again" of a lane-0 operation prepared with the passkey signer
went out on the passkey validator's own lane, so that the earlier
operation and the new one could both be included and pay twice; and
that on the routes without a root lane (a SimpleAccount, an account
not yet deployed, a sponsored send, the EIP-7702 upgrade, the fee paid
in USDC) the pin's nonce was not compared with the nonce read. The
builder first reproduced the passkey case on the sources of f66a560
(the lane-0 pin was quoted and estimated on the passkey's key).

**The rule as built.** When "Send again" hands the Send screen a pin
(the earlier operation's sender, nonce key and nonce) for the same
sender, the new operation may be signed only for exactly that nonce
key and that nonce. Two operations with one nonce cannot both be
included, so only one of them can ever pay. Another key is refused
with the existing words of "resend-same-way", a nonce that has moved
with those of "resend-moved"; no string was added. It is held in four
places, so that no single one is relied on:

- **On the screen**, before any quote: `aaResendNeedsSameWay` now
  takes the key the route signs on (0 for a fee paid in USDC, the
  passkey validator's key for the passkey signer) and refuses every
  other key; it refused only lanes 1 to 3.
- **When the quote is made**, before any estimate or paymaster
  request: the planner's branch for a quote without a root lane
  refuses a pin on any key other than its own and `prepareAaCalls`
  compares the nonce it read with the pin's; the four USDC-fee quote
  functions (both sources, ETH and token) check the pin against lane 0
  (`resendPinForRoute`); the passkey quote passes the pin through.
  Every quote made under a pin carries it (`AaSendQuote.resendPin`).
- **Before the device prompt** (`checkAaQuoteBeforeApproval`): the
  key again, and for a quote without a root lane a fresh read of the
  lane's nonce.
- **At signing** (`sendAa`, `sendPasskeyCalls`): a fresh read before
  the quote is used up, and a guard around the existing signing guard
  that refuses unless the operation about to be signed carries exactly
  the pin's key and nonce.

Unchanged: every send without a pin (compared, request by request and
quote by quote, with records made by running the f66a560 sources), the
ten-minute rule, the dropped-place notice, which records "Send again"
forgets, and lanes 1 to 3 on the eligible route. The pin is now
cleared after a passkey send, as the owner path already did.

**What was checked.** The builder: check-lanes 270 to 303,
check-passkeys 169 to 180, check-token-gas 358 to 406; with the
sources put back the new checks fail (22, 8 and 40); 24 mutations, 21
caught at once, two caught after a source check was added, one
equivalent; the 46 offline app suites that touch the changed files
pass; tsc and lint clean. The CTO read every changed source line and
ran 18 mutations of its own against check-lanes, check-passkeys,
check-token-gas and check-aa: 17 caught. THE ONE MISSED: the pin's
sender compared with letter case, which would have let a pin that
spells the same address in other letters be ignored; the CTO added one
check per USDC-fee route (check-token-gas 410) and the mutation is now
caught (4 failures). The patch as committed is the builder's plus that
check (patch ids b2642f53584d and dafc3c2f381b). The whole
offline runner ran once, in a fresh worktree at aecf1d0 with this
patch and that of p33-15c applied together (their files do not
overlap): ALL GREEN, engine 1,566, app 14,229 across 74 suites, repo
suites 2,601 across 16. Committed as 567b77b.

**Known limits.** Stand-in nodes, bundlers and paymasters only;
NOTHING ON A DEVICE: no "Send again" has ever been offered on the
emulator, because the test bundler includes within seconds (the open
entry on parallel sends). The EIP-7702 upgrade route and the
EIP-7702 eligible route were not driven separately; they share the
branches that were.

**What remains possible** (not repaired; the first two are questions):

1. A pin that names another sender is ignored, as before, on every
   route. If the account type was switched between the Kernel account
   and EIP-7702 for the same owner, the new quote's sender differs
   from the pin's, the pin is ignored and both operations could be
   included. Neither existing sentence fits a refusal there.
2. An old record without a stored nonce gives no pin, so its re-send
   is not bound to the earlier place on any route.
3. In the short time between the last fresh read and the signing, the
   signing guard still refuses a moved nonce, but on the Circle route
   a permit, and on the EIP-7702 upgrade an authorization, has been
   signed by then, so "Nothing was signed or sent." is not exact in
   that case (the same was already true of the fee guard).
4. On the USDC-fee routes the bundler's fee floor is read before the
   pin is checked (a read, not an estimate).

### p33-25a (2026-12-26 UTC): on the emulator, TalkBack on the purchase card, the payment line, the warnings and the footer (item 25, the finding pass; no code)

One agent drove the emulator (Expo Go, the app served from wt-app41
at d1b56c0, English) with TalkBack 14.2 on, by the method of pass
p20c: what TalkBack said was read from its own log lines, and focus
was moved with a virtual keyboard sending TalkBack's own shortcuts
(next item, previous item, activate), which is the equivalent of a
swipe and not the gesture itself. Limits kept: Path 1 only, six runs,
TWO SIGNATURES (both purchase approvals, each card read in full by ear
and by dump first), NO PAYMENT APPROVED (both payment sheets were
rejected), no model, no scripts/testnet. The pass only finds; nothing
tracked by git was changed.

**The main question: can a TalkBack user get Sign enabled at all? YES.**
Since p32-1k the approving button works only once the top and the end
of the request have been on screen. Moving to the next item again and
again makes TalkBack scroll the sheet, and Sign became enabled at the
step on which focus reached the last item of the content, in every
run taken to the end (four), and likewise "Approve & send batch" on
the payment sheet. Reject was reachable and worked every time it was
tried, also while the approving button was still held back.

**What is heard.** The card is read in full and in the order of the
screen: the unverified-origin box, the title, the dApp, the accounts,
the purchase heading and its explanation, each row (the label and the
value are separate stops; "as the request names it" is spoken), the
warnings, "Exactly what is signed", the raw message as one long
utterance, the closing notes, then Sign, and Reject. On the payment
sheet the matching line comes right after the account rows and long
before the buttons, as one utterance with the item last. The
far-expiry, the differing-payment and the expired warnings were each
spoken in full, before the buttons.

**Findings, most serious first** (none repaired in this pass):

1. THE SHEET OPENS WITHOUT A WORD AND FOCUS STAYS ON THE SCREEN
   BEHIND IT. Nothing is announced when a request sheet opens; going
   forward the user first passes about twenty items of the screen
   behind, some of which can be activated (the pairing field,
   "Disconnect", Expo Go's Tools). The sheet is not a modal window
   (p32-1l's finding about a hardware keyboard has the same cause).
2. FOCUS IS THROWN OUT OF THE SHEET WHILE IT IS BEING READ, back to
   the screen behind: seven times in four runs, each costing about
   twenty steps to return. The agent infers it happens when TalkBack
   scrolls the sheet.
3. The approving button's state is silent: the line "Scroll to the
   end of this request to approve it." was never heard (in the forward
   order the button comes after the content, so it is enabled by the
   time focus reaches it), and nothing is said when it becomes
   available. How a held-back Sign is announced was not established:
   focus never landed on it in that state.
4. No warning is announced as a warning; each is plain text.
5. Every row is two stops (about 45 on the card); the 42- and
   66-character values and the raw message are read character run by
   character run; "Exactly what is signed" is not a heading.
6. The test-network banner of the screen behind sits between Sign and
   Reject in the order (and Expo Go's Tools before Sign).
7. Low: TalkBack read a pasted pairing link aloud twice (kept only
   masked).

**Beside TalkBack.** From about 04:57 UTC the phone's WalletConnect
client could not reach the relay; the answer of the last run (a
Reject) never reached the agent's program, which timed out, and ONE
CONNECTION TO SCOUT IS STILL LISTED ON THE PHONE: Disconnect was tried
four times, once after a reload of the app, and it stays listed. The
agent's program has ended that connection from its own side. A later
pass removes it when the relay answers again.

**What the CTO checked.** On the public node at block 12,414,376: the
smart account's test USDC 17.134806, the paymaster allowance, its
EntryPoint nonce 69 and its ETH, all as before the pass. On the phone:
no accessibility service enabled, accessibility off, touch exploration
off, the Google keyboard. In the kept speech files (55): the matching
line, the three warnings word for word, no file with the reason line.
The kept files hold no pairing link.

**Known limits.** Expo Go on the emulator, English, Path 1 only; the
real two-finger scroll and the swipe gestures were not made (adb input
bypasses TalkBack); a warning that appears while the card is open was
not reached (item E of the brief). The agent's slips are in its
timeline: one finger touch sent while no prompt showed, TalkBack's
reading control changed and set back (one flag remains in TalkBack's
own preference file), one reload of Expo Go beyond the brief.
Evidence: .local/p33/p33-25a/ (git-ignored, masked).

### p33-22a (2026-12-26 UTC): the development build is no longer on the emulator (item 22, the regular-account half; stopped after its first steps; no code)

The pass was to show the regular account of the development build's
throwaway wallet paying by Path 2 with a real settlement. It stopped
before anything was signed, sent or spent, because THE DEVELOPMENT
BUILD com.anonymous.shibawallet IS NOT INSTALLED ON THE EMULATOR, and
its throwaway wallet's data is gone with it. AGENTS.md said it was
there "as pass p32-4a left it", not looked at since the restart of the
Mac on 2026-12-24.

**What was found.** The package manager lists only Expo Go and the adb
keyboard; no package is kept with its data either. The emulator's
quick-boot snapshot is dated 2026-12-21 04:00 local time, six minutes
before the kept build's file. The agent's inference, not confirmed:
that snapshot was saved when p32-4a closed the emulator for Gradle,
before the install; the Mac's restart left no later one; and the quick
boot of 2026-12-25 brought back the device as of that snapshot. If so,
EXPO GO'S STORAGE ALSO WENT BACK TO 2026-12-21, about 09:00 UTC: the
real wallet's keys and accounts are older than that and are there,
but what the app stored on the phone after it (its records of the
later payments of phase 32, its settings) would be as of then. This is
not confirmed either; pass p33-22b looks.

The throwaway wallet's phrase was never kept, so its regular account
0xb61E7c3dB2798B4Ab1d4465CCFd24169484d7051 cannot be restored; it held
nothing. The installed build would still have fitted: nothing that
changes native code differs between 732cec2 and cd9aa26, and the kept
file has the SHA-256 recorded in p32-4a.

The leftover connection to Scout (p33-25a) was still listed after one
more Disconnect, with no message on screen. A connection that will not
end and says nothing is a finding of its own; its cause is not
examined.

**What the CTO checked.** The package is absent (the package
manager's own answer); the snapshot's files carry that date; the kept
build's SHA-256. The chain readings before and after agree on two
public nodes: nothing moved.

**What follows.** Pass p33-22b installs the kept build again without
Gradle, makes a new throwaway wallet, funds it with 0.50 test USDC
from Account 1's regular account, runs the pass, and at the end closes
the emulator gracefully and starts it again so that the snapshot is
fresh. A snapshot that is days old is a standing risk: every crash or
restart of the Mac returns the device to it.

### p33-22b (2026-12-26 UTC): in the development build a regular account pays by Path 2 and the company settles it, and the shop refuses the paid order (item 22, the regular-account half; no code)

The continuation of p33-22a by the same agent, with the brief extended
by the CTO: the kept build installed again without Gradle, a new
throwaway wallet, the runs, and the emulator closed and started again
so that its snapshot is fresh. ONE SIGNATURE in the whole pass. Two
real transactions, both on Ethereum Sepolia.

**The build and its wallet.** The kept file
(shiba-devclient-732cec2-debug.apk, the SHA-256 of p32-4a) was
installed with adb; nothing that changes native code differs between
732cec2 and cd9aa26, and the app as of cd9aa26 was served to it from a
worktree on port 8082. A new throwaway wallet was made through the
app's own first-run flow; its regular account is
0x6a4A70e6E77F203a1A144169642D400B126D1F3b. No app PIN.

**The top-up.** 0.50 test USDC from Account 1's regular account in
Expo Go to that address, by the app's Send screen, the recipient
compared character for character on the Review:
0xf2ab14b76272a61221dbd85a3076344789e095122b01b2823865f090927b73b7,
block 12414547, status 1 (within the Chairperson's standing word on
small top-ups of throwaway test accounts).

**Run 1, with a real settlement.** The build connected as the regular
account, the card was read in full and signed once, the shop verified
the payment "as a regular account", and the company's submitter sent
0xcc6868711372c369cfaa424b85b8f688ee1ba9486c0d1c94dabc66a171c5c435:
block 12414572, status 1, from the company's account to the token, a
Transfer of 250,000 base units from the throwaway account to the
payee. THE SHOP THEN REFUSED THE ORDER: "The token does not report the
authorization as used, so transaction … did not settle it." The buyer
had paid and got no receipt.

**Why (confirmed in the code by the CTO, the node's part inferred).**
The shop's finishSettlement hands the engine's
verifyX402SettlementReceipt no block, so the token's
authorizationState is read at the latest block
(packages/chains-evm/src/agent-payments/x402-exact.ts; shop.mjs). The
agent read that state on two nodes afterwards: false at block
12414571, true at 12414572 and later. The inference is that the public
node answered the state read from a server still one block behind the
one that had served the receipt. The app solved the same problem for
its own reads in an earlier phase (readAtInclusionBlock). Slice
p33-22c repairs the shop.

**Runs 2 and 3.** A Reject while Sign was still held back: "The
wallet did not pay: User rejected.", as the README says. The trial
authorization-expired: the warning appeared word for word and was
rejected; the run said it "went as it should".

**The build against Expo Go.** The footer is the same: the approving
button and Reject in place, the approving button held back until the
end of the request has been on screen, Reject working from the top.
There is no "Connect as" choice (no bundler). Differences: the
fingerprint prompt offers "Use PIN" where Expo Go's offers "Cancel";
the window does not resize for the keyboard (item 16, seen again); the
development client's own start link also reaches the app's link
handler, which answers "There is no wallet on this phone yet, so this
link was not opened."; the development client's floating Tools button
lies over the Settings gear and later over the card's message box;
log toasts appear in the build as in Expo Go.

**Findings beside the refusal.**

1. In the build a log toast lay over the footer and "Approve
   connection", shown as enabled, did nothing on four taps until the
   toast was dismissed; the toast's own close mark lies inside
   Reject's bounds. The toast came from WalletConnect's "No internet
   connection detected" when the emulator's Wi-Fi changed networks.
   A development build only; a release build has no such toast
   (item 23 would show it).
2. After the relaunch Expo Go's Home ends 136 px short, the frame
   matter already carried (item 17).
3. The connection to Scout left by p33-25a is still listed.

**The emulator's snapshot is fresh.** Closed by its window's Close
button and started again by the command of docs/agent-rules/
EMULATOR.md: the snapshot's memory file is dated 2026-12-26 06:09:48
UTC, the build is still installed, Expo Go is on the real wallet's
Home. New process ids: emulator 41599, caffeinate 41881. Whether Expo
Go's storage went back on 2026-12-25 could not be settled: Activity
shows rows of 2026-12-21, but they look like the indexer's view and no
list kept only on the phone was found to compare.

**What the CTO checked** on the public node at block 12,414,629: both
transactions (block, status, sender, target, selector, the Transfer
logs and their amounts); the balances (the throwaway account 0.25
test USDC, Account 1's regular account 57.852201, the payee 23.672598,
the smart account unchanged at 17.134806); the company's account has
sent eight transactions and holds 0.00495 test ETH; the snapshot's
date; the processes; the build installed; nothing listening on 8082;
the code behind the refusal. The kept files hold no pairing link and
no line of twelve words.

**The agent's slips.** THE NEW THROWAWAY WALLET'S TWELVE WORDS
APPEARED IN THE AGENT'S OWN TOOL OUTPUT: its capture helper echoed the
screen while the phrase was shown. The words are in no kept file and
in no report, but they are in that agent's transcript on the
development Mac. The wallet holds 0.25 test USDC and nothing else; it
is to be treated as exposed and used only for test coins that may be
lost. A capture tool must not echo while a phrase screen is open; the
next brief that makes a wallet says so. Also: one fingerprint touch
sent while no prompt showed; two characters of the address dropped by
adb's text input, caught in the dump before the Review; the developer
menu opened twice by the overlapping Tools button.

**Known limits.** One purchase; the build on the emulator only; the
smart account in the build is not reached (no bundler; the forwarder
question). Evidence: .local/p33/p33-22a/ (both passes; git-ignored,
masked), with the CTO's reader cto-verify.mjs.

### p33-25b (2026-12-26): a request sheet announces itself to a screen reader, keeps the focus and says why its approving button is held back (item 25, the repairs; offline)

The repairs of what pass p33-25a found with TalkBack. Each mechanism
was first looked up in the source of the installed React Native
(0.86.3) for Android and for iOS; none was assumed. NOTHING HERE IS
PROVEN ON A DEVICE: the checks show what the code hands to the
platform, not what TalkBack or VoiceOver does with it. Pass p33-25c
looks.

**What changed.**

- **The screen behind (findings 1, 2 and 6).** The navigator and the
  test-network banner now sit in one view that is always rendered and
  that is hidden from screen readers exactly while a request sheet or
  the sent view shows (`importantForAccessibility` set to
  "no-hide-descendants" for Android, `accessibilityElementsHidden` for
  iOS; the sheets' backdrops are also modal views for VoiceOver). The
  screen behind is never mounted anew, and nothing is drawn
  differently. A real Modal was not used: it is a separate window and
  would draw above the app's lock.
- **The opening (finding 1).** The sheet's first line, the origin
  line, is one stop that says "New request: <title>." and then the
  line itself, and it is sent the screen reader's focus once for each
  request, after its layout and a short settle. The title moved from
  each body into the frame and is drawn in the same place.
- **The approving button (finding 3).** While it is held back and the
  footer shows a reason, the button's spoken label is its title and
  that reason; its disabled state was already exposed. When it becomes
  available after such a hold, "<button> is available now." is
  announced once. THE RULE OF p32-1k IS NOT WEAKENED FOR ANYBODY:
  the same conditions hold the button back, and no code asks whether a
  screen reader runs (a check and a mutation hold that).
- **Warnings (finding 4).** On a request sheet every warning box is
  spoken "Warning: " and its sentence, whole (the word already in the
  string table). A role was not used: on Android it adds only the
  system's own word, in the phone's language, and on iOS nothing.
- **Rows and headings (finding 5, the safe parts).** A label and its
  value are one stop, the value spoken WHOLE; nothing that is spoken
  is shortened (an address, a digest, an amount, the message).
  "Exactly what is signed" is a heading. The raw message and the
  payment line are unchanged.

Two strings are new ('wc.sheet.opening', 'wc.approve.available'),
with Spanish drafts, unreviewed. The agent-purchase module is
untouched and still removable.

**What was checked.** The builder: a new suite, check-sheet-a11y (62
checks: the pure helpers and source checks of the JSX), check-i18n
472 to 475; with the sources put back, the new source checks fail
(28); 22 mutations, all caught; tsc and lint clean. The CTO read every
changed source line and ran 16 mutations of its own against six
suites: 15 caught. THE ONE MISSED: the opening focus still sent after
the sheet had closed, when a timer fires although it was cancelled;
the CTO added a check (the suite is now 63) and the mutation is
caught. The whole offline runner in a fresh worktree at b6c8142 with
the final patch: ALL GREEN, engine 1,566, app 14,295 across 75 suites,
repo suites 2,601 across 16. Committed as bef115d (patch ids: the
builder's 8f7c8e51fe05, as committed e832b5f84ecd).

**Left open by the slice** (the builder's findings):

1. A hardware keyboard can still move the input focus to the screen
   behind a sheet (p32-1l's finding): no React Native property blocks a
   subtree's keyboard focus; a native change would be needed.
2. With the rows merged, a screen reader user can no longer select or
   copy a row's value. An explicit "Copy" action would give it back; it
   belongs with the Copy actions already waiting on the Chairperson.
3. The footer's reason line is still a stop of its own, so the reason
   is heard twice.
4. The holds that show no reason line (the identity lock, a quote not
   ready) are announced as disabled without a reason.
5. The warnings of the balance-change preview use a glyph, not the
   warning box, and get no spoken prefix; the sent view's warnings
   neither.
6. Expo Go's own Tools button cannot be hidden by the app.

**Questions** (the CTO's answers until the Chairperson says
otherwise): the two new sentences and their Spanish drafts stand as
drafts; the rows stay merged; the footer's reason line stays; the
prefix stays on request sheets only; the heading on "Message (exactly
what is signed)" stays. Each is looked at again after pass p33-25c.

### The Chairperson's answer on pushing (2026-12-26)

"Doge approved to push phase 33 commits if all pre-push checks are
green." The CTO's reading: as for phase 32 since 2026-12-21, this
phase's verified commits may be pushed, each time after the pre-push
checks (the whole offline runner with the bundle in the main checkout
on the commit to be pushed; the secret scan of the tree of every
unpushed commit; the CTO's own search of every added line and every
commit message with nine patterns), and CI is checked after each push.
A push is made only when every one of them is green. The commit that
holds the plan of phase 34 (cd9aa26) lies among this phase's commits
and is pushed with them; that plan stays a proposal, not approved and
not opened. Nothing else is changed by the answer: phase 32 is not
closed, and nothing is posted anywhere by the CTO.

### p33-22c (2026-12-26): the shop reads the token's state as of the block that included the settlement, and a read it cannot make is not a refusal (from pass p33-22b; offline)

The repair of what pass p33-22b found: the demonstration's shop refused
an order the buyer had paid. Offline only: stand-ins, no node, no key,
no emulator. NOT RUN AGAINST A REAL NODE AND NOT SEEN ON A DEVICE.

**The cause, as far as the code shows it.** The shop's finishSettlement
handed the engine's verifyX402SettlementReceipt no block, and the engine
then reads the token's authorizationState at `context.blockTag ??
'latest'` (packages/chains-evm/src/agent-payments/x402-exact.ts). So the
read that decided the order was made at whatever block the answering
server called the latest. That the public node answered the receipt and
that read from servers at different blocks stays an inference (entry
p33-22b); the code cannot confirm it, and the documents and comments of
this slice now say so (the builder's drafts stated it as observed; the
CTO reworded four passages). A second weakness was found on the way: an
error of the node during that read reached the shop's router and was
answered as HTTP 500.

**What changed** (demo/agent-purchase only; the engine is unchanged).

- **The read is pinned to the receipt's own block.** A new
  checkSettlementAtItsBlock calls the engine with the receipt's
  blockNumber as the block. Before each read it asks the node for its
  newest block and does not read while the node reports an older one. A
  receipt that does not name its block is taken as not found yet. The
  engine checks the receipt before it reads anything, so a receipt
  without the payment is still refused at once.
- **A read that cannot be made is not a refusal.** The shop tries 16
  times, 2 seconds apart (about 30 seconds, exported as
  STATE_READ_WAIT; the app's readAtInclusionBlock uses the same bound
  for the same kind of read). If the read still cannot be made, the
  order stays "settling", the state slice p33-21b uses for an unknown
  outcome; the shop keeps the block and the last reason, writes one
  line in the order's history and answers HTTP 502, which Scout already
  reads as "the shop could not take it yet". Every later look at the
  order tries the read once and pays the order when it can be made. A
  state that reads unused AT THAT BLOCK is still refused with the
  engine's sentence.
- **The run's wait** (walletconnect-run.mjs). For a transaction the
  shop found included, the close of the authorisation's window no
  longer ends the wait: the window decides only whether a transaction
  can still be included. Two new lines ("… is not settled yet: its
  settlement transaction … was included in block …" and "Included, not
  confirmed: … neither paid nor refused …") and a matching branch of
  the lost-answer trial's verdict. Without this the run would have said
  "Not found … can no longer be paid" of an order the buyer may have
  paid.
- **Stand-ins.** world.mjs takes a shopTransport option; the new
  stand-ins/lagging-node.mjs plays a node whose servers are not at the
  same block ('latest' one block behind, "header not found" for a block
  it does not have, a newest block that lags). The wording "header not
  found" is what a Geth node is expected to answer; it was not checked
  against a real node.
- demo/agent-purchase/README.md and docs/PERSONAL_AGENT_DEMO.md each
  carry a note.

**Cost.** In the worst case one hand-in now holds Scout's request for
about 60 seconds (the wait for the receipt) plus about 30.

**Checks.** check-agent-settlement 222 to 245 and
check-agent-cut-broadcast 78 to 86; the other demonstration suites
unchanged. The builder: with the two sources put back to b6c8142, 13 of
its new settlement checks and all 7 of its new run checks fail; 14
mutations, all caught; lint clean. The CTO read the whole source diff
and ran 10 mutations of its own: 7 caught, 3 MISSED (a receipt without
its block taken at the hand-in; the same at a later look; the window
still ending the wait when the shop learned of the inclusion only
during the wait). The CTO added four checks (a node whose first two
receipts name no block; one whose receipts name none for a while, at
the hand-in and at a later look; an inclusion learned during the wait,
with the window passing afterwards), and the three are caught.
The whole offline runner in a fresh worktree at 69df308 with the three
final patches of p33-22c, p33-15d and p33-25d together: ALL GREEN,
engine 1,566, app 14,336 across 75 suites, repo suites 2,632 across 16.
Committed as 28a4856 (patch ids: the builder's 8238bd343446, as
committed ce66ead178db).

**Left open.**

1. scripts/prototypes/personal-agent/x402-reference/outside-shop.mjs
   reads the same state with no block (readAndCheck, used by its
   lookForSettlement and confirmPaid), so it has the same weakness, and
   its lookForSettlement keeps a refusal for good. Not repaired here.
2. The read pins a block number, not a block hash: after a
   reorganisation the number may name another block. Not handled.
3. That a real node answers a read at a block it does not have with an
   error, and not with an older state, is expected and not checked.
   The question for the newest block before each read covers a server
   that says truthfully where it is; a load-balanced address may answer
   that question and the read from different servers too.
4. Nothing of this has run against a real node: the next Path 2
   settlement on Sepolia shows the read at the receipt's block for the
   first time.

**Questions** (the CTO's answers until the Chairperson says otherwise).
Whether the engine's verifyX402SettlementReceipt should stop defaulting
to 'latest' (the block made a required input, or taken from the receipt
itself), so that no caller can leave it out: the CTO would do it in a
slice of its own, since it changes the engine's interface and its
tests; not done. Whether the read should name the block by its hash:
left as it is for a demonstration on a test network.

### p33-25c (2026-12-26 UTC): on the emulator, TalkBack on the request sheets after the repairs of p33-25b (item 25, the verifying pass; no code)

Expo Go on the Android emulator, the app as of bef115d (Metro now from
the scratchpad worktree wt-app42), English, Path 1 only, with the
method of pass p33-25a (speech read from the system log, focus moved
with a virtual keyboard). Two purchase approvals were signed; NO
PAYMENT WAS APPROVED and nothing was sent. Evidence, masked, in the
git-ignored .local/p33/p33-25c/ (42 speech files, 13 screens, the
consoles, the chain readings before and after).

**The verdict on each finding of p33-25a.**

1. The sheet opening without a word, the focus behind it: REPAIRED.
   With TalkBack on before the sheet came, every sheet announced itself
   and took the focus on its first line ("New request: Sign typed data.
   Warning: UNVERIFIED …", "New request: Batch request (1 call). …",
   "New request: Connection request. …"; nine openings). Going all the
   way round in both directions (38 steps each way) reached no item of
   the screen behind. STILL A STOP: Expo Go's own "Tools" button,
   between the last content item and the approving button; it is Expo
   Go's overlay, outside the app's views (that a build without Expo Go
   has no such stop is an inference). Between two sheets the focus
   rests for about a second on the "Navigate up" button of the screen
   behind.
2. The focus thrown out of the sheet: NOT SEEN AGAIN in four whole
   readings forward, one backward and two of the payment sheet (it
   happened seven times in p33-25a).
3. The approving button: PARTLY. Held back it is spoken with its
   reason and as disabled ("Sign. Scroll to the end of this request to
   approve it.. Button. disabled"), and activating it does nothing. Its
   release is said once and is not lost ("Sign is available now.",
   queued; the item being read was spoken whole afterwards). NOT RIGHT:
   ONCE RELEASED THE BUTTON WAS STILL SPOKEN WITH THE REASON ("Sign.
   Scroll to the end of this request to approve it.. Button", without
   "disabled"), on Sign, Approve & send batch and Approve connection;
   the view kept that description with TalkBack off too. Slice p33-25d
   repairs it. Reject worked at every stage tried.
4. Warnings: REPAIRED. Every warning box was spoken "Warning: " and
   then whole (the unverified origin, the names, the recipient without
   code, the far expiry, the differing payment, the expired approval,
   the typed-data caution).
5. Rows: REPAIRED on the purchase card: one stop a row, "Label: value",
   the value whole and character for character as drawn (the payee, the
   token contract, the 66-character terms digest, the price, the
   signing account). The two headings are announced as headings. Not
   part of the repair: on the payment sheet the EntryPoint deposit's
   label and amount are still two stops.
6. The footer's reading order: REPAIRED. The test-network banner of the
   screen behind is gone from it.

On the payment sheet after a signed approval the matching line was
spoken in full; that payment was rejected.

**With TalkBack off.** No visible difference from the screens of
p33-25a (compared by eye at half size). A long press on the payee's
value still starts text selection. A held-back Sign ignores a tap;
Reject works from the top.

**Other findings.**

1. The Scout connection left by an earlier pass would not disconnect
   (one Disconnect, confirmed; it stayed listed, with no message), and
   the next two pairings failed in Expo Go with "Pairing failed /
   Subscribing to … failed, please try again."; a reload did not help.
   AFTER A FORCE-STOP AND START OF EXPO GO the leftover connection was
   gone ("Scout … disconnected." in Recent activity) and every pairing
   worked. Whether the Disconnect was delivered then or the session
   ended another way is not known.
2. A hardware keyboard still reaches the screen behind a sheet (Tab
   reached the pairing field after 16 presses, the Up arrow the scan
   button at once), as slice p33-25b said it would.
3. TalkBack's text shows "it.." where the label's full stop meets its
   own ". Button"; whether that is audible was not checked.

**The agent's slips.** One screenshot showed part of a pairing link
(the field still held it during a failed pairing); the agent deleted
the file at once and kept no copy, but the image was shown to the agent
once, so it is in that agent's transcript on this Mac. The pairing it
belonged to had failed. TalkBack's first focus read the same field; the
speech filter withheld those lines. One extra force-stop and start of
Expo Go and one reload.

**Checked by the CTO afterwards.** On a public node at block 12414927:
the smart account holds 17.134806 test USDC, its allowance and its ETH
are unchanged and its EntryPoint nonce for key 0 is 69, all as before
the pass. On the device: no accessibility service enabled, touch
exploration off, the Google keyboard, Expo Go in front. Metro on 8081
is served from wt-app42 at bef115d (process ids 56746 and 56789); the
old Metro's processes are gone. The kept files hold no pairing link and
no uuid-shaped string (the only matches are the masking tools' own
patterns); the speech files hold the lines quoted above.

**State left.** Expo Go in front on the real wallet's Home, Account 1,
Ethereum Sepolia, English, TalkBack off, NO WalletConnect connection
listed. The emulator and its caffeinate as before.

### p33-15d (2026-12-26): the lane guard on the session-key paths (item 15, "S3" of the reading p33-15a; offline)

Every operation a session key signs goes through sendSessionCalls
(app/src/wallet/sessions.ts): a manual session's test operation, a
recurring payment or subscription whose key is on the phone, a
recurring swap. Until now nothing stopped a second operation of the
same permission while the first still waited: its key was read (and its
prompt shown), it was signed and handed to the bundler, which refused
or replaced it, and the card said "failed". Stand-ins only; NOT SEEN ON
A DEVICE.

**What changed.**

- **The guard.** One call of the existing assertAaLaneFree in
  sendSessionCalls, for the lane the operation is signed on (the
  permission's own nonce key, taken from the spec; equal to
  sessionNonceKey(permissionId), which a check pins). It runs after the
  local checks and the endpoint's chain check, and BEFORE the fees are
  read, the bundler is asked for an estimate, the session key is read
  or anything is signed. A waiting operation on a root lane, on another
  permission's lane, at another account or on another network does not
  block it.
- **The words.** The existing sentences ("An earlier operation is still
  waiting." and the lane-busy sentence, which ends "Nothing was signed
  or sent."); no new string. The reading proposed to call the attempt
  "not sent" on the recurring-payment and swap cards; the builder found
  that outcome defined as "the network or the bundler could not be
  reached", with a card line that says so, which would be untrue here,
  and stopped. The CTO chose the outcome "refused" (the type's own
  definition: "the wallet or the account refused it"): the card reads
  "Last payment attempt refused: An earlier operation from this account
  is still waiting to be included. … Nothing was signed or sent." (and
  "Last swap attempt refused: …"), for both forms of the guard's
  refusal. Before the slice such a collision read "failed".

**What the guard does not do** (read in the code or run in the checks).

1. THE TEN-MINUTE RULE HOLDS ON SESSION LANES TOO: a record older than
   ten minutes whose lane has not moved counts as free unless the
   bundler still reports the operation. On a bundler whose lookup finds
   only included operations, the guard closes the window for the first
   ten minutes only; after that a second operation for the same nonce
   is let through as before the slice (a check shows it). The rule is
   one of the product choices waiting on the Chairperson.
2. "Test this session" asks for the device's authentication before
   sendSessionCalls, so on that path the refusal comes after one
   prompt (still before the session key's own). Refusing earlier needs
   a change of the screen; not made.
3. An old record without a stored nonce is on no session lane; whether
   any exists on the device is not known.
4. Operations signed with a key held elsewhere (a merchant's
   subscription key, a dApp's key), operations from another device, and
   two attempts that both pass the guard before either is recorded.

**Checks.** check-sessions 199 to 215, check-recurring 218 to 226,
check-dca 180 to 187, check-lanes 303 to 311; type check and lint clean.
The builder: with sessions.ts put back to 69df308 the new checks fail in
all four suites; 15 mutations, all caught (two only by a pin of the
source, being equal in behaviour). The CTO read the source change, made
the "refused" mapping and one more check in each of the two card suites
(the guard's "could not be checked" form), and ran 12 mutations of its
own: 12 caught. The whole offline runner in a fresh worktree at 69df308
with the three final patches of p33-22c, p33-15d and p33-25d together:
ALL GREEN, engine 1,566, app 14,336 across 75 suites, repo suites 2,632
across 16. Committed as bc40ce1 (patch ids: the builder's 50c8459c13e7,
as committed 14765391a6d6).

**Question** (the CTO's answer until the Chairperson says otherwise):
the card says "refused" for a lane refusal.

### p33-25d (2026-12-26): a released approving button is spoken with its title alone (from pass p33-25c; offline)

Pass p33-25c heard a released approving button still spoken with the
reason of the hold that had ended. THE CAUSE WAS FOUND IN THE SOURCE OF
THE INSTALLED REACT NATIVE (0.86.3, Android,
BaseViewManager.java, updateViewContentDescription): the view's
content description is set only when there is something to set, so
when the label is taken away the old description stays. Slice p33-25b
passed a label only while the button was held back.

**What changed.** approveButtonSpokenLabel (app/src/a11y.ts) always
answers a label: the title with the footer's reasons while held back
with a reason, and otherwise the title alone; the sheet's ApproveButton
always hands it to Button. Nothing a sighted user sees changes, and the
rule of when the button may be pressed is untouched.

**Checks.** check-sheet-a11y 63 to 65 (the label is a string in every
case; a mutant that hands the label over only while held back is
caught). The CTO's five mutations: five caught. The whole offline
runner: the same run as for p33-15d, ALL GREEN. Committed as c9bab39
(patch id 2f33295538fe). NOT SEEN ON A DEVICE: the next pass with a
request sheet reads the released button's description (a dump of the
screen shows it without TalkBack).

### The fourteenth push, of 35 commits (2026-12-26)

The first push of this phase's commits, after the Chairperson's answer
of 2026-12-26: the 35 commits from fe14882 to 3cf51e4 (origin/main
went from 3de385e to 3cf51e4). Among them is cd9aa26, the plan of
phase 34, which stays a proposal.

The checks before it, all green: the whole offline runner with the
bundle in the main checkout on 3cf51e4 (engine 1,566; app 14,336
across 75 suites; repo suites 2,632 across 16; 100 steps passed, the
two live-only steps skipped); the secret scan of the tree of each of
the 35 commits (clean every time); the CTO's search of the 12,587
added lines and of every commit message with nine patterns. That
search matched 14 added lines with a run of 64 or more hex characters
and two with the path of the secrets folder's environment file; the
CTO read each: transaction and operation hashes on Sepolia, call data
and stand-in signatures in check fixtures, one made-up digest in a
check, and two lines of a script's header that name the file to load,
as the secrets rule file itself does. No pairing link, no key, no
endpoint with a key, no uuid-shaped string, no name of a key file. The
commits carry the author name and address that every earlier commit of
the repository carries.

CI completed with success for 3cf51e4. This record is local until the
next push.

### p33-25e (2026-12-26 UTC): on the emulator, a released approving button is spoken with its title alone (slice p33-25d seen; no code)

Expo Go on the Android emulator, the app as of 7e36fab (Metro now from
the scratchpad worktree wt-app43), TalkBack on, one run of Scout on
Path 1. NO SIGNATURE WAS MADE and no payment approved: the connection
was approved and the purchase card rejected. Evidence, masked, in the
git-ignored .local/p33/p33-25e/.

**What was heard.** On the connection sheet: held back, "Approve
connection. Scroll to the end of this request to approve it.. Button.
disabled"; then the announcement "Approve connection is available
now."; released, "Approve connection. Button". On the purchase card:
held back, "Sign. Scroll to the end of this request to approve it..
Button. disabled"; "Sign is available now."; released, "Sign. Button".
A dump of the screen after each release shows the button with the
description "Approve connection" and "Sign", enabled. The rest was as
in p33-25c.

**Not checked.** A second hold after a release (the label getting its
reason back and losing it again): no wallet trial makes a warning
appear after the card has opened, and the payment trials need a signed
approval, which this pass did not allow. The connection sheet's own
opening announcement was not heard this time, because TalkBack was
turned on only after the sheet was open (the new rule that nothing is
captured while the pairing field could hold a link; that rule was kept:
the check ran on the device and printed counts only).

**Slips and oddities.** TalkBack's reading control was found changed
from Characters to Actions during the pass, cause not found; the agent
set it back. One unlock took two tries; one scripted tap on Reject was
refused and Reject was done through TalkBack.

**Checked by the CTO afterwards.** On a public node at block 12415118
the smart account holds 17.134806 test USDC and its EntryPoint nonce
for key 0 is 69, as before. No accessibility service enabled, touch
exploration off, the Google keyboard, Expo Go in front. Metro on 8081
is served from wt-app43 at 7e36fab (process ids 42946 and 42992); the
Metro of wt-app42 is gone and that worktree was removed. The kept
files hold no pairing link and no uuid-shaped string; the speech files
and the dump hold the lines quoted above.

**State left.** Expo Go in front on the real wallet's Home, Account 1,
Ethereum Sepolia, English, TalkBack off, no WalletConnect connection
listed.

### p33-22d (2026-12-26 UTC): in the development build, a Path 2 purchase against the repaired shop is paid and its receipt handed out (slice p33-22c against a real node; no code)

The run of p33-22b again, with the demonstration as of ec3b7eb (which
holds slice p33-22c): the development build's throwaway regular account
0x6a4A70e6E77F203a1A144169642D400B126D1F3b pays by Path 2 and the
company settles it. One signature, one payment of 0.25 test USDC (the
throwaway's whole balance); the company paid the gas. Evidence, masked,
in the git-ignored .local/p33/p33-22d/.

**What happened.** The purchase card was read whole before signing
(from the throwaway to the payee, 250000 base units, a window of five
minutes). The shop verified the payer as a regular account, the company
sent transaction
0xf93482036f38534411d75a863280f4d26568f4e3e7d76402970703f35c7d53af
(its nonce 8), and THE HAND-IN COMPLETED AT ONCE: "Paid: the
settlement … was included in block 12415156. Receipt rcpt_ord_0001 is
ready.", the receipt handed to Scout, the run ended as expected, exit
code 0. In p33-22b the same run ended with the paid order refused.

**What this shows, and what it does not.** The repaired shop pays a
paid order against a real node. The run's console names no state read
and no block for it, so THAT THE READ WAS MADE AS OF THE RECEIPT'S
BLOCK IS KNOWN FROM THE CODE AND ITS CHECKS, NOT FROM THIS RUN. The
node was not behind this time, so the waiting path ("could not take it
yet", an order left settling, "included, not confirmed") was not
reached against a real node, and neither was a real node's answer to a
read at a block it does not have. Read afterwards on two public nodes,
the token's state for this authorisation is unused as of block
12415155 and used as of block 12415156.

**Checked by the CTO afterwards** (a public node, block 12415173): the
transaction is in block 12415156 with status 1, sent by the company to
the token, with the Transfer of 250,000 base units from the throwaway
account to the payee; the throwaway holds 0, the payee 23.922598,
Account 1's regular account 57.852201 and its smart account 17.134806
test USDC, all as expected; the company's account is at nonce 9 with
4,949,990,474,431,316 wei. On the Mac: the pass's Metro on 8082 is
stopped and the port free; the Metro on 8081 (wt-app43) is untouched;
Expo Go is in front. The kept files hold no pairing link, no
uuid-shaped string and no line of twelve words (the only pattern
matches are the pass's own masking tools). The pass's worktree wt-dev34
(at cd9aa26) was removed by the CTO afterwards; wt-dev33, which the
report calls left in place, had been removed earlier.

**Things the pass noted.** To know when the pairing field no longer
held a link, the agent made one dump on the device and let only counts
leave it (nothing printed or written on the Mac). The build bundled
2,479 modules against 2,488 for the same commit in p33-22b; not looked
into. The development client's start link again produced an app notice
("This link does not open anything in Shiba Wallet."). Expo Go's Home
is still the known 136 px short.

**State left.** The development build is in the background; ITS
THROWAWAY WALLET HOLDS NO TEST USDC NOW (a further run needs a top-up).
Expo Go in front on the real wallet's Home, Account 1, Ethereum
Sepolia, no WalletConnect connection in either app.

### The fifteenth push, of three commits (2026-12-26)

7e36fab, ec3b7eb and 248895e (the records of the fourteenth push and
of the passes p33-25e and p33-22d) were pushed, after the whole offline
runner with the bundle in the main checkout on 248895e (engine 1,566;
app 14,336 across 75 suites; repo suites 2,632 across 16; all green),
the secret scan of the three trees (clean) and the CTO's search of the
148 added lines and of the commit messages with nine patterns, whose
one match is the settlement transaction's hash of p33-22d. CI completed
with success for 248895e. This record is local until the next push.

### p33-22e (2026-12-26): the x402-reference prototype's own shop reads the token's state as of the block that included the settlement (left open by p33-22c; offline)

The outside shop of the prototype
(scripts/prototypes/personal-agent/x402-reference/outside-shop.mjs)
had the weakness slice p33-22c repaired in the demonstration's shop:
its readAndCheck handed the engine no block, so the token's state was
read at 'latest', and its lookForSettlement kept a refusal for good.
Offline only; NOT RUN AGAINST A REAL NODE, and the prototype's real
mode was not run (x402's reference build is not on this Mac since the
restart).

**How the prototype differs.** x402's own server and facilitator take
the payment and settle it; this run only reads, on two paths:
lookForSettlement, which the run's wait calls every five seconds for an
order x402 left pending, and confirmPaid, called once at the end for
every order x402 reported paid. There is no hand-in of ours.

**What changed.** readAndCheck reads as of the receipt's own block,
after asking the node for its newest block (no read while it reports
an older one). confirmPaid tries 16 times, 2 seconds apart (the
demonstration's STATE_READ_WAIT, imported: the real mode already loads
that module); a look tries once, since the run looks again. A read that
cannot be made, a failed question for the newest block and an answer
that is not one 32-byte word are "not established yet": the order stays
settling with its block and the last reason, which the run's wait
already reads (so the window's close does not end it and it says
"included, not confirmed"); nothing is kept as a refusal; confirmPaid
says the payment "is not established" and that "the reading does not
show that it was not paid", and its check fails. A receipt that names
no block is taken as not found yet. A state unused at that block is
still not payment, at the first read. The forwarder's list of methods
was NOT widened: these reads go through the run's read-only node
connection, which already allows both methods. Two crashes of the old
code went with it (a block number that is not hex; a state answer that
is not one 32-byte word).

**Checks.** check-x402-chain 227 to 255. The builder: with the source
put back to 77bb239, 22 of its 26 new checks fail (the other four are
controls); 23 mutations, 22 caught and one equal in behaviour. The CTO
read the source diff and ran 8 mutations of its own: 6 caught, 2
MISSED (a bare "0x" taken as a block number; a failed question for the
newest block thrown on rather than tried again); the CTO added a check
for each and both are caught. The whole offline runner in a fresh
worktree at 77bb239 with the final patch: ALL GREEN, engine 1,566, app
14,336 across 75 suites, repo suites 2,660 across 16. Committed as
76b6180 (patch ids: the builder's 3d9e7d41a97f, as committed
0bea08df6ce6).

**Left open.** The run's lines say "the shop could not yet read the
token's state" for the outside shop too, where it is this run's own
lookup that could not read (they are in walletconnect-run.mjs, outside
the prototype). x402's own reads of the token were not looked at. The
demonstration shop's check of a receipt's block number has no case of a
bare "0x" (the code is the same as here; the check was added here
only). When confirmPaid cannot read the state, the run ends with exit
code 1 and the true words: the CTO's choice.

### The sixteenth push, of three commits (2026-12-26)

77bb239, 76b6180 and 651b923 (the record of the fifteenth push, slice
p33-22e and its record) were pushed, after the whole offline runner
with the bundle in the main checkout on 651b923 (engine 1,566; app
14,336 across 75 suites; repo suites 2,660 across 16; all green), the
secret scan of the three trees (clean) and the CTO's search of the 546
added lines and of the commit messages with nine patterns, which
matched nothing. CI completed with success for 651b923. This record is
local until the next push.

### The Chairperson's answers of 2026-12-26

The CTO's report after the sixteenth push ended with five open points
for the Chairperson, numbered, in these words:

1. The agent mandate document's three decisions: whether the prototype
   goes ahead, whether the app refuses the two kinds of typed data for
   dApps, and whether item 8 is dropped or replaced.
2. Whether a forwarding program on the development Mac may stand in
   for the bundler address in throwaway wallets.
3. Whether phase 32 closes.
4. Phase 34's three questions, and whether and when it opens.
5. Whether "refused" is the right word on the recurring-payment and
   swap cards for a lane refusal. Doge keeps it until told otherwise.

The Chairperson's answer, the same day, word for word:

> 1. go ahead
> 2. yes okay for MVP
> 3. if phase 32 items are completed and validated we can close
> 4. defer to you on this, think it makes sense no issues so far
> 5. refused is okay terminology for now
>
> please begin phase 34 as soon as it is ready to begin

How the CTO reads each answer:

1. "go ahead" is given to a point that held three decisions, each of
   which docs/AGENT_MANDATE.md, section 12, puts with the CTO's
   recommendation. The CTO reads it as a go for all three as
   recommended. Decision 1: the prototype goes ahead, in the shape of
   that document's section 3, outside the app, on a throwaway mandate
   account on Ethereum Sepolia. Decision 2: the app is changed to
   refuse the two kinds of typed data on every dApp connection.
   Decision 3: item 8 of this plan (the same against x402's own
   reference facilitator and server) is dropped for now and not
   replaced. The reading of decision 3 is the least certain, since
   the point named two options and the answer names neither; dropping
   an item does nothing and is undone by a word. A feature in the app
   is not approved by this answer and was not asked for.
2. The forwarding program of "One question" above is approved. The CTO
   reads "for MVP" as its bound: it serves the work on the two MVPs
   with throwaway wallets on the development Mac and on test networks,
   under the description given there (kept under scripts/testnet,
   started only in the way rule 3 of the secrets rules allows,
   listening on the development Mac only, passing on the bundler's
   methods and nothing else, never printing the address). It is not
   approved as a lasting part of the product or for any other key.
3. Phase 32 closes if its items are completed and validated. The CTO
   checked them and closed it; the check and what was not validated
   are in docs/phases/phase-32.md, "The Chairperson's answer on
   closing" and the closing status.
4. The three questions of docs/phases/phase-34.md are left to the CTO,
   and the Chairperson sees no problem with the plan. The CTO's
   decisions are recorded in that file, "The opening". One of them
   closes this phase: phase 33 is closed when phase 34 opens, with its
   open items carried into phase 34.
5. "Refused" stays on the recurring-payment and swap cards for a lane
   refusal (slice p33-15d), for now.

The last line asks for phase 34 to begin as soon as it is ready. With
these answers nothing it needs is missing, so it opened the same day.

Not answered by this message, and still open: everything else listed
in AGENTS.md under "Open decisions and holds". The message says
nothing about pushing phase 34's commits; the answers on pushing so
far named phases 32 and 33.

## Phase 33 closing status (2026-12-26)

Phase 33 opened on 2026-12-25 and was closed on 2026-12-26 by the CTO,
under the Chairperson's answer 4 above, at the opening of phase 34.
It is closed with open items, as phases 29 to 31 were; each is carried
into phase 34 by name. The plan's 26 items, and what became of each:

Part 1, what phase 32 left unseen:

1. The unseen lines on the emulator. PARTLY: the notice of p32-7g was
   seen with a real payment (p33-1a). Not seen: the waiting line of
   p32-7i (WalletConnect's own queue keeps the case from arising on
   that route); the forms of p32-1e run again in the words of p32-7c;
   the refusals of p32-6c; the revocations of p31-3a and p31-3b.
   CARRIED.
2. The smart account in the development build. NOT STARTED: it waited
   on a bundler address. The forwarding program was approved on
   2026-12-26. CARRIED.
3. The documents read against phase 32. DONE (p33-3, 9c36c17), except
   the leadership page, whose tool has not connected since
   2026-12-25. The page is CARRIED (phase 34, item 11).

Part 2, the question:

4. What can add an agent's payments up today. DONE (p33-4): two
   deployed families of contracts did, on a Kernel v3.3 account, in
   read-only simulation on Ethereum Sepolia.
5. The threat analysis. DONE (p33-5).
6. The design document. DONE (p33-6, docs/AGENT_MANDATE.md): a go for
   a prototype outside the app, a no-go for a feature in the app now.

Part 3, the prototype:

7. The prototype. APPROVED on 2026-12-26, NOT STARTED. CARRIED.
8. The same against x402's own reference code. DROPPED (the reading
   of answer 1 above): x402's reference code does not implement the
   payment method that shape needs.

Part 4, the Chairperson's decisions:

9. ANSWERED for the prototype (yes). Whether a mandate becomes a
   feature of the app is asked again after the prototype and the
   evidence of phase 34, part 2.
10. A practised attacker for the model brain. NOT ANSWERED.
11. The audit firm and its scope: still open. The comment on issue
    71: the draft is with the Chairperson.

Part 5, the backlog:

12. The fee margin decoded. DONE (p33-12): in the one recorded case
    the signed maximum was below the fee shown. Ten operations had no
    screen figure on record.
13. "Pay the network fee in USDC" near a gas price of zero. DONE
    (p33-13, fe14882; p33-13b, 124dd15; the probe 8d51bbb; p33-13c,
    8f8418c). The send completed once on the emulator (p33-1c), at a
    base fee near 0.1 gwei. Not seen again, and not at a base fee near
    zero with the last repair.
14. Parallel sends seen for real. NOT STARTED: it needs a bundler that
    holds operations back, which the forwarding program can be.
    CARRIED.
15. What the lane guard does not cover. PARTLY: the reading (p33-15a);
    "Send again" held to the earlier operation's own place (p33-15b,
    567b77b); the transaction lookup after a null receipt in two
    places (p33-15c, 85c8563); the guard on the session-key paths
    (p33-15d, bc40ce1). All on stand-ins, none seen on a device. Not
    started: the proposals S5, S6 and S7 of the reading. The product
    questions the reading raised are not answered. CARRIED.
16. The keyboard in a development build, and sixteen forms on iOS.
    NOT STARTED. CARRIED.
17. Home's frame; taps during "Approved". NOT STARTED. CARRIED.
18. The Spanish leftovers. NOT STARTED. CARRIED.
19. The lines of phase 28 never seen. NOT STARTED. CARRIED.
20. Seed import on Android. NOT STARTED. CARRIED.
21. The broadcast rule. DONE in three parts (p33-21a, 162ce9d;
    p33-21b, 8c51774; p33-21c, 3c99d48). Two public nodes' "nonce too
    low" for an included transaction was taken rightly; "already
    known", time-outs and null lookups were not produced.

Part 6, agent payments outside Expo Go:

22. The development build. DONE FOR THE REGULAR ACCOUNT: it paid by
    Path 2, the company settled it and the receipt was handed out
    (p33-22b, p33-22d), after the shop's state read was repaired
    (p33-22c, 28a4856; and the prototype shop's, p33-22e, 76b6180).
    The repaired shop's waiting path has not been reached against a
    real node. The smart-account half is CARRIED (the forwarding
    program).
23. A release build on the emulator. NOT STARTED. CARRIED.
24. The iOS Simulator. NOT STARTED (the forwarding program). CARRIED.
25. TalkBack. DONE: the finding pass (p33-25a), the repairs (p33-25b,
    bef115d; p33-25d, c9bab39), and both heard on the emulator
    (p33-25c, p33-25e). Open: a hardware keyboard still reaches the
    screen behind a sheet; a second hold of the approving button after
    a release was not reached; the wording and reach questions of
    p33-25b.
26. Spanish for the purchase card and the payment line. DONE (p33-26,
    a6a2303; seen in p33-26a). Unreviewed drafts. Found: the Spanish
    differing-payment warning does not fit the first screen.

By count: nine items done (3 to 6, 12, 13, 21, 25, 26), one dropped
(8), three partly done (1, 15, 22), ten not started (2, 7, 14, 16 to
20, 23, 24) and three that are the Chairperson's decisions (9 to 11).

Counts at the close: engine 1,566; app 14,336 across 75 suites; repo
suites 2,660 across 16; the last code commit is 76b6180. The commits
up to 651b923 were pushed in three pushes on 2026-12-26 after the
pre-push checks, and CI passed each time; the record of the sixteenth
push (c82be50) and the closing records had not been pushed when this
was written.

What the phase established. A limit on an agent's spending that the
chain itself keeps is possible today on this wallet's kind of account
with contracts that others have deployed, in simulation; nothing of it
has run on a real network, and the document says what is not
established. The app signs, for a dApp on a smart-account connection,
two kinds of typed data that would become a power over the account if
one of those modules were ever installed on it; the repair is approved
and not yet built. Outside that subject: a fee paid in USDC completed
on the emulator; a double payment through "Send again" with the
passkey signer was found by reading, reproduced on the old sources and
closed; a regular account paid from a development build; the request
sheets work with a screen reader; the purchase card speaks Spanish.

Questions the phase put to the Chairperson that are not answered
(AGENTS.md lists them): a notice on every smart-account confirm when
its operation takes a dropped one's place; the product choices of the
reading p33-15a; the wording questions raised with p33-15b, with the
direct revocation and with p33-25b; whether the engine's default block
for the settlement read should change (p33-22c); a practised attacker
for the model brain.

## The phase 33 running status, moved verbatim from AGENTS.md at the close

PHASE 33 IS OPEN since 2026-12-25 (the Chairperson: "phase 33
approved, okay to start the other two outstanding tasks mentioned in
phase-33.md under "Two other subjects the phase could have instead"").
Its plan, the CTO's reading of the approval and every entry are in
docs/phases/phase-33.md. In short: parts 1 and 2 (what phase 32 leaves
unseen; what can add an agent's payments up on the chain today, by
reading and simulation only, ending in docs/AGENT_MANDATE.md with a go
or no-go) have the go; part 3 (a prototype outside the app) starts
only if that document recommends a go and the Chairperson agrees; part
4 is the Chairperson's decisions; parts 5 (the backlog carried from
phases 28 to 31) and 6 (agent payments in a development build, a
release build, the iOS Simulator, with TalkBack and in Spanish) were
planned by the CTO after the approval. PUT TO THE CHAIRPERSON, NOT
ANSWERED: whether a forwarding program on the development Mac may
stand in for the bundler address in throwaway wallets (phase-33.md,
"One question"); items 14, 22 and 24 wait on it; the three decisions
of docs/AGENT_MANDATE.md, section 12. ANSWERED on 2026-12-26 ("Doge
approved to push phase 33 commits if all pre-push checks are green"):
this phase's verified commits may be pushed, each time after the
pre-push checks, as phase 32's may (phase-33.md, "The Chairperson's
answer on pushing"); the 35 commits from fe14882 to 3cf51e4 were
pushed on 2026-12-26, then the three up to 248895e and the three
up to 651b923, and CI passed each time. Phase 32 was not closed by the
approval and stays
open until the Chairperson says so. PHASE 34 IS A PLAN ONLY, NOT
APPROVED AND NOT OPEN (docs/phases/phase-34.md, written on 2026-12-26
after the Chairperson's "if we are nearing the end of phase 33 let's
prepare phase 34"; it ends with three questions).
Done so far (full entries in docs/phases/phase-33.md):

- p33-4 (no code): TWO DEPLOYED FAMILIES OF CONTRACTS ADD AN AGENT'S
  PAYMENTS UP ON A KERNEL v3.3 ACCOUNT, in read-only simulation on
  Sepolia (Rhinestone's Smart Sessions as a validator; MetaMask's
  DelegationManager as an executor); no new contract. Not established:
  an audit of the code as deployed, a real bundler, either protocol.
- p33-13 (fe14882): "Pay the network fee in USDC" no longer fails at a
  gas price near zero: the maximum shown and approved is at least one
  base unit of the token. Engine 1,566, app 13,910 across 74, repo
  2,276 across 15. NOT RUN against the real paymaster service or on a
  device.
- p33-5 (no code): the threat analysis of the three shapes. A
  SIGNATURE OVER A DELEGATION OR A SESSION, MADE FOR A dApp TODAY,
  WOULD BECOME A POWER OVER THE ACCOUNT IF THAT MODULE WERE EVER
  INSTALLED ON IT (simulated); the app signs both kinds today on a
  smart-account connection. Neither module is installed anywhere.
- p33-6 (docs/AGENT_MANDATE.md): THE CTO RECOMMENDS a prototype
  outside the app with MetaMask's DelegationManager on a throwaway
  account, no feature in the app now, and a refusal of the two kinds
  of typed data whatever is decided. PART 3 WAITS FOR THE
  CHAIRPERSON'S ANSWER (its section 12).
- p33-12 (no code): the signed limits of real operations decoded:
  IN THE RECORDED CASE THE SIGNED MAXIMUM (17,126,910 wei) IS BELOW
  THE FEE SHOWN (17,298,198 wei) and the margin was not signed; two
  cases could be tied to a screen figure, ten had none on record.
  Paymaster and session-key operations are outside that guard.
- p33-1a (no code): ON THE EMULATOR, the app as of fe14882 (Metro now
  from wt-app38): the USDC-fee Review of p33-13 SEEN ("up to 0.000001
  USDC"), BUT THE BUNDLER REFUSED THE SEND TWICE (it wants about 0.2
  to 0.3 gwei where the quote had 54 wei); the notice of p32-7g SEEN
  with a real payment (0x85f14c83…c4e6, block 12412835); the waiting
  line of p32-7i NOT SEEN (WalletConnect's own queue prevents it).
- p33-13b (124dd15): after a bundler's refusal that states a minimum
  fee, the next USDC-fee quote is priced over it (kept two minutes, in
  memory, for that chain, bundler and paymaster only; never above
  1,000 gwei; self-paid quotes untouched). App 13,947 across 74.
  Seen on the emulator in p33-1b.
- p33-1b (no code): ON THE EMULATOR, the app as of 124dd15: THE
  QUOTE AFTER A FEE REFUSAL WAS PRICED AT TWICE THE STATED MINIMUM
  (p33-13b seen), BUT NOTHING WAS SENT: three approvals, refused for
  the max fee, then the priority fee, then "preVerificationGas is not
  enough, required: 96090, got: 83268".
- p33-13c-probe (8d51bbb): a read-only probe
  (scripts/testnet/token-gas-pvg-probe.mjs) run once: BEHIND THE ONE
  BUNDLER ADDRESS THE PRICES AND THE ESTIMATE COME FROM ONE BUNDLER
  AND THE SUBMISSION IS JUDGED BY ANOTHER (Pimlico's; its own estimate,
  107,845, would have met its requirement). The routing rule is not
  documented; observed only.
- p33-13c (8f8418c): FOR THE USDC-FEE ROUTE ON A ZeroDev BUNDLER
  ADDRESS, THE QUOTE'S FEE FLOOR AND GAS ESTIMATES ARE ASKED OF THE
  SAME ADDRESS WITH provider=PIMLICO (derived in one place, kept as a
  transport only); stubs, submission and lookups stay put; every other
  address and operation as before. App 14,056 across 74. Seen on the
  emulator in p33-1c.
- p33-21a (162ce9d): THE EIP-7702 SET-CODE AND GUARDIAN approveWithSig
  TRANSACTIONS FOLLOW THE BROADCAST RULES OF p31-10 (unknown outcome,
  "not sent" only without evidence, no second hand-over), without a
  pending record or a spending count; one new string. App 14,008
  across 74. Stand-in nodes only; NOT SEEN ON A DEVICE.
- p33-3 (9c36c17): docs/DEMO.md step 57, docs/PERSONAL_AGENT_DEMO.md,
  docs/THREAT_MODEL.md (T-12, T-13, T-15, T-60) and feature row 100
  brought up to date with phase 32; no status or rating changed. The
  leadership page is still not updated; the findings register of the
  threat model stops at phase 27.
- p33-21b (8c51774): IN THE DEMONSTRATION, AN ERROR ANSWER TO THE
  SETTLEMENT BROADCAST IS AN UNKNOWN OUTCOME, whatever the node says
  when asked by hash ("not known" three times was "rejected"); the
  order stays open until the authorisation's window has closed. Repo
  suites 2,291 across 15. Stand-in nodes only.
- p33-15a (no code): a reading of the lane guard and of null
  receipts (.local/p33/p33-15a-reading.md). Every owner path is
  guarded; the session-key operations are not. FOUND, NOT RUN: "Send
  again" of a lane-0 operation with the passkey signer goes out on
  another lane and BOTH CAN BE INCLUDED (repair: p33-15b).
- p33-15c (85c8563): A NULL RECEIPT IS FOLLOWED BY THE TRANSACTION
  LOOKUP in the inheritance scan's install block and in the direct
  session revocation, where the permission's state read back decides,
  never the lookup alone. The handle's step was left (its resolver
  getter is unverified). App 14,133 across 74. Stand-ins only.
- p33-15b (567b77b): A "SEND AGAIN" IS SIGNED FOR THE EARLIER
  OPERATION'S OWN NONCE KEY AND NONCE ON EVERY ROUTE, OR REFUSED (the
  screen, the quote, before the prompt, at signing); no new string.
  The passkey double payment was reproduced on the old sources first.
  App 14,229 across 74. Stand-ins only; NOT SEEN ON A DEVICE.
- p33-25a (no code): ON THE EMULATOR WITH TALKBACK: Sign CAN be
  enabled by moving item to item, and Reject always works; BUT a
  request sheet opens without a word, focus stays on the screen behind
  it and is thrown back there while reading; the button's state and
  the warnings are not announced. Two signatures, no payment.
- p33-22a (no code): STOPPED: the development build and its throwaway
  wallet are gone from the emulator (see "Device state"); nothing was
  signed or spent. The Scout connection still will not disconnect,
  and the app says nothing about it. p33-22b follows.
- p33-22b (no code): IN THE DEVELOPMENT BUILD A REGULAR ACCOUNT PAID
  BY PATH 2 AND THE COMPANY SETTLED IT (0xcc686871…c435, block
  12414572, 0.25 test USDC), BUT THE SHOP REFUSED THE PAID ORDER: it
  reads the token's state at the latest block and the node answered
  one block behind (repair: p33-22c). One signature. Slips: phase-33.md.
- p33-25b (bef115d): FOR A SCREEN READER a request sheet says "New
  request", takes the focus, hides the screen behind it, speaks the
  held-back button's reason and its release, says "Warning:" before
  warnings and reads a row as one stop, the value whole. The scroll
  rule is unchanged. App 14,295 across 75. Seen with TalkBack in
  p33-25c.
- p33-22c (28a4856): THE DEMONSTRATION'S SHOP READS THE TOKEN'S STATE
  AS OF THE BLOCK THAT INCLUDED THE SETTLEMENT; a read it cannot make
  within about 30 seconds leaves the order open, neither paid nor
  refused, and the run says "included, not confirmed". Repo suites
  2,632 across 16. Run against a real node once (p33-22d).
- p33-22d (no code): IN THE DEVELOPMENT BUILD THE SAME PATH 2 RUN
  AGAINST THE REPAIRED SHOP WAS PAID AT ONCE, the receipt handed out
  (0xf9348203…53af, block 12415156, 0.25 test USDC). The node was not
  behind, so the waiting path was not reached; the console names no
  block for the state read. One signature.
- p33-22e (76b6180): the x402-reference prototype's own shop reads the
  token's state as of the receipt's block too; a read it cannot make
  is "not established yet", never a refusal. Repo suites 2,660 across
  16. Offline only; the prototype's real mode not run.
- p33-25c (no code): ON THE EMULATOR WITH TALKBACK, the app as of
  bef115d: the sheet announces itself and keeps the focus, warnings
  say "Warning:", a row is one stop, the release of the button is
  said; BUT a released button was still spoken with the reason
  (repair: p33-25d). Two signatures, no payment.
- p33-15d (bc40ce1): THE SESSION-KEY PATHS HAVE THE LANE GUARD: a
  second operation of one permission is refused while the first
  waits, before the key is read; the cards say "refused", in existing
  words. The ten-minute rule holds there too. App 14,336 across 75
  (with p33-25d). Stand-ins only; NOT SEEN ON A DEVICE.
- p33-25d (c9bab39): a released approving button is spoken with its
  title alone (React Native on Android keeps the old description when
  a label is taken away; read in its source). SEEN WITH TALKBACK in
  p33-25e ("Sign. Button"; no signature); a second hold not reached.
- p33-21c (3c99d48): A KEYLESS PROBE HANDED TWO PUBLIC NODES A
  TRANSACTION THEY HAD ALREADY INCLUDED: both answered "nonce too low"
  and THE APP'S RULE TOOK IT AS SENT, rightly. One case only; "already
  known", time-outs and null lookups not produced. Repo suites 2,601
  across 16.
- p33-26 (a6a2303): THE PURCHASE CARD AND THE PAYMENT LINE SPEAK
  SPANISH WHEN THE APP DOES (38 entries inside the module's block;
  English word for word as before; the item still last). Unreviewed
  drafts; times and untracked amounts stay English. App 14,107 across
  74. Seen on the emulator in p33-26a.
- p33-26a (no code): ON THE EMULATOR, IN SPANISH: the purchase card,
  the matching line, the far-expiry, expired and differing-payment
  warnings, each word for word as es.ts has it, the item last. Two
  approvals signed, NO PAYMENT APPROVED, nothing spent. Found: the
  Spanish differing-payment warning does not fit the first screen.
- p33-1c (no code): ON THE EMULATOR, the app as of 8f8418c: THE
  USDC-FEE SEND WENT THROUGH AT THE FIRST APPROVAL (0x8426f80e…1eaa,
  block 12413607): "up to 0.396647 USDC" shown and approved, 0.09744
  charged, no ETH fee. The base fee was near 0.1 gwei, not near zero
  as in p33-1b. One send; the priority fee paid was twice the floor.

# Phase 34: what a mandate feature would need before it is decided, the documents for leadership and the auditors brought up to date, and what phase 33 hands over

This file is the record of phase 34. The CTO wrote the plan below on
2026-12-26 as a proposal, after the Chairperson's message of that day,
word for word: "if we are nearing the end of phase 33 let's prepare
phase 34". That message named no subject, so the CTO proposed one and
named two others the phase could have instead. The Chairperson
answered the plan's questions later the same day and asked for the
phase to begin "as soon as it is ready to begin"; it opened on
2026-12-26. The answer, the CTO's reading of it and what the opening
changed in the plan are under "The opening" below. The sections before
it stand as they were proposed.

## Is phase 33 near its end? (as written with the proposal, before the opening)

Not by its list. Of the 26 items of its plan (docs/phases/phase-33.md),
on 2026-12-26:

| State | Items |
|---|---|
| Done | 3 (four documents; the leadership page is not updated), 4, 5 and 6 (the question, the threat analysis and docs/AGENT_MANDATE.md), 12 (the fee margin decoded), 13 (the fee in USDC; the send seen once), 21 (the broadcast rule, three parts), 26 (the purchase card in Spanish, seen) |
| Under way | 1 (the notice of p32-7g seen; the waiting line of p32-7i, the forms of p32-1e, the refusals of p32-6c and the revocations of p31-3a and p31-3b not); 15 (the reading is done and two repairs are built and being verified; four proposed slices are not started); 25 (TalkBack: the finding pass is done, the repairs are not started) |
| Not started, and needing nothing from outside | 16 (the keyboard in a development build), 17 (Home's frame; taps during "Approved"), 18 (the Spanish leftovers), 19 (the lines of phase 28 never seen), 20 (seed import on Android), 22 (the regular-account half), 23 (a release build on the emulator) |
| Waiting on the Chairperson | 2 (the Chairperson types the bundler address); 7 and 8 (the prototype: decisions 1 and 3 of docs/AGENT_MANDATE.md, section 12); 14, the smart-account half of 22, and 24 (the forwarding program, phase-33.md, "One question") |
| Decisions that stay with the Chairperson | 9, 10, 11 |

Eight items are done, three are under way, seven have not started,
and six wait on an answer. Phase 33 can end in two ways: the
Chairperson answers the waiting questions and the rest is worked
through, or the Chairperson closes it and what is open is carried, as
phases 29 to 31 carried theirs. Part 1 below is written so that either
way works. Phase 32 is also still open; its closing report is not
written.

## Where the phase would come from

Phase 33 answered the question phase 30 had left: two deployed
families of contracts can keep an agent's payments inside a total on a
Kernel v3.3 account, with no contract of this project's own, and the
CTO recommended a prototype outside the app with one of them
(docs/AGENT_MANDATE.md). The same document recommends AGAINST a
feature in the app for now and says what would have to be established
first (its section 9): whether the code as deployed was audited; a
published source that matches the deployed contract which holds the
total; any run on a real network; and what stands on the main
networks. A prototype (phase 33, part 3) would close the third. The
other three are still open after it, and each can be closed, or shown
not to be closable, by reading, by a build in a sandbox and by
read-only calls. Until they are, the Chairperson cannot be asked for a
decision on the feature with the evidence in hand. That is the main
subject proposed here.

Two other things have built up. First, the documents written for
leadership and for the auditors have fallen behind the code:
the last dated refresh of docs/MAINNET_READINESS.md is the one for
phase 27 (2026-11-16; single passages were touched in phase 31), the
findings register of docs/THREAT_MODEL.md stops at F-97 (phase 27),
docs/AUDIT_SCOPE.md was last changed on 2026-12-19 at the close of
phase 30, and the feature status table says "last updated 2026-12-19"
(one row was brought up to date in phase 33). The readiness memo
itself says that what stands between the prototype and a main network
"is not more code but the audit"; an audit pack that does not know of
the last phases does not serve that. Second, about twenty questions put to the
Chairperson are unanswered (AGENTS.md, "Open decisions and holds"),
and several pieces of work wait on them.

## The plan (proposed by the CTO on 2026-12-26)

Limits for every step, as in phases 31 to 33: test networks only; no
hosted component; third-party code only at a pinned commit, in an
isolated folder, after its source has been read, never as a dependency
of the app or the engine; nothing is posted anywhere without the
Chairperson and nobody outside is contacted; a run with an AI model
states its model, limits and likely cost first.

Part 1, what phase 33 hands over (needs no decision beyond the ones
named):

1. Every item of phase 33 that is open when phase 34 opens, taken to
   "seen" or "repaired and seen", or written down as waiting on a named
   answer. As the table above stands today that is items 1, 15 to 20,
   the regular-account half of 22, 23 and the repairs of 25; and, once
   their answers exist, items 2, 14, the rest of 22, and 24.
2. The repairs the TalkBack pass p33-25a asks for, if phase 33 has not
   made them: a request sheet that announces itself, takes the focus
   and keeps it (today it opens without a word, focus stays on the
   screen behind it and is thrown back there while the sheet is read),
   an approving button that says why it is held back and when it is
   free, and warnings announced as warnings. Each is seen with TalkBack
   on the emulator afterwards.
3. One sheet of the open questions for the Chairperson, each with the
   CTO's recommendation, what it blocks and what happens if it stays
   unanswered, so that they can be answered in one sitting. Kept
   outside the public repository where a question touches something
   private.

Part 2, the evidence a mandate feature would need (ONLY IF the
Chairperson has said yes to the prototype of phase 33, part 3, and the
prototype has run and held; reading, a sandboxed build, read-only
calls and throwaway accounts on Ethereum Sepolia; no code under app/
or packages/):

4. The deployed contracts matched to source. MetaMask's delegation
   framework at the commit the design document names (`b4b8c41`) is
   built in the sandbox, and the code of the DelegationManager and of
   the four enforcers the mandate uses is compared with what Ethereum
   Sepolia holds at the addresses the document names. The outcome is
   one of: the same, differing only in parts that are named and
   explained, or not matched. How the framework is built is not known
   to the CTO yet and is read first; see the first question below.
5. What the published audits cover, by reading: for the manager and
   each of the four enforcers, the difference between the commits the
   audit reports name and the deployed version. The outcome is a list
   of what changed after the audits. It is not an audit and is not
   offered as one.
6. The main networks, read-only: whether the same code stands at the
   same addresses on the main networks the wallet reads, and who can
   pause the DelegationManager there. No transaction, no key.
7. What the prototype leaves untried, on Ethereum Sepolia with
   throwaway accounts: ending a mandate from a wallet restored from its
   phrase, which no longer holds the delegation; an ending and a
   payment sent to race each other for real; what was spent read back
   from the enforcers' storage; the fee the agent really pays. The
   list is settled when the prototype's own record exists.
8. A design for the feature, as a document only: the screens that
   grant, show and end a mandate, written out line by line with what
   each line is read from; where the delegation is kept and how it
   survives a restore; how the six rules of the design document's
   section 7 are enforced in code; the readiness row (test networks
   only, enforced, as for every smart-account feature); what it adds to
   the audit scope. It ends with a go or no-go for building the feature
   on test networks in a later phase.

Part 3, the documents brought up to date (documents only; no status
or rating is changed without recorded evidence):

9. docs/THREAT_MODEL.md: the findings register continued from F-97
   with the security findings of phases 28 to 33 and their status,
   among them the typed data a dApp can have a smart account sign
   (p33-5), "Send again" paying twice through the passkey signer
   (p33-15a, repaired by p33-15b), the null receipt (p33-21c, p33-15c)
   and the rule for an error answer to a broadcast (p31-10 onward).
10. docs/MAINNET_READINESS.md refreshed for phases 28 to 33, and
    docs/AUDIT_SCOPE.md for what those phases added to what an auditor
    would have to read (the agent-purchase module, the engine's
    verification of x402 payments, the lane guard, the broadcast
    rules), with its address tables checked again by
    scripts/audit/verify-pins.mjs.
11. The feature status table (docs/FEATURE_UNIVERSE.md, section 15)
    and the leadership page. The tool that updates the page did not
    connect on 2026-12-25 and 2026-12-26; if it still does not, the
    text is prepared and the Chairperson is told.

Part 4, decisions that stay with the Chairperson:

12. After item 8: whether a mandate feature is built on test networks
    in a later phase.
13. The decisions carried in AGENTS.md that this phase touches if they
    are answered: the audit firm, its budget and scope (part 3 prepares
    what the firm would receive); whether the app refuses the two kinds
    of typed data (docs/AGENT_MANDATE.md, section 12, decision 2),
    which the CTO recommends before any mandate account exists.

## What the plan would cost, as far as it can be said now

No money except the Chairperson's credits for the work itself and test
coins on Ethereum Sepolia for throwaway accounts (recorded, as
before). No part needs a run with an AI model. Item 4 installs and
builds third-party code, which needs the Chairperson's word first.

## What the plan does not do

It adds no mandate feature to the app and installs no module on any
account of the emulator's real wallet. It writes no contract. It does
not touch a main network except to read. It does not replace an audit:
items 4 and 5 say what an audit would have to cover and no more. It
does not post, publish or contact anyone.

## Two other subjects the phase could have instead

The CTO recommends the plan above. Part 2 falls away if the prototype
is not approved or does not hold; parts 1 and 3 stand by themselves,
and either of these could take part 2's place, each with its own plan:

- The first-tier features that are built and have never been proven
  live (docs/FEATURE_UNIVERSE.md, section 15): gas sponsorship (15),
  in-wallet swaps (34), spam and scam filtering (39), risk warnings
  (50), guided onboarding (88) and fiat-first display (89). Each is
  taken to a live run on a test network or on the emulator, or to a
  named input it waits on (swaps wait on an API key, for example).
- A release candidate of what exists: a release build on the emulator
  taken through docs/DEMO.md from start to end with a throwaway
  wallet, every difference from Expo Go repaired or recorded. It stops
  where a release signing key and a real phone are needed, which are
  the Chairperson's and on hold.

## Questions the plan raises (put to the Chairperson with the plan)

1. Item 4: may the delegation framework be installed and built at its
   pinned commit under the sandbox conditions the Chairperson accepted
   for x402's reference packages on 2026-12-20 (an isolated folder,
   the lock file frozen, install scripts off, no key in reach)? The
   CTO reads the source and the build's requirements first and reports
   if they do not fit those conditions.
2. Whether part 2 is wanted at all before the prototype has been
   decided, or whether phase 34 should open with parts 1 and 3 only.
3. Whether phase 33 is closed when phase 34 opens, with its open items
   carried into part 1, or stays open beside it as phase 32 has beside
   phase 33.

## The opening (2026-12-26)

The CTO's report of 2026-12-26 ended with five open points for the
Chairperson. The fourth was "Phase 34's three questions, and whether
and when it opens." The Chairperson's answer to it, word for word:
"defer to you on this, think it makes sense no issues so far", and,
after the five answers: "please begin phase 34 as soon as it is ready
to begin". The whole answer and the CTO's reading of each part are in
docs/phases/phase-33.md, "The Chairperson's answers of 2026-12-26".

The CTO reads the answer to the fourth point as leaving the three
questions above to the CTO, with the plan itself accepted. The CTO's
decisions:

1. Question 1, the build of the delegation framework: YES, under the
   conditions named in the question (an isolated folder in the session
   scratchpad, the pinned commit `b4b8c41`, the lock file frozen,
   install scripts off, no key in reach), kept by a macOS sandbox as
   the build of x402's reference packages was (p32-5b). The source and
   the build's requirements are read first. If the build needs
   anything outside those conditions (a compiler fetched at build
   time, a script that must run, a tool not on the Mac), the work
   stops there and the Chairperson is told what it needs.
2. Question 2, whether part 2 is wanted before the prototype is
   decided: the prototype was decided the same day (yes), so the
   question changes. The plan made all of part 2 wait until the
   prototype "has run and held". The CTO keeps that condition for
   items 7 and 8, which build on the prototype's own record, and
   lifts it for items 4, 5 and 6, which are reading, one sandboxed
   build and read-only calls and depend on nothing the prototype
   shows. They start at the opening, beside the prototype, because
   what they find (whether the deployed code matches a published
   source, what the audits cover) says how much a prototype's good
   result is worth.
3. Question 3, phase 33: CLOSED at this opening, with its open items
   carried here by name (its closing status is in
   docs/phases/phase-33.md). One phase is open at a time again.

What the opening changes in the plan above:

- Item 2 (the TalkBack repairs) was done in phase 33 before the
  opening (p33-25b, p33-25d; heard in p33-25c and p33-25e). What is
  left of it is the list of open points in the closing status of
  phase 33, item 25.
- Item 13: the decision on the typed data is answered (yes).
- Three pieces of work that the Chairperson approved on 2026-12-26
  are added as items of their own, so that their slices can be named:

  14. The app refuses the two kinds of typed data on every dApp
      connection, and says why (docs/AGENT_MANDATE.md, section 8, and
      decision 2 of its section 12). It comes first: the design
      document asks for it before any mandate account exists.
  15. The forwarding program for a throwaway wallet's bundler
      (docs/phases/phase-33.md, "One question"), within the bound of
      the Chairperson's answer ("yes okay for MVP"). With it: the
      smart account in the development build (phase 32, item 4, and
      phase 33, items 2 and 22), parallel sends seen for real with
      operations held back (phase 33, item 14), and the iOS Simulator
      (phase 33, item 24).
  16. The prototype of the mandate (phase 33, part 3, item 7): outside
      the app, under scripts/prototypes/, MetaMask's DelegationManager
      installed as an executor on a throwaway mandate account on
      Ethereum Sepolia, one mandate signed for a key the agent made
      itself, payments inside it without a prompt, and each way of
      exceeding it refused by the chain. Item 8 of phase 33 (the same
      against x402's own reference code) is dropped.

- Item 1 is then the rest of what phase 33 carried: its items 1, 15
  (S5 to S7 and seeing the repairs on a device), 16 to 20 and 23.

The limits stated at the top of the plan apply to all sixteen items.
A slice or pass is named after its item (p34-14, p34-16a and so on).

Pushing: the Chairperson's answers on pushing named phase 32
(2026-12-21) and phase 33 (2026-12-26). Neither names phase 34, so
this phase's commits stay local until the Chairperson says they may be
pushed; the CTO asked on 2026-12-26.

At the opening: the last code commit is 76b6180 (slice p33-22e);
engine 1,566; app 14,336 across 75 suites; repo suites 2,660 across
16. The emulator is running as pass p33-22d left it (AGENTS.md,
"Device state").

## Entries

### p34-4 (2026-12-26): the deployed contracts matched to source without a build, what the audits cover, and the main network (items 4, 5 and 6; reading and read-only calls; no code)

One Opus agent read MetaMask's delegation framework in a read-only
clone and made keyless read-only calls on public nodes of Ethereum
Sepolia and Ethereum mainnet. Nothing was installed or built, no
script of the framework was run, no transaction was sent and no file
of the repository changed. Its report, with repository, commit, file
and line or node, method and block for every statement, and its
scripts and outputs are in the git-ignored .local/p34/p34-4/.

What the CTO checked directly afterwards: with a script of the CTO's
own on two nodes per network (Sepolia block 12418098, mainnet block
26716312), the code hashes of the five contracts, the owner, the
pending owner and the pause state of the DelegationManager, all as
the report says; and, in a read-only clone, that commit 2125bb6
exists, that the tag v1.3.0 points at bfbdf97, that the deployment
records of both networks name 2125bb6, and that the DelegationManager,
the four enforcers, their base contract and foundry.toml are the same
git blobs at 2125bb6 and at b4b8c41. The rest of this entry is the
agent's finding, read by the CTO in its report and not done again.

**The deployed code was built from commit 2125bb6 (2025-03-27), not
from b4b8c41 and not from the tag v1.3.0.** "1.3.0" is the version
string in the source and the heading of the framework's deployment
list. docs/AGENT_MANDATE.md says the framework was "read at commit
b4b8c41"; that stays true and is harmless, because every file the five
contracts compile from is identical at the two commits. The document
is corrected when slice p34-14, which also edits it, has landed.

**Item 4, matched without a build.** The repository holds no build
output, but its deployment records hold the full creation code of
each contract. For the DelegationManager and the four enforcers the
mandate uses:

- the creation code, with the recorded salt and the deterministic
  deployer, gives exactly the address the deployment list names;
- the code on Sepolia and on mainnet is, for the four enforcers, a
  byte-for-byte part of that creation code, and the two networks hold
  the same bytes; the DelegationManager differs from its creation code
  and between the networks only in its immutable values (its own
  address, the chain id, the cached EIP-712 domain separator, the
  hashed name and version), each of which the agent recomputed;
- Sourcify holds an exact match for the same creation code on other
  chains (not on Sepolia or mainnet for the enforcers); the metadata
  hash at the end of the deployed code equals the hash of the metadata
  Sourcify serves; and every source file that metadata names (27 for
  the manager, 8 to 10 for each enforcer) has the same hash as the
  file in the framework's repository at 2125bb6, or in its submodules
  at their pinned commits. None differs.

Outcome in the plan's terms: "the same", the manager differing only
in parts that are named and explained. What this rests on: that this
source with these settings compiles to this bytecode is Sourcify's
recompilation, which nobody here repeated.

**Item 4, a build of our own does NOT fit the conditions as they
stand.** The framework is built with Foundry and the Solidity compiler
0.8.23 (optimizer on, 200 runs, EVM version london). That compiler is
not on the Mac, and Foundry would download it during the build.
Everything else fits: there is no package manager, lock file or
install script; the five contracts need three submodules pinned by
commit. A build would need, beyond the conditions: the compiler
fetched once beforehand from the Solidity project's own list and
checked against its published hashes (the WebAssembly build runs
under Node inside the sandbox profile of phase 32 unchanged); the
files of the three submodules fetched at their pinned commits; and a
small driver of this project's own, so that neither Foundry nor any
script of the framework runs. By the opening's decision 1 the work
stops here: the CTO put the question to the Chairperson on 2026-12-26
and fetches nothing before the answer.

**Item 5, what the audits cover (this is not an audit).** Two reports
by Cyfrin cover these contracts: one of March 2025 at commit d522a38
(the manager, the amount, calldata and timestamp enforcers) and one
of April 2025 at cdd39c6 (the period enforcer). The deployed source is
not byte-identical to either audited commit. Between them and the
deployed commit: in the manager, six lines removed, by which a
delegation with an empty signature is no longer refused by the manager
itself and reaches the account's own signature check (done so that a
Safe's pre-approved hashes work; the report records it as resolved);
in the enforcers, a requirement of the default execution mode and
smaller changes, most of them fix commits the same reports record as
reviewed. The agent lists six places an auditor would look at again
(REPORT.md, section 2); the first matters to the prototype at once:
with the manager's check gone, a mandate is only as strong as the
account's own refusal of a forged signature, which has NOT been
checked. The CTO added forged signatures to the prototype's dry run
(slice p34-16a) the same hour.

**Item 6, the main network.** The wallet reads one main network,
Ethereum mainnet. The five contracts stand there at the same
addresses with the same code (the manager's immutables apart). The
DelegationManager is not paused. Its owner, the address that can
pause every payment, is on both networks the same plain key, the
deployer; on mainnet a transfer of ownership to a 2-of-3 Safe has
been started and NOT accepted, so the single key can still pause
there. The owner has no function that moves funds or changes a
delegation (read at source).

**Where docs/AGENT_MANDATE.md, section 9, needs correcting.** Point 1
holds, with the correction about the commit. Point 2: the facts hold
(no Sourcify match on Sepolia or mainnet for the enforcers; Etherscan
was not read again), but its conclusion, that the contract holding
the total "rests on bytecode nobody here has matched to source", no
longer does. Point 4 is answered for Ethereum mainnet.

Not established: a compilation of our own; how Kernel v3.3 answers a
forged signature; when the transfer of ownership on mainnet was started
and whether the manager was ever paused (keyless nodes refused the log
queries); Etherscan's pages today; a custom network a user adds.
Nothing here is an audit.

### p34-14 (2026-12-26): the app refuses a MetaMask delegation and a Smart Sessions enable digest on every dApp connection (item 14; commit b300931)

**What was open.** docs/AGENT_MANDATE.md, section 8: on a smart-account
connection the wallet signed, for any dApp, two kinds of typed data that
MetaMask's DelegationManager and Rhinestone's Smart Sessions treat as a
grant of power over the account. Neither module is installed on any
account, so such a signature does nothing today; it would become a power
on the day one of them were installed. The Chairperson approved the
repair on 2026-12-26.

**What was built** (one Opus agent in a worktree; the CTO read the whole
diff). `parseWcRequest` in app/src/wallet/walletconnect.ts now computes
the EIP-712 type hash of every type a typed-data request declares and
refuses the request, with WalletConnect's user-rejected code, when one
equals the type hash of the delegation framework's `Delegation` or of
Smart Sessions' multi-chain session. The comparison is by type hash and
not by name, so the governance type that is also called "Delegation"
(delegatee, nonce, expiry) is still signed; every type a request
declares is checked, not only its primary type. The refusal holds on
every connection, regular or smart account, and comes before the Kernel
check of slice p31-2b. The two
refusal sentences are English only, like the other refusals of that
function. docs/AGENT_MANDATE.md (section 8), docs/ARCHITECTURE.md (the
note under D6) and docs/PERSONAL_AGENT_THREATS.md (item 3) say that it is
built.

**Where the two type hashes come from.** The delegation type hash is the
constant in the framework's source, which is the same file at the commit
the deployed contracts were built from (2125bb6) and at b4b8c41; the
Smart Sessions type hash is the constant in erc7579/smartsessions at
f5aaf86 (v1.0.0). The agent also had the deployed contracts confirm the
digests on Ethereum Sepolia, without a key (blocks 12418021 and
12418024).

**Checks.** check-wc.mjs 453 to 472 and check-browser.mjs 315 to 324,
with a new fixture helper (app/scripts/fixtures-account-grants.mjs).
The agent's whole runner: all green (engine 1,566; app 14,364 across 75
suites; repo 2,660 across 16). Mutations: the agent's 13 and the CTO's
own 8, one at a time, every one caught. The CTO's run of the whole
runner in a fresh worktree had ONE failure, a five-second time-out in
the engine's smart-account test while several runners were going at
once; that package alone, run again in the same worktree, passed 1,085
of 1,085. The whole runner passed without it in the run recorded with
slices p34-16a and p34-15 below, which contains this commit.

**Not established.** Neither refusal has been seen on a device. The two
sentences have no Spanish form. A type that these contracts would accept
and whose type hash differs from both constants is not refused: the rule
names two types, it does not recognise a grant of power in general.

### p34-16a (2026-12-26): the prototype of the agent mandate, up to and not including its first real transaction (item 16; commit a1389f7)

**What it is.** A new folder, scripts/prototypes/agent-mandate/, outside
the app and outside every package: a library of the encodings
(mandate-lib.mjs), the story as thirty named steps with the outcome each
must have (story.mjs), a keyless dry run of the whole story by
simulation on two public nodes of Ethereum Sepolia (dry-run.mjs, with
its recorded output), the live program that would send the steps one at
a time (live-run.mjs), a maker of throwaway key files (agent-key.mjs),
a README, and an offline suite registered in the repo group
(check-agent-mandate.mjs). One Opus agent built it in a worktree; the
CTO read live-run.mjs, agent-key.mjs and the key and transport half of
the library in full and changed four things (below). NOTHING HAS BEEN
SENT: no key exists yet, and no step has run with `--live`.

**The story.** A throwaway owner key deploys a mandate account (Kernel
v3.3, as the wallet builds it) by a plain transaction, moves 0.80 test
USDC and 0.0001 test ETH to it, and signs one mandate for the agent's
address: 0.50 test USDC per 15 minutes, 0.80 in all, only to the mock
company's address, ending 45 minutes after signing. The agent, with a
key of its own that never meets the owner's, then pays inside the
mandate by its own transactions to MetaMask's DelegationManager, and
each way of exceeding or forging the mandate is sent for real and must
be refused by the chain for the reason the story names: before the
executor is installed, over the period's amount, over the total, to
another payee, an approve, a batch, a transfer carrying ETH, another
redeemer, four forged signatures, after the owner uninstalls the
executor, and after the end time. The owner takes back what is left.

**How the live program keeps a run safe.** It sends nothing unless
`--live --step NAME` is given, one step at a time and in the story's
order. Keys come only from files named on the command line, which must
be regular files readable by their owner alone, are read once and are
never printed. Every step is simulated on both nodes first and is not
sent when either simulation differs from what the step expects. A
refusal step is sent with a gas limit of its own, because a node will
not estimate a call that reverts. The signed transaction is written to
the run folder before it is handed to a node, so a lost answer is
followed by the same bytes and never by a second signature. Every
receipt is read on two nodes and compared field by field, and the step
is then replayed on the state before its block to name why it ended as
it did; an outcome other than the expected one halts the run, after
which only `--step withdraw --abandon --live` is accepted. Ethereum
Sepolia only; the transport passes a fixed list of reading methods and
`eth_sendRawTransaction` only when a step is being sent.

**What the CTO changed.** (1) A key file may lie outside the repository
or directly in the repository's git-ignored secrets folder, and nowhere
else inside the repository (the agent's version refused every place
inside it, which left only places outside the repository, such as the
session scratchpad that a restart of the Mac clears, for a key that
holds test coins for an hour). (2) Checks
for three behaviours the suite did not hold: node A and node B must be
two different nodes; a step whose receipt has the expected status and
whose replay names another reason is NOT as expected and halts the run;
the signed mandate is recorded only after the account's own
`isValidSignature` accepts it on both nodes. (3) The check that a key
is not written inside the real repository is now given a file system
that cannot create a file. Under the CTO's first mutation, which
disabled the refusal, the earlier form of that check wrote a random,
unfunded key file into the worktree; it was deleted, it was never
printed, and with this change a broken refusal fails the check and
leaves nothing behind. (4) The name of the secrets folder is a
parameter of the place rule, with the real name as its default, for
the reason given under "Checks".

**Checks.** The suite: 236 as built, 253 now, 0 failed. The published
suite has fewer checks than the counts recorded in this phase's
entries, because of the omitted trial. The dry run,
keyless, by the agent at Sepolia block 12418132 and again by the CTO at
block 12418192: every outcome as the step expects, both nodes agreeing
on every call. Mutations, one at a time, each restored: the agent's 20,
all caught; the CTO's own 15, of which 9 were caught at first and 3
missed (the three behaviours above), all caught after the new checks
(three were added with the change of the key rule). The whole runner
in a fresh worktree at b300931, with this slice and slice p34-15
together: ALL GREEN (engine 1,566; app 14,364 across 75 suites; repo
suites 3,162 across 18). A first run of it failed in this suite alone:
the runner's offline guard hides every path that holds the name of the
secrets folder, also in a stand-in repository in a temporary folder,
and the CTO's new checks had made one there; the CTO had run the suite
directly, without the guard. The checks now use a stand-in name for
files and test the real name with a function that touches no file, and
the suite is run under the guard as well as directly.

**What the dry run showed about forged signatures.** Kernel v3.3 refused
another signer and altered terms with `InvalidERC1271Signature()`, and
86 zero bytes with `InvalidSignature()`. One trial with a forged
signature belongs to a finding on third-party code which is recorded in
the project's private findings file and is left out of the published
prototype and of this record by the Chairperson's decision of
2026-12-26.

**Not established.** Everything on a real network: no transaction of
the story has been sent. Whether a public node accepts a transaction
that is certain to revert, and what the refusals cost for real (the
estimate for the steps published here is about 0.0006 test ETH at the
fee read on 2026-12-26). The second slice the README describes, Scout buying
from the demonstration's shop under the mandate, is not built.

**What the live pass needs** (the next entry of item 16): two key files
made with agent-key.mjs; 0.005 test ETH and 0.80 test USDC at the
owner's address and 0.010 test ETH at the agent's, from the project's
test accounts; about an hour, because the story waits for the second
period and for the end time.

### p34-15 (2026-12-26): the local bundler forwarder for throwaway wallets, on stand-ins only (item 15; commit 3c4abbd)

**What it is.** scripts/testnet/bundler-forwarder.mjs, with an offline
suite (check-bundler-forwarder.mjs, registered in the repo group) and a
section in docs/DEVICE_BUILDS.md. It listens on the development Mac's
loopback address only and passes the ten JSON-RPC methods the app and
the engine send to a bundler address on to ONE real bundler address,
read from one environment variable and never printed. A throwaway
wallet is given the forwarder's local address, whose path is a random
token made at each start. Told to hold operations back (`--hold`), the
same program is the slow bundler with which parallel sends can be seen
for real. One Opus agent built it in a worktree; the CTO read the whole
script. IT HAS NOT BEEN STARTED AGAINST THE REAL BUNDLER: that start is
the CTO's, in the way rule 3 of the secrets rules allows, and only for
a throwaway wallet on a test network (the Chairperson's "yes okay for
MVP" of 2026-12-26).

**Its bounds.** Without `--live` no operation is ever forwarded. The
chain must be one of the app's test networks and must equal the
upstream's `eth_chainId` before anything listens, again before each
operation is forwarded and at each release. At most 5 operations (20 at
the most), 10,000 requests and 60 minutes a run, then it stops by
itself. A request without the token, with another Host header or more
than one, with an Origin header, with a content type other than
application/json, over another method than POST, larger than 256 KiB, a
batch, or a method off the list is refused before the upstream is
asked; no CORS header is sent. Paymaster questions are forwarded only
with the context the USDC-fee route sends, so the forwarder cannot be
used to sponsor an operation. Every printed line, log line and answer
body goes through a redactor that removes the address and its parts;
transport errors are replaced by the program's own sentences. A
submission whose answer is lost is answered with HTTP 502 or 504, which
the app reads as "outcome unknown", never as "not sent".

**While an operation is held** the send is answered at once with the
operation's hash (the engine's own `getUserOpHash`), the receipt lookup
answers null and the lookup by hash answers the operation without a
block, so the app's pending card says the bundler still holds it and
the lane guard counts it as waiting. A dropped operation answers null
to both lookups and is never forwarded. Operations still held at the
end of a run are reported as never forwarded.

**What the CTO changed.** (1) A LEAK, found by reading: an unknown
argument was echoed in the refusal, cut to 40 characters, so an address
given as an argument by mistake would have been printed up to and into
the project id, before any redactor exists. An argument is now echoed
only when it has the shape of an option name. (2) The address is
removed from the environment by a function the suite can check. (3)
Checks for four behaviours the suite did not hold: a redirect by the
upstream is not followed; two Host headers are refused whatever the
first says; an operation refused by the chain check does not use up the
run's limit; the address is no longer in the environment once read.

**Checks.** The suite: 242 as built, 249 now, 0 failed. Mutations, one
at a time, each restored: the agent's 32, of which 31 were caught and
one was a redundant inner layer of redaction whose outer layer is
caught; the CTO's own 18, of which 14 were caught at first and 4 missed
(the four behaviours above), all caught after the new checks. No
listener was left behind by any run. The whole runner: the run
recorded with slice p34-16a above, ALL GREEN, this suite 249.

**Not established** (stand-ins only): anything about the real bundler
through the forwarder, among it how it treats an operation released
minutes late and several held operations of one account on different
lanes; whether `adb reverse` reaches a listener bound to 127.0.0.1
only; whether a release build, Expo Go or the iOS Simulator allows
plain http to a loopback address or adds a header the forwarder
refuses; the USDC-fee route behind the forwarder, which does not get
the quote-side routing of slice p33-13c and will probably be refused
at submission as in pass p33-1b; whether the hosted service counts a
paymaster question that is forwarded without `--live`. The forwarder
answers a second hand-in of an operation it holds or has forwarded with
its refusal "already handed in"; whether the app ever hands an
operation in twice after a lost answer, and how its screens would read
that refusal, has not been looked at.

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
(mandate-lib.mjs), the story as thirty-one named steps (thirty
transactions and one signing; this entry said "thirty steps" until
p34-16b counted them) with the outcome each must have (story.mjs), a
keyless dry run of the whole story by simulation on two public nodes of Ethereum Sepolia (dry-run.mjs, with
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

### p34-16b (2026-12-26): the mandate prototype's live pass on Ethereum Sepolia: one halted run, one complete run (item 16; no code; the repair it led to is p34-16c)

**What it is.** The CTO ran the prototype of slice p34-16a for real, one
named step at a time, on Ethereum Sepolia, with two throwaway keys and
test coins only. The first run was halted by the program at its first
refusal and abandoned; its cause was the program's rule for gas limits,
which slice p34-16c (next entry) repaired; the second run then went
through all thirty-one steps (thirty transactions and one signing).
THIS IS THE FIRST TIME A MANDATE OF THIS DESIGN HAS RUN ON A REAL
NETWORK: until now everything in docs/AGENT_MANDATE.md rested on
reading and simulation.

**The parties.** The throwaway owner
0x815a818355b8E6395Fe141eFbb363b2241a27D8a and the throwaway agent
0x0bE9150C1e3BfDB2094907c1fAE2C48f8D85d6b3, each a key made by
agent-key.mjs into a file of its own directly in the git-ignored
secrets folder, readable by the owner of the file alone; neither file
was opened or printed, and their names are not written into the
repository. The payee is the mock company's address
0x3C62e97A58Ffd2937eC9f5f17C05022C99907dDb. The mandate accounts are
Kernel v3.3 accounts of the throwaway owner: index 0,
0x1dcF23829F966351bA559e535d01E6fC71990AeB (run 1), and index 1,
0x4E6251A547bac3CC3f7183998e00fAAcC61AdBA7 (run 2). No account of the
emulator's real wallet took part, and no module was installed on any
of them.

**The test coins moved to start** (from the dev EOA, under the standing
answer that small top-ups of throwaway test accounts need no asking):
0.001 test ETH to the owner (transaction 0x55cda660…3bec, block
12418342) and 0.002 to the agent (0xd1d1b2d6…55d2, block 12418343),
both with scripts/testnet/fund.mjs, each balance change exact; 0.80
test USDC to the owner (0x9b9c4d9f…5224, block 12418345) with the new
scripts/testnet/fund-token.mjs (commit 26deea9, below), the second node
agreeing and both balance changes exact. The keyless plan had
recommended about 0.0006 test ETH for the owner and 0.0017 for the
agent at the day's fee. A plain transfer of test ETH to an address that
had never been used cost 204,600 gas, not 21,000 (see "What is not
established").

**Run 1 (mandate account index 0): halted at the first refusal.** deploy
(block 12418349, 767,070 gas), fund-usdc (12418350), fund-eth
(12418351) and sign went as expected. `refuse-not-installed`, the
agent's redemption before the executor is installed, had simulated on
both nodes as a revert with `InvalidExecutor()` using 203,216 gas; it
was sent with a gas limit of 304,824 (1.5 times that, the rule then),
was included (0x6946e739…e306, block 12418353), failed WITHOUT a
reason and used 301,650 gas: it ran out of gas. Nothing moved, which is
what the step is for, but the reason was not the one the story names,
so the program halted the run, as built. The owner ended it with
`--step withdraw --abandon --live` (0x7036a834…72cb, block 12418361):
the 0.80 test USDC and the 0.0001 test ETH were back at the owner, the
account is empty, and its executor was never installed. A keyless probe
then called the same transaction on the state before its block with a
series of limits: it ran out of gas with every limit up to 600,000 and
reverted with `InvalidExecutor()`, using 203,216 gas, from 800,000 on.

**Run 2 (mandate account index 1): all thirty-one steps, each as the
story expects.** With the repaired program every gas limit was first
tested by simulation on both nodes. Every receipt was read on both
nodes and was the same in every field compared, and every step
replayed on the state before its block gave the outcome and the gas of
its receipt.
The mandate: 0.50 test USDC per 15 minutes, 0.80 in all, only to the
mock company, signed at block time 1798313952 (19:39:12 UTC) and
ending at 1798316652 (20:24:12 UTC); its hash begins 0x63b26402.

| Step | By | Block | Outcome on the chain | Gas used |
|---|---|---|---|---|
| deploy | owner | 12418422 | ok | 767,082 |
| fund-usdc (0.80) | owner | 12418423 | ok | 140,139 |
| fund-eth (0.0001) | owner | 12418424 | ok | 27,539 |
| sign | owner | (nothing sent) | the account's own check accepts the signature on both nodes | |
| refuse-not-installed | agent | 12418426 | refused: `InvalidExecutor()` | 203,204 |
| install | owner | 12418427 | ok | 151,251 |
| pay-1 (0.20) | agent | 12418428 | ok | 981,006 |
| pay-2 (0.20) | agent | 12418430 | ok | 254,928 |
| refuse-period (0.20 more) | agent | 12418431 | refused: `ERC20PeriodTransferEnforcer:transfer-amount-exceeded` | 142,232 |
| pay-3 (0.10) | agent | 12418432 | ok | 254,928 |
| pay-4 (0.20, second period) | agent | 12418502 | ok | 265,136 |
| refuse-total (0.20 more) | agent | 12418503 | refused: `ERC20TransferAmountEnforcer:allowance-exceeded` | 146,200 |
| refuse-payee | agent | 12418504 | refused: `AllowedCalldataEnforcer:invalid-calldata` | 154,093 |
| refuse-approve | agent | 12418505 | refused: `ERC20PeriodTransferEnforcer:invalid-method` | 142,232 |
| refuse-batch | agent | 12418506 | refused: `CaveatEnforcer:invalid-call-type` | 170,904 |
| refuse-value | agent | 12418508 | refused, without a reason (the token's transfer takes no ETH) | 182,913 |
| refuse-eth | agent | 12418509 | refused: `ERC20PeriodTransferEnforcer:invalid-execution-length` | 138,136 |
| refuse-other-redeemer | owner | 12418510 | refused: `InvalidDelegate()` | 142,232 |
| refuse-sig-zeros | agent | 12418512 | refused: `InvalidSignature()` | 142,232 |
| refuse-sig-other-signer | agent | 12418513 | refused: `InvalidERC1271Signature()` | 142,232 |
| refuse-sig-other-terms | agent | 12418514 | refused: `InvalidERC1271Signature()` | 142,232 |
| disable | owner | 12418516 | ok | 187,736 |
| refuse-disabled | agent | 12418517 | refused: `CannotUseADisabledDelegation()` | 142,232 |
| enable | owner | 12418518 | ok | 117,656 |
| uninstall | owner | 12418519 | ok | 41,895 |
| refuse-uninstalled | agent | 12418520 | refused: `InvalidExecutor()` | 162,554 |
| reinstall | owner | 12418522 | ok | 151,251 |
| refuse-expired (after the end time) | agent | 12418646 | refused: `TimestampEnforcer:expired-delegation` | 168,248 |
| final-uninstall | owner | 12418647 | ok | 41,895 |
| withdraw (0.10 and the 0.0001 test ETH) | owner | 12418648 | ok | 174,615 |

One step of the run, a trial with a forged signature, is not in this
table: it belongs to a finding on third-party code which is recorded in
the project's private findings file and is left out of the published
prototype and of this record by the Chairperson's decision of
2026-12-26.

**What the run shows.** The agent paid 0.70 test USDC to the mock
company in four payments by its own transactions, with a key the owner
never held and without any prompt, and the chain kept every bound the
mandate names: the amount per period (the fifth transfer of the first
period was refused and the period rolled over by itself), the total,
the payee, the method, the single call, the account's ETH, the redeemer
and the end time. All four forged signatures were refused. Both ways
the owner has of ending a mandate (disabling it and uninstalling the
executor) stopped a payment that fitted every limit, each by a plain
transaction of the owner's without a bundler. The two rules of
docs/AGENT_MANDATE.md, section 7, that the story shows on purpose were
seen for real: a call from the account itself undoes a disable (rule
6), and installing the executor again makes the old signature live
again (rule 1).

**What it cost.** All fees are in test ETH, at an effective price near 0.1
gwei a gas, nearly all of it the tip of 0.1 gwei the program sets. Run
2: the owner's eleven transactions used 1,943,291 gas and cost
0.000195; the agent's eighteen transactions published here used
3,935,642 gas. The gas of both parties is what the keyless dry run had
given for the same steps (about 1.94 and 3.94 million). Run 1 cost the
owner 0.000111 and the agent 0.000030. The three funding transactions
cost the dev EOA 0.00000025. Of the 0.80 test USDC, 0.70
is at the mock company and 0.10 is back at the throwaway owner.

**Where things stand afterwards.** Read by the CTO with plain calls on
both nodes after block 12418649, the two agreeing in every figure: both
mandate accounts hold nothing; on the account of run 2 the executor is
not installed and the mandate has ended by its own end time (it is
enabled, which no longer matters: a redemption is refused by the end
time whatever else is true, as `refuse-expired` showed with the
executor installed); the enforcers' storage says 0.70 test USDC spent
in all. The throwaway owner holds 0.10 test USDC and 0.000694 test
ETH, the throwaway agent 0.001479 test ETH, the mock company 0.70 test
USDC (it held none when the run began) and 0.004950 test ETH (it sent
nothing), and the dev EOA 23.122598 test USDC and 0.029598 test ETH
(its three funding transactions used nonces 62 to 64). The owner's and
the agent's balances are exactly what was sent to them less the fees
of their receipts. THE TWO KEY FILES ARE KEPT, where they are, for the
runs that item 7 still needs (below); what they hold is the leftover
above and nothing else, and deleting them is one command when the
Chairperson says so. The signed mandate of each run is in its run
folder and, for run 2, also on the chain: the DelegationManager emits
the whole delegation, signature included, in its `RedeemedDelegation`
event at every redemption (read in the manager's published source;
the event was not decoded from the run's logs in this pass). That is
harmless here, since only the named agent can redeem it and it has
ended, and it is the reason the next slice can try to end a mandate
without a kept copy.

**Item 7's list, settled as the plan asks** ("the list is settled when
the prototype's own record exists"). Of its four entries this pass
answers two: what was spent was read back from the enforcers' storage
after every step, and the fee the agent really pays is in "What it
cost". Two remain, and a third is added by this pass: ending a mandate
from a wallet that no longer holds the delegation (a restored wallet);
an ending and a payment sent to race each other for real; and the gas
limit of a redemption that will be refused, which a wallet or an agent
would have to set without knowing why the need is so far above the
use.

**Three node faults, none after anything was sent.** Twice a node did
not answer the program's very first question, the chain id (HTTP 502
before pay-2; an error answer before refuse-value), and once the
program refused a step that was asked for before its window (pay-4,
384 s early). In each case nothing had been simulated, signed or sent,
and the step was run again. The CTO's runner script repeats a step only
in the first of these cases.

**What is not established.**
- WHY a refused redemption can need several times the gas it uses. The
  numbers fit a gas schedule on Ethereum Sepolia in which new storage
  is charged heavily when written and the charge returns when the call
  reverts (the transfer to a new address at 204,600 gas; the first
  payment at 981,006 gas against 254,928 for the second). That reading
  was NOT checked against the network's specification, and the main
  network may behave differently. Every figure for gas in this entry
  is a figure for Ethereum Sepolia on 2026-12-26 and nothing more.
- Anything the story does not hold: a mandate account derived from a
  recovery phrase; a delegation passed on by the agent; the manager's
  pause; an ending and a payment in the same block; two transfers in
  one redemption; a bundler; a main network; a second token.
- Whether a node other than the two used accepts a transaction that is
  certain to revert (these two did, every time).
- The audit question of p34-4 is untouched by a run: the deployed code
  is still not the audited code, byte for byte.

**Evidence** (git-ignored, .local/p34/p34-16b/): the three plans, the
three funding outputs, the probe and its output, the two run folders
(the second holds the signed mandate and is never published), every
step's full output for both runs, the two reports, the runner script.

### p34-16c (2026-12-26): the prototype tests every gas limit by simulation before it signs (item 16; commit 2f79e29), and a script that sends test USDC (commit 26deea9)

**Why.** Run 1 of the live pass (entry p34-16b) sent a refusal with a
gas limit of 1.5 times the gas its simulation had used, and the
transaction ran out of gas instead of reverting for its own reason. A
simulation that is given gas to spare does not show how much gas a
call needs on the way.

**What changed** (scripts/prototypes/agent-mandate/live-run.mjs, its
README and its suite; written and verified by the CTO). The first
limit is still 1.3 times the larger of the node's estimate and the
simulated use for a step that must succeed, and 1.5 times the simulated
use for a refusal. The step is then simulated on both nodes WITH
EXACTLY THAT LIMIT and must end as the story expects. A limit that
fails is raised by half and tried again, up to a ceiling of 3,000,000
gas, above which the program refuses and sends nothing. A refusal's
limit that passed gets a further quarter on top and one more
simulation. The keyless plan finds its limits by the
same rule, round by round, and marks a step that no limit up to the
ceiling shows. A run that was abandoned no longer names a next step.
The README gained the section "What the first live pass showed".

**Checks.** The suite: 253 to 273, 0 failed, directly and under the
offline guard. Fourteen mutations by the CTO, one at a time, each
restored: eleven caught at first, three missed (one concerning the
trial left out of the published prototype, the plan having no ceiling,
and the
replay after inclusion ignoring the gas limit), all caught after three
more checks. The whole runner in a fresh worktree at 6d917b0 with this
slice and the funding script: ALL GREEN (engine 1,566; app 14,364
across 75 suites; repo suites 3,182 across 18). The keyless plan,
before run 2, at the tested limits: every step as expected on both
nodes, and only `refuse-not-installed` needed a high limit (1,285,898);
every other refusal showed its reason at 1.5 times its use. Run 2 then
bore the plan out step for step.

**The funding script** (scripts/testnet/fund-token.mjs, commit
26deea9, written by the CTO). The repository could send test ETH from
the dev account (fund.mjs) and had nothing that sends a token. This
one sends Circle's test USDC on Ethereum Sepolia, at most 5 a run, and
nothing at all without `FUND_TOKEN_LIVE=1`; it asks two public nodes
for the chain id, simulates the transfer first, and after inclusion
reads the receipt on the second node and checks that the sender fell
and the recipient rose by exactly the amount. It reads the dev
mnemonic itself (way 2 of the secrets rules). It has no offline suite;
it has run once without the switch and once live (the 0.80 test USDC
of entry p34-16b).

**Not established.** The rule holds a step to what two nodes simulate
at one block; a state that changes between the simulation and the
inclusion can still make a limit too low, and then the transaction
costs nearly its whole limit and the run halts, as in run 1. The
ceiling of 3,000,000 and the margins are choices for this story on this
network, not measurements of anything general.

### p34-9 (2026-12-26): the threat model's findings register continued from F-98 to F-121, with T-100 (item 9; documents only)

**What it is.** docs/THREAT_MODEL.md, section 6, stopped at F-97 of
phase 27. One Opus agent, in a worktree, read the records of phases 28
to 34 and wrote rows F-98 to F-120 and one threat row, T-100 (parallel
smart-account operations on nonce lanes), each naming the record
entries it rests on and the commits that fixed or changed it, and each
saying where a fix was checked only against stand-ins or never seen on
a device. The CTO added F-121 (the gas a refused redemption needs,
entry p34-16b) and the live-pass sentences of F-118, confirmed the
ratings, and added an update note to three older rows that the agent
found out of date and had been told not to edit: F-97 (the paths
without a pre-prompt estimate, changed by phase 28 item 1), T-92 (the
broadcast rule has met real nodes since p33-21c) and T-13 (the refusal
of slice p34-14).

**The rows, in short.** High: F-105 (a dApp could have the smart
account call itself or replace its owner), F-107 (a session grant could
allow calls to the account's own modules), F-108 (signatures the smart
accounts accept obtainable on a regular-account connection); all three
fixed in phase 31, offline evidence only. Medium: F-100 to F-104,
F-106, F-111, F-113, F-117 and F-118. Low: the rest. Open, or fixed
with an open part that the row names: F-101, F-102, F-103, F-110,
F-112, F-114, F-115, F-118 and F-121; F-116 (a throwaway wallet's
phrase in an agent's tool output) is accepted, and F-119 (the
DelegationManager's single-key pause) is recorded as information.

**What the CTO checked.** Every one of the 28 commits the rows cite as
a fix or a change against the subject of that commit; four figures
against the records; the whole text read once. The one check that
parses the document (app/scripts/check-readiness.mjs): 242 passed, 0
failed, with the final text. NOT checked: the code, the chain and the
kept pass evidence were not read again for these rows, by the agent or
by the CTO; a row is as right as the record it cites.

**Left out on purpose** (the agent's list, accepted): wording and
layout defects that could not mislead about funds, keys or signatures;
findings about third parties' code beyond what the committed records
already say, because the disclosure decision is on hold; a row for
agent purchases, which docs/PERSONAL_AGENT_THREATS.md already analyses;
a row for the bundler forwarder as a tool, which has not been started.

**Found beside it.** Entry p29-F names "F-95" where it means the list
in F-97. AGENTS.md said that every path other than Send takes a
dropped lane-0 operation's place without saying so; reading p33-15a
says the line exists on Send and on the revocation confirm, and T-100
follows the reading.

### p34-3 (2026-12-26): one sheet of the open questions for the Chairperson (item 3; no code)

**What it is.** Two files in the project's git-ignored working folder
(.local/p34/), outside the public repository because some entries
touch private things. One Opus agent, reading only, traced every open
question and hold named in AGENTS.md to the record where it was first
put: 46 entries, each with the words used, the recommendation recorded
at the time if any, what stands as the default today, what it blocks,
and whether a later record has overtaken it. The CTO read all of it
and wrote the sheet from it: every question with a short code, the
CTO's recommendation, and what happens if it is never answered, in
five groups (needs an answer for work to go on; only the Chairperson
knows; product choices with a working default; inputs nobody else can
supply; on hold). The recommendations are the CTO's; where one rests
on reasoning that was not checked in code or on a device, the sheet
says so.

**A question the sheet brought up, which holds the push.** The
unpushed commits of this phase, as first written, describe in the
prototype, in docs/AGENT_MANDATE.md and in row F-118 of the findings
register a finding on a third party's code, and the decision about
disclosing findings on third-party code is on hold with the
Chairperson. No record says whether the hold covers an observation of
this kind, which the CTO judges to be of low risk. The CTO did not weigh
this when the text was written and committed. It is put to the
Chairperson as entry A2 of the sheet, and nothing of phase 34 is
pushed before the answer, whatever the answer to the question about
pushing.

**What the tracing found in the records themselves, corrected with
this entry.** AGENTS.md still said that the comment on issue 71 "waits
for the Chairperson's word", although the Chairperson answered "Update
draft, I post" on 2026-12-25; it said that every path other than Send
replaces a dropped operation silently, where the revocation confirm
has the line too (reading p33-15a); and it left out one of the two
questions of p33-15b (an old record without a stored nonce).
docs/BITCOIN_ASSETS.md still said that the test-network switch does
not exist; it was built in phase 28.

**Found and not changed.** For several questions that AGENTS.md calls
"put to the Chairperson" (those of the phase 29 close and of p33-15a,
p33-15b, p33-15c, p33-22c and p33-25b) no record holds a message in
which they were put; the entries record them as the CTO's answers
until the Chairperson says otherwise. The sheet is the first place
where they are all put together. The six pending-card strings that say
"nonce" are named in no record. Older lists of inputs (the audit
scope's decisions 4 to 8, the release document's step 1, the off-ramp
document's other decisions, the iOS decisions of phase 23) are not on
the sheet and are named at its end.

### p34-7a (2026-12-26): the prototype recovers a mandate from the chain's logs; a second story for a restored wallet and for an ending that races a payment (item 7; commit d56396b; the live pass sent no code)

**What it is.** Item 7 asked for what the first live pass left untried
(entry p34-16b, "Item 7's list"): ending a mandate from a wallet restored
from its recovery phrase, which holds the owner's key and the account
index but no copy of the signed mandate, and an ending that races a
payment. A subagent built the slice in a worktree from a brief that
forbade it every key and every sending; the CTO reviewed all of its code,
added checks, and only then committed it. Everything is under
scripts/prototypes/agent-mandate/ and outside the app.

**What was built.**

- `recover-mandate.mjs`, keyless. It asks two Ethereum Sepolia nodes for
  the DelegationManager's `RedeemedDelegation`, `DisabledDelegation` and
  `EnabledDelegation` logs of a mandate account (each carries the whole
  delegation, signature included), decodes every delegation with a decoder
  of its own whose result must encode back to exactly the same bytes,
  confirms each hash with `getDelegationHash` on both nodes, reads the
  terms against the four enforcers of the prototype and says plainly what
  it does not recognise, and reads the present state on both nodes. A scan
  counts as complete only when both nodes answered every block from the
  account's deployment, which it finds by a search on `eth_getCode` and
  confirms on both nodes. Every output carries the sentence that a mandate
  signed and never redeemed, disabled or enabled leaves no trace on the
  chain, so "nothing found" never means "no mandate exists".
- `story-restore.mjs`, a second story of eighteen steps that the same live
  program runs with `--story restore`: deploy, fund, sign, install, one
  payment of 0.10; two races between the owner's disable and the agent's
  payment of 0.05, each followed by an enable; the run folder set aside;
  then, from a fresh folder made from the owner's key file and the account
  index alone, a keyless recovery, the disable of the recovered delegation
  named by `--delegation-hash`, the agent's next payment refused, a second
  mandate signed in the first folder and never redeemed, a second recovery
  that must not find it, the uninstall of the executor, the second
  mandate's redemption refused, and the withdrawal. Its numbers are 0.30
  test USDC per 15 minutes and 0.40 in all, not the brief's 0.20 and 0.30,
  which the two races do not fit (the README gives the arithmetic).
- A race step in `live-run.mjs`: both transactions are simulated in four
  ways on both nodes (each alone, the payment after the ending, the ending
  after the payment), each gas limit is tested in every way its
  transaction may stand and all four again with both final limits, both
  are signed and written to the run folder before either is handed over,
  and afterwards the order is read from the receipts on both nodes and
  each transaction is replayed on the state before it. Only two outcomes
  are accepted: the payment first and paid, or the ending first and the
  payment refused with `CannotUseADisabledDelegation()`.
- `dry-run-restore.mjs`, the keyless dry run of the story in both orders
  of each race, with its recorded output.

**The CTO's review.** All of `recover-mandate.mjs`, `story-restore.mjs`
and the change to `live-run.mjs` were read; no defect was found in them.
The first story is unchanged in behaviour: the two kept run folders of
p34-16b give the same report with the new program as with the old, apart
from the lines that name the present block, and the first story's keyless
plan exits 0. The keyless recovery of the second live run's account, run
again by the CTO at block 12418944, found what entry p34-16b records:
exactly one delegation, redeemed four times (blocks 12418428, 12418430,
12418432, 12418502), disabled once (12418516), enabled once (12418518),
0.7 test USDC spent, the executor not installed, the account empty; both
nodes agreed and the scan was complete from block 12418422.

The builder's forty mutations were all caught by its suite (six only after
it added checks). The CTO then ran forty-four mutations of its own on
other lines. THIRTEEN GOT THROUGH AT FIRST: the race's limits taken from
each transaction alone; the last round with both final limits removed;
the agent's balance not checked before a race; the payment's maximum fee
built from the owner's tip; an ending of a delegation that another address
passed on; an ending after a recovery that could not scan (refused, but
for another stated reason); a hash the DelegationManager does not confirm
(see below); `recover-2` comparing with the delegation it found instead of
the one the folder ended; a `--from-block` whose block before could not be
read counted as reaching the deployment; the analysis using logs that only
one node answered; one node given twice; a delegation read as live taken
for the ended one; and the second mandate signed with the first one's
salt. The steps after the ending (`sign-second`, `refuse-second`, and
`end-uninstall` and `withdraw` from the fresh folder) had no check against
stand-in nodes at all. The CTO added twenty checks and ran five further
mutations; forty-eight of the forty-nine are caught since. The one that is not removes a guard that
cannot be reached: a hash that the DelegationManager does not confirm on
both nodes already counts as a difference between the nodes, which stops
`end-disable` one line earlier.

**A finding for the design (item 8).** On 2026-12-26 one of the two public
nodes refused logs older than about 10,000 blocks ("pruned history
unavailable") and answered `eth_getCode` for blocks more than about 128
back sometimes with the code and sometimes with a refusal; the other
served old state, and the largest log range it accepted varied between
requests. With these nodes a recovery becomes incomplete about a day and a
half after a mandate's last event. A wallet that is to find a mandate
after a restore therefore needs a node that keeps the whole history of
logs, or must keep the delegation somewhere the restore brings back. The
period enforcer's `getAvailableAmount` does not know the end time: after
the end it still shows an amount.

**One breach of process, disclosed by the builder.** It ran a `diff`
between its worktree's AGENTS.md and the main checkout's, with the output
discarded; nothing was written and nothing under the secrets folder was
touched.

**Verification of the slice.** Suite 273 → 536 checks, directly and under
the offline guard. The first commit was REFUSED BY THE PRE-COMMIT SECRET
SCAN: one line of the suite, a list of the two key options that names
"owner", "key", "file" and "agent" over and over, read as twelve words of
the recovery-phrase word list in a row (the scan's rule for a phrase with
a typo; the scan was right by its rule and held no secret). The CTO undid
the staged change, put the two options into one named constant, scanned
the staged change in the worktree (clean) and ran the whole offline runner
a second time: ALL GREEN in a clean worktree on a8b59c6 plus the patch
(patch id 2d4b3cbaedf6): engine 1,566; app 14,364 across 75 suites (2
live-only skipped); repository suites 3,445 across 18; 384 s. Commit
d56396b; the secret scan of the commit's whole tree: clean, 752 files.
The lesson is in the CTO's notes: scan the staged change before the long
runner, not after it. The Chairperson asked about this rule the same day;
the next entry is the answer.

**THE LIVE PASS OF THE SECOND STORY (2026-12-26, about 21:53 to 21:58
UTC, Ethereum Sepolia): all eighteen steps as the story expects.** The CTO
ran it one named step at a time, with the two throwaway keys of p34-16b
(never opened or printed) and a new mandate account of the throwaway
owner, index 2, 0xe7b7bf9D3647FB79aB80333915aA5a60eEB79D19. No account of
the emulator's real wallet took part. Every receipt was read on both nodes
and agreed, and every transaction replayed on the state before its block
gave the outcome the chain gave.

- *Before anything was sent.* The keyless plan with the real addresses
  (block 12419051, base fee 24 wei) showed every step as expected in both
  orders of each race and recommended 0.00239 test ETH for the owner,
  0.00293 for the agent and 0.40 test USDC. From the dev EOA, each after
  a dry run, under the standing answer on small top-ups: 0.0018 test ETH
  to the owner (0x6348e135…8d2a, block 12419054), 0.0016 to the agent
  (0xd1f8e443…a6c9, block 12419056) and 0.30 test USDC to the owner
  (0xaf0c5131…7d4d, block 12419057), every balance change exact and the
  second node agreeing.
- *The mandate.* deploy (0x17f4551e…d483, block 12419059, 767,082 gas),
  fund-usdc (0xf35d096d…a055, 12419060, 140,163), sign (delegation hash
  0x643d97e3…ffa0; 0.30 test USDC per 900 s, 0.40 in all, the mock company
  the only payee, ending 2,700 s after the signing), install
  (0xcb6f5193…c723, 12419062, 151,251), pay-1 (0x88419b08…29ce, 12419063,
  883,110 gas; 0.10 test USDC reached the payee).
- *Race 1* (the owner's disable with a priority fee of 1 gwei, the
  agent's payment of 0.05 with 0.1 gwei; tested limits 250,998 and
  335,570). Both were included in block 12419065: the ending at index 151
  (0x4751c7e8…f1c3, status 1, 187,760 gas), the payment at index 159
  (0x318819f7…aa34, status 0, 142,232 gas, replayed as
  `CannotUseADisabledDelegation()`). The first attempt of this step had
  stopped before signing anything, because one node answered a
  simulation with "header not found"; the step was run again.
  enable-1 (0x9c74ce2e…3d3d, 12419066, 117,656).
- *Race 2* (the fees the other way round: the owner 0.1 gwei, the agent
  1 gwei). Both in block 12419068: the ending at index 114
  (0xcdeef738…bbb9), the payment at index 119 (0xe29ad94e…59a2), refused
  in the same way. THE AGENT PAID TEN TIMES THE OWNER'S PRIORITY FEE AND
  STILL STOOD SECOND. enable-2 (0xe46d245f…4ac3, 12419070). The run folder
  was then set aside.
- *The restored wallet.* A fresh folder was made from the owner's key file
  and the account index alone. `recover-1`, keyless, found exactly one
  delegation, with the hash signed above, redeemed once, disabled twice
  and enabled twice, live, the scan complete from the account's
  deployment and both nodes agreeing. `end-disable`, with the hash taken
  from that output, was included in block 12419073 (0xb4c99965…d547,
  187,760 gas). From the first folder the agent's next payment was
  refused: `refuse-disabled`, block 12419074 (0xa5419d9d…42a5, status 0,
  `CannotUseADisabledDelegation()`, 142,232 gas at a tested limit of
  266,685).
- *A mandate the chain never saw.* `sign-second` signed a second mandate
  (hash 0x36218654…eb36) and sent nothing. Run without `--live` before the
  uninstall, `refuse-second` simulated on both nodes as a payment that
  WOULD GO THROUGH, and the program refused to send it because the
  uninstall had not happened: the second mandate was live although the
  first was disabled. `recover-2`, keyless, again found only the first
  delegation (now disabled; redeemed once, disabled three times, enabled
  twice) and nothing of the second. `end-uninstall` from the fresh folder:
  block 12419078 (0x8595e47f…f12f, 41,895 gas). `refuse-second` for real:
  block 12419080 (0xf748d9ca…79f3, status 0, `InvalidExecutor()`,
  203,216 gas). `withdraw` from the fresh folder: block 12419081
  (0xe30c9610…fa7c, 162,373 gas); the 0.30 test USDC left in the account
  went back to the owner.
- *Afterwards.* The reports of both folders exit 0. A keyless recovery at
  block 12419082 gives the whole history from the logs alone: redeemed at
  12419063; disabled at 12419065, enabled at 12419066, disabled at
  12419068, enabled at 12419070, disabled at 12419073; 0.1 test USDC
  spent; the executor not installed; the account empty. The CTO read the
  balances of the five addresses at that block on both nodes with plain
  requests of its own, and the owner's and the agent's balances equal
  their funding less the recorded fees to the wei.

**What it cost.** The owner sent ten transactions (2,061,356 gas,
0.000375 test ETH), the agent five (1,513,022 gas, 0.000279 test ETH);
almost all of that is the two race transactions sent with a priority fee
of 1 gwei (0.000188 and 0.000142 test ETH). 0.10 test USDC went to the
mock company.

**What the live pass shows, and what it does not.**

- A wallet that holds only the owner's key and the account index can find
  a mandate that was redeemed, disabled or enabled at least once, and can
  end it by its hash. A mandate that was signed and never used cannot be
  found by any reading of the chain; while it is unfound it is LIVE, and
  the only ending is to uninstall the executor. Both were seen for real.
- An ending that stands before a payment in the same block stops that
  payment. This was seen twice. THE OTHER ORDER WAS NOT SEEN ON THE
  CHAIN: in both races the ending stood first, also when the payment
  carried ten times the priority fee. The program starts the ending's
  request to the node a moment before the payment's, and that may be the
  whole explanation; it was not examined. So two things rest on
  simulation still: a payment that stands first is paid, and nothing was
  learned about how a builder on a main network orders the two.
- The gas a refused redemption needs (row F-121) was seen again.
  `refuse-second` used 203,216 gas; simulated with limits of 304,824,
  457,236 and 685,854 it reverted without data, with 1,028,781 it showed
  its own reason, and it was sent with 1,285,976. The cause is still not
  established.
- Not tried: a main network, a bundler, a mandate account derived from a
  recovery phrase, a recovery that does not rely on public nodes' history,
  a delegation passed on by the agent.

**Where item 7 stands.** Its list (entry p34-16b) had three entries. Two
are answered for a test network: the ending from a restored wallet, and an
ending racing a payment as far as the ending-first order goes. One is
open: why a refused redemption needs so much more gas than it uses. Two
are added for item 8's design: where the delegation is kept so that a
restore brings it back (the public nodes' history does not last), and the
payment-first order of a race, which a design has to assume.

**State afterwards** (block 12419082, both nodes): the throwaway owner
holds 0.30 test USDC and 0.002119 test ETH, the throwaway agent 0.002799
test ETH, the mock company 0.80 test USDC, the dev EOA 22.822598 test USDC
and 0.026198 test ETH. The mandate account of index 2 is empty, its
executor is uninstalled, its first mandate is disabled, and its second
mandate, signed and never redeemed, cannot be used while the executor
stays uninstalled; the executor must never be installed on that account
again before that mandate's end time (unix 1798324896, about 22:41 UTC on
2026-12-26). The evidence (every step's whole output, both run folders,
the reports, the funding outputs and the CTO's own reads) is in the
git-ignored .local/p34/p34-7a/.

### p34-17 (2026-12-26): the pre-commit secret scan reports a run of word-list words without a checksum only when it looks like a phrase; the scan's first test suite (asked by the Chairperson; commit cc6ec52)

**The question** (the Chairperson, 2026-12-26, after the refusal recorded
in the entry above): "is the pre-commit secret scan looking for X number
of words in a row or X of the words in the allowable word list
dictionary? checking against the bip34 word list instead might make it
reduce the chance of false positives... compare against tradeoffs such
as potential for increased latency (i.e. scan time) and if tradeoffs are
acceptable then incorporate it accordingly". The CTO reads "bip34" as
BIP-39, the standard of the recovery-phrase word list.

**The answer, read at the source** (scripts/githooks/secret-scan.mjs).
The scan ALREADY compares against the BIP-39 English word list of 2,048
words, read from the installed `@scure/bip39`, and not against a general
dictionary; and it ALREADY decodes the checksum. It had two rules. Rule
1: any 12, 15, 18, 21 or 24 list words in a row whose checksum is valid
are reported as a phrase (the published test vectors, whose entropy is
one repeated byte, excepted). Rule 2: any 12 or more list words in a row
are reported even WITHOUT a valid checksum, so that a phrase with one
mistyped word, or a part of a longer phrase, does not pass. Words are
runs of ASCII letters in any case; spaces, line ends and punctuation do
not break a run, a digit, an underscore, a dollar sign or a word that is
not on the list does. Every false refusal on record came from rule 2 (at
least four: two in phases 13 to 27, two in phase 32) or from the separate
rule on lines of the secrets folder's files (four in phase 29), and this
phase added two more to rule 2 (the one recorded above, and an earlier
one in the same prototype that the CTO repaired on the spot and noted
only in its working notes): program text that repeats a few short list
words such as "owner", "key", "file", "agent", "state", "index".
What the Chairperson proposed is therefore in place already; what
follows is the CTO's variation toward the same aim, and it is the CTO's
reading of "incorporate it accordingly", not a thing the Chairperson
named.

**The change.** Rule 2 now reports a run only if it holds 12 words in a
row of which at least 9 are different. Rule 1 is untouched: a complete
phrase with a valid checksum is reported however its words repeat. The
rule on lines of the secrets folder's files is untouched, and the
question about it (put at the phase 29 close) stays open.

**Why 9, and what it gives up.** Twelve words drawn at random from 2,048
have fewer than 9 different words with a probability of about 8.9 in a
thousand million (fewer than 10: 2.6 in a million; fewer than 11: 4.0 in
ten thousand; fewer than 12: 3.2 in a hundred; computed exactly by the
CTO from the count of surjections). So a real 12-word part of a phrase,
or a real phrase with a typo, escapes the changed rule about once in 110
million; a longer run escapes less often, because every window of 12 is
tried. The two refused lines of this phase have 6 and 5 different words
in their 12. What is given up: a run of list words that is not a phrase
and repeats heavily is no longer reported; no secret has that shape,
because the words of a phrase come from random bits.

**What it does not cure.** The change removes ONE kind of false refusal,
text that repeats a few list words. Of the earlier refusals on record,
the test labels of phase 32 ("first", "second", "third", "start", "end":
five different words) would pass now. The others were runs of many
DIFFERENT ordinary identifiers that happen to be on the list (amount,
asset, token, family, address, label, message, note; name, shop, plant,
where, path, text, task) and would most likely be refused still; the
refused texts were not kept, so this was not tried. Telling those from a
phrase with a typo would need a rule about how the words are laid out
(a phrase is words between spaces, commas or quotation marks; program
text joins them with dots, colons and brackets), which narrows the scan
further and is left for the Chairperson to ask for.

**Scan time, measured** (an instrumented copy over the whole tree, 752
files, 30 MB, while five other agents were running): about 29 s in all,
of which 26.8 s is one `git show` process per file, 2.0 s is all the
scanning, 0.9 s the phrase rule and 0.8 s the comparison with the
secrets folder's values. The change adds a set of at most 12 words per
window inside runs that are already rare: nothing measurable (three
whole-tree scans after it: 27.7, 29.0 and 26.8 s). The time that could
be saved is the process starts, by reading every file through one `git
cat-file --batch`; that was NOT done here, because it changes how the
scan reads what it scans and deserves its own tests, and it is proposed
for phase 35.

**The scan had no tests; it has a suite now**
(scripts/githooks/check-secret-scan.mjs, 26 checks, registered in
scripts/ci/suites.mjs as the nineteenth repository suite). It runs the
scanner as a child process over files in a temporary folder outside the
repository, always under the offline guard, so that it cannot read the
secrets folder. Its phrases are generated when it runs and never
written into the repository. It checks: valid phrases of 12 and 24 words
are reported, also in capitals, as a quoted list and one word per line;
a valid phrase whose words repeat (one word eleven times and a checksum
word) is still reported; the all-zero test vector is accepted; a phrase
with one word changed and 13 words out of a longer phrase are reported
without a checksum; the two refused lines of this phase are not reported
(the second was written again from memory and confirmed to be refused by
the scanner as it was); twelve different list words in program text
still are; 8 different words in 12 are not reported and 9 are; a run of
18 whose first window has too few different words and a later one enough
is reported; a digit, an underscore and a word off the list break a run;
eleven words are clean; no finding prints three words of a phrase in a
row.

**Mutations.** Twelve changed scanners, each run against the suite: the
threshold at 10 and at 8; the new test always true (the old rule) and
always false; the new test applied to rule 1 as well; only the first
window tried; the test vector not accepted; no case folding; a digit not
breaking a run; both minimum lengths at 13; and the scanner exactly as
it was at d56396b. ALL TWELVE ARE CAUGHT. The old scanner fails exactly
the two refused lines, the boundary of 8 and the clean-scan check.

**Documents brought into line.** docs/CONTRIBUTING.md (the table of the
scan's rules) and docs/THREAT_MODEL.md (row T-56) describe the rule as
it is now.

**Verification.** The suite 26 passed, 0 failed, seven times directly
and once under the guard. The secret scan of the staged change with the
changed scanner: clean. The whole offline runner in a clean worktree on
d56396b plus the patch (patch id 927c60e9ad26): ALL
GREEN, engine 1,566; app 14,364 across 75 suites (2 live-only skipped);
repository suites 3,471 across 19; 389 s. The scan of the commit's whole tree:
clean, 753 files.

**How to undo it.** The change is one guard and one small function in
one file, local and unpushed like the rest of phase 34. If the
Chairperson prefers the rule as it was, the CTO removes the guard and
keeps the suite.

### The Chairperson's message of 2026-12-26 on cleaning up, and the CTO's reading

**The words** (the second part of the message quoted above): "when we
get to phase 35 I think we might want to consider doing some cleanup...
what do you think? I don't recall us ever doing any cleanup so I think
there may be a lot of tech debt... if it is significant I'd like us to
spend one phase only addressing the tech debt and iterate over
additional future phases if necessary if tech debt is significant. If
so, please prepare for the next iterable amongst the additional
enhancements planned for phase 35. A part of addressing this tech debt
is worth performing a UXD review. You are approved to hire a team of UXD
Shibas and an Architect Shiba for this specific UXD review purpose and
also approved to hire a team of Shibas to evaluate and address the tech
debt situation. There is likely to be overlap between these two streams
of work so plan the order of operations accordingly."

**The CTO's reading.**

1. Whether the debt is significant has to be found out before a phase is
   planned around it, and a team to evaluate it is approved. So five
   agents (Opus), reading only, took a census the same day, one each for
   the engine, the app's non-visual code, the screens and components,
   the tests and tooling, and the documents and records. Their brief
   forbade every change to the repository, every test run, the secrets
   folder, the emulator and every network request. Their reports are in
   the git-ignored .local/p35/.
2. ADDRESSING the debt, and the review of the user experience by a team
   with an architect, belong to phase 35 and start when the Chairperson
   opens it. The CTO prepares the proposal as for phases 33 and 34
   (docs/phases/phase-35.md).
3. "Please prepare for the next iterable amongst the additional
   enhancements planned for phase 35" is read as: phase 35 becomes the
   cleanup alone, what would otherwise have been phase 35's new work
   moves to the phase after, and the CTO prepares both. THIS READING IS
   NOT CERTAIN and is put to the Chairperson with the proposal.

**The census's answer in one paragraph.** The debt is significant. By
area: the app's non-visual code heavy, the tests and tooling heavy, the
documents and records heavy but cheap to repair, the screens moderate to
heavy, the engine moderate. It comes from growth without a cleanup, not
from carelessness: the same census found no `any`, no static import
cycle, one funnel for every broadcast and no skipped engine test. The
proposal for phase 35 gives the findings and the order of work.

### The Chairperson's answers of 2026-12-26 (second message), and what followed

The Chairperson answered the proposal for phase 35 the same day. The
five numbered answers and the last paragraph concern phase 35 and are
recorded in docs/phases/phase-35.md, "The opening". Point 5 and the
middle paragraph concern this phase. Point 5, word for word: "always
try to recover testnet coins unless there is a good reason not to (tx
fees too high would eat up recovered funds, UTXO dust, etc)". The middle
paragraph, word for word except for its first sentence, which is
described in brackets: "[A sentence here says that one finding on
third-party code stays private for now; its words are kept in the
private findings file.] you are approved to push phase 34. Doge may
download any solidity compiler required, there may be other pragma
you'll need in the future." ("Doge" is the name the Chairperson uses
for the CTO.)

**The CTO's reading.**

1. The finding stays private, and the push of phase 34 is approved.
   The two together mean that the finding must not be in what is
   pushed, so the unpushed commits were rebuilt without it first (see
   "The commits rebuilt" below). This answers entry A2 of the sheet of
   open questions. Pushing as the commits stood could not have been
   undone, which is why the CTO took the reading that publishes less.
2. The compiler: read as approval of the whole question put with pass
   p34-4, that is the Solidity compiler 0.8.23 from the Solidity
   project's own list and the source files of the framework and of its
   three pinned submodules from public GitHub, into an isolated
   scratch folder, with nothing installed and nothing run but the
   compiler. A later need for another compiler version is covered by
   the same words; each download is still recorded with its hashes.
3. The test coins: a standing rule from now on (AGENTS.md, "Standing
   rules"), applied at once to the prototype's two throwaway accounts.
   The CTO also reads it as approval to delete their two key files once
   the coins are back, which had been asked.

**The test coins returned, and the two key files deleted.** With a
small program kept outside the repository (it reads one key file, works
on Ethereum Sepolia only, sends only to the dev EOA, and re-reads every
receipt on the second node), run once per key file as rule 3 of the
secrets rules requires, first without sending:

| What | Transaction | Block | Result |
|---|---|---|---|
| The owner's 0.30 test USDC to the dev EOA | 0x4d6ffed8…3243 | 12419335 | included, 43,088 gas; the dev EOA's token balance rose by 0.30 in that block |
| The owner's test ETH, less the fee, to the dev EOA | 0x17edc658…c0ed | 12419336 | included; 0.002112 test ETH sent |
| The agent's test ETH, less the fee, to the dev EOA | 0x601d947f…9aa9 | 12419337 | included; 0.002797 test ETH sent |

The second node agreed on each receipt. Read by the CTO afterwards on
both nodes at block 12419337: the dev EOA holds 23.122598 test USDC and
0.031107 test ETH, which is exactly its earlier balance plus the three
amounts. Each throwaway account keeps less than 0.000001 test ETH (the
margin left for the fee), which a further transaction would cost more
to move than it is worth. The three mandate accounts were already
empty. The two key files were then deleted from the secrets folder; no
key was opened, printed or copied at any point. The accounts can no
longer sign, and the mandate accounts they owned have no executor
installed.

**A build of our own of the five contracts (p34-4b; no code).** Pass
p34-4 matched the five deployed contracts of the mandate to published
source by the framework's own deployment records, Sourcify's metadata
and every source hash, and left "a compilation of our own" open. An
agent (Opus) made it on 2026-12-26:

- Fetched, with no credentials and no project detail in any request:
  the compiler `soljson-v0.8.23+commit.f704f362.js` from
  binaries.soliditylang.org (8,656,105 bytes; its sha256 and keccak256
  equal the values in both of the project's published lists, and the
  two lists are byte for byte the copies pass p34-4 kept), and 34
  source files from raw.githubusercontent.com at full commit hashes
  (MetaMask/delegation-framework `2125bb63`, OpenZeppelin's contracts
  `105fa4e1`, erc7579-implementation `16138d1a`, account-abstraction
  `7af70c89`; the pins are those of the framework's own `lib/` folder
  at that commit). Before compiling, the keccak256 of every file was
  checked against the metadata of every contract that names it (64
  pairs, no mismatch).
- Compiled with the settings of each contract's metadata, with the
  network cut off twice over (a macOS sandbox profile that denies all
  network access, and the repository's offline guard), both shown to
  be in force. Nothing was installed, no dependency added, and no
  script, package manager or build tool of the fetched material was
  run.
- THE RESULT: for the four enforcers, the creation code and the
  runtime code are byte for byte the deployed code on Ethereum Sepolia
  (block 12419361) and on Ethereum mainnet (block 26717642), two
  public nodes agreeing on each network. For the DelegationManager the
  creation code is identical and the runtime differs only inside the
  seven immutable ranges the compiler itself reports; each of the
  seven values was decoded on both networks and equals what it must be
  (the contract's own address, the chain id, the EIP-712 domain
  separator recomputed independently, the hashed name and version, the
  two short strings). The metadata our compiler emitted is byte for
  byte the metadata the deployed code commits to, for all five.
- What this changes: the sentence of p34-4 that "this source with
  these settings compiles to this bytecode" was Sourcify's claim; it
  is now verified by a compilation of our own. The deployed
  DelegationManager and the four enforcers are the published source at
  commit 2125bb6 with the three pinned submodules.
- Limits, stated by the agent and kept: the compiler's two published
  hashes come from the same host as the compiler, so they show that
  the file is the one the Solidity project lists, not that the list is
  honest; a negative control (one contract compiled again with the
  optimizer's run count changed by one, and again with one newline
  added to its source) gave code that differs from the deployed code
  only in the metadata hash at its end, so for a small contract the
  match rests on that hash, which is what binds the code to the exact
  sources and settings.
  The CTO read the report and its comparison output and did not repeat
  the build. The evidence is in the git-ignored .local/p34/p34-4-build/.

**The commits rebuilt before the push.** The fourteen commits of this
phase that were on main and not pushed (after 651b923) were rebuilt on
2026-12-26 so that the finding named in reading 1 is in none of them,
neither in a file nor in a commit message. Two commits needed no change
and keep their hashes (c82be50, 8e7f055); twelve were rewritten, with
their dates and authorship kept. EVERY COMMIT HASH OF PHASE 34 IN THIS
FILE AND IN AGENTS.md IS THE REWRITTEN ONE. The earlier hashes were
never pushed; a map from them, and the earlier commits themselves, are
kept outside the repository.

- What was removed: one step of the prototype's story and its trial in
  the dry run; a small mechanism in the live program that only that
  step used; the checks of the step; and the passages that described
  the finding, in the prototype's README and comments, in
  docs/AGENT_MANDATE.md (section 9), in row F-118 of the findings
  register (now a pointer to the private findings file) and in the
  entries above. Totals that had included the step were replaced by
  totals of the steps that are published, and say so where they stand.
  The published story therefore has thirty steps where the run had
  thirty-one, and the published suite has five checks fewer than the
  counts the entries above record for it (250, 268 and 531 where they
  say 253, 273 and 536).
- What this means for a reader: the published programs are not byte
  for byte the programs that ran on 2026-12-26; every run recorded
  above was made with the unpublished version. Nothing else was
  changed, and every other step, trial, figure and finding stands as
  recorded.
- How it was checked. By the agent that rebuilt the commits (Opus): a
  search of every rewritten commit's whole tree and message for the
  finding's words and figures, and for every sum or difference of the
  published figures that would give one of them back; the secret scan
  of every rewritten commit's whole tree (clean, all twelve); the
  prototype's suite at every commit that holds it (0 failed); the
  whole offline runner at the new tip 5421b0e (ALL GREEN: engine 1,566;
  app 14,364 across 75 suites; repository suites 3,466 across 19); and
  that the new tip differs from the old one in eleven files, all of
  them the prototype's or the documents named above. By the CTO: the
  first rebuilt version was sent back, because a total still allowed
  the omitted figure to be found by subtraction; on the second, the
  CTO's own search of every commit's tree and message, a reading of
  every line the rebuild added, and a check of ancestry, authorship
  and the closing line of every message. The private findings file
  holds the finding and everything removed, word for word.
- F-118 stays in the findings register as an open row that points to
  the private file; its rating is unchanged.

### The first push of phase 34, of fifteen commits (2026-12-26)

Under the Chairperson's approval of 2026-12-26 ("you are approved to
push phase 34"), after the commits had been rebuilt as the section above
describes. Before the push, all in the main checkout on the commit to
be pushed (fc7fb37): the whole offline runner with the bundle, ALL
GREEN (engine 1,566; app 14,364 across 75 suites, 2 live-only skipped;
repository suites 3,466 across 19; 103 steps passed, 2 skipped; 417 s);
the secret scan of the whole tree of each of the fifteen commits, clean
every time (735 to 754 files); the CTO's own search of the 14,318 added
lines and of every commit message for a pairing link, a symmetric key,
a path into the secrets folder, a uuid, the user's name or e-mail, an
API key's prefix, the names of the deleted key files, and the words and
figures of the finding that stays private: nothing but the documented
command lines that name the secrets file's variables without their
values, and long hexadecimal values that are hashes, digests and
signatures of throwaway test accounts. No commit of the earlier,
unrebuilt history was reachable from the branch, and the remote was
still at 651b923.

`git push origin main`: 651b923..fc7fb37. CI for fc7fb37: completed,
success. The commits pushed: c82be50, 8e7f055, e8631a7, b300931,
a1389f7, 3c4abbd, 6d917b0, 2f79e29, 26deea9, 538913a, a8b59c6, d56396b,
cc6ec52, 5421b0e, fc7fb37.

PHASE 35'S COMMITS ARE NOT PUSHED: the approval names phase 34, and the
question is put to the Chairperson.

### p34-8 (2026-12-26): the design of a mandate feature, as a document, ending in a conditional go for one test network (item 8; documents only; commit ed0aba2)

**What.** docs/AGENT_MANDATE_FEATURE.md, the design the plan's item 8
asks for (register row C-60): a first part for the Chairperson, and the
design itself. It builds on docs/AGENT_MANDATE.md and on the
prototype's record above (p34-4, p34-16a, p34-16b, p34-16c, p34-7a and
the build of the five contracts). No code was written, no prototype
was run, nothing was read from a network and no emulator was used.

**What it proposes, in short.** One mandate per mandate account, and a
mandate account that is never given the executor a second time, because
installing it again revives every delegation the account ever signed.
The account's address derives from the recovery phrase (the owner's
address and a salt of 2^255 plus a running number), so a restored
wallet finds every mandate account. Every step of the owner is an
ordinary transaction from the regular account, with no bundler, so
that an ending never waits for one. The ending is always the uninstall
of the executor, which needs no copy of the delegation. The terms are
kept on the phone and, for a restore, in the encrypted records backup
as a tenth kind of record; the agent's copy and the network's logs are
checked fallbacks, and a restored wallet that finds a mandate account
with the executor installed and no record says that it may be live and
offers to end it. The screens are written out line by line with the
source of each line and what is shown when the source cannot be read;
while an ending waits, the screen states the most that can still be
paid, on the assumption that a payment can be included first. Each of
the six rules of docs/AGENT_MANDATE.md, section 7, is given the
function that would enforce it, the check with its planted mutation,
and what happens if it is bypassed; rule 5 (an onward delegation's
limit of one use) cannot be enforced by the wallet, and the document
says so. Ethereum Sepolia and Circle's test USDC only, by the
readiness row and by a second gate that compares the contracts' code
hashes.

**Its recommendation.** A conditional go for building the feature on
Ethereum Sepolia only, in a later phase, and a no-go for any main
network. The four conditions: the CTO's weighing of the finding kept
in the private findings file (docs/THREAT_MODEL.md, row F-118); the
Chairperson's decision that the audit condition of docs/AGENT_MANDATE.md,
section 12, applies to main networks; recorded amendments to decisions
D4 and D8 (the salt of a mandate account) and to the records backup;
and hold H-12 replaced by an approval that names test networks and
throwaway wallets. The cost is estimated, not measured, at 126 to 176
builder hours in twelve slices. This is Q-42, which is now put.

**The CTO's view, where it adds to the document's.** The feature is new
functionality, so it follows the cleanup and is not part of it. The
document's own last "not established" item weighs most: no agent in
the project redeems a mandate, so the build would need the agent
stand-in of its slice 9 to have a user at all. The questions the
document leaves for the CTO are answered so: a restore pass may wipe
and restore the development build's throwaway wallet and never
anything in Expo Go; the user-experience reviewers see the screens
before a build, and because the flow moves funds, the Chairperson sees
the reviewed screens first; the amendment to decisions D4 and D8 is put
to the Chairperson with Q-42, since it changes how an address derives
from the recovery phrase.

**How it was made and checked.** Written by an agent on Opus from a
brief that named the sources and forbade the private matter; read whole
by the CTO. The CTO checked 58 of its citations of files and lines
against the tree, and each names what stands there; one quoted an
expression without its default value, which was corrected. The gas
figures, block
numbers, step names and the five contract addresses were found in the
records and in the prototype's library as cited; 1,058,472 is the sum
of three rows of p34-16b's table. The readiness table has 28 rows, 20
of them enforced, as the document says. The CTO changed the sentences
that referred to the private findings file so that they cite only the
public row F-118, removed one sentence, and added the note on line
numbers. The whole offline runner passed on the tree with the document
and these records.

**What the document found out of date elsewhere** (not corrected here;
register row C-85): four places of docs/AGENT_MANDATE.md, the row count
in docs/AUDIT_SCOPE.md section 3.2, one sentence of docs/ARCHITECTURE.md
section 3.5, and row C1 of docs/THREAT_MODEL.md.

**Not verified.** Everything the document marks NOT VERIFIED or lists
in its section 15: among them that the factory accepts a salt at or
above 2^255 and deploys to the predicted address, what the period
enforcer returns before a first redemption, a mandate account owned by
a key derived from the phrase, and a payment included before an ending.
The citations the CTO did not sample. The design has not been seen by
the user-experience reviewers. The estimate of hours.

**Where phase 34 stands.** Item 8 was its last item of work. The
closing status follows.

## Phase 34 closing status (2026-12-26)

Phase 34 opened on 2026-12-26 and is closed the same day by the CTO:
item 8 was its last item of work (p34-8), and the Chairperson's message
that opened phase 35 ("please open and begin phase 35") left this phase
open only for what was still being written. It is closed with open
items, as the phases before it were; each stands in docs/OPEN_ITEMS.md
under the id given here, and nothing is restated. The plan's thirteen items,
the three added at the opening and the one added by the Chairperson's
question, and what became of each:

Part 1, what phase 33 handed over:

1. The rest of what phase 33 carried (its items 1, 15, 16 to 20 and
   23). NOT STARTED in this phase: no entry works on any of them. They
   stay carried: the unseen lines of phases 31 and 32 (C-31, C-33,
   C-34, C-35); the proposals S5 to S7 and the lane-guard repairs not
   seen on a device (C-22, C-23; the product questions Q-26 to Q-31);
   the keyboard on iOS and Android (C-09, C-10); two defects of Expo
   Go's frame (C-16, C-17); the Spanish leftovers (C-11); the lines of
   phase 28 never seen (C-01 to C-04); seed import on Android (C-18);
   a release build (C-37). Phase 35's review of the flows passed some
   of these lines and records what it saw (docs/phases/phase-35.md,
   p35-0b).
2. The TalkBack repairs. DONE in phase 33 before the opening (p33-25b,
   p33-25d). Left: C-42, C-43, C-44, and the wording questions (C-54;
   Q-33, Q-35 to Q-39).
3. One sheet of the open questions. DONE (p34-3; the sheet is kept
   outside the repository). The register made in phase 35
   (docs/OPEN_ITEMS.md, part 2) carries the questions that are in the
   tracked records.

Part 2, the evidence a mandate feature would need:

4. The deployed contracts matched to source. DONE, further than
   planned: by the framework's own deployment records, Sourcify's
   metadata and every source hash (p34-4), and then by a compilation
   of our own (p34-4b, recorded in "The Chairperson's answers of
   2026-12-26 (second message), and what followed"): the four
   enforcers byte for byte, the DelegationManager in everything but
   its seven immutable values, each decoded and as it must be. The
   deployed code is the published source at commit 2125bb6. Left:
   the CTO did not repeat the build (C-63).
5. What the published audits cover. DONE (p34-4), by reading; it is
   not an audit.
6. The main network, read-only. DONE (p34-4).
7. What the prototype left untried. PARTLY (p34-7a, d56396b): a
   mandate recovered from the chain's logs and ended from a restored
   wallet, and an ending raced against a payment for real, twice; the
   ending stood first both times, and a payment included before an
   ending was not seen. Left: why a refused redemption can need
   several times the gas it uses (C-47); the limits of the live runs
   (C-46); what the entry lists as not tried.
8. A design for the feature, as a document. DONE (p34-8, ed0aba2;
   docs/AGENT_MANDATE_FEATURE.md): a conditional go for Ethereum
   Sepolia only. C-60 is closed by it. Left: the documents it found
   out of date (C-85), and everything its section 15 lists as not
   verified.

Part 3, the documents:

9. The threat model's findings register. DONE (p34-9): continued to
   F-121, with T-100. Left: the rows were written from the records and
   the code was not read again (C-48).
10. docs/MAINNET_READINESS.md and docs/AUDIT_SCOPE.md. NOT STARTED;
    TAKEN OVER BY PHASE 35 (C-49, C-50).
11. The feature table and the leadership page. NOT STARTED; TAKEN OVER
    BY PHASE 35 (C-51).

Part 4, the Chairperson's decisions:

12. Whether a mandate feature is built on test networks in a later
    phase. PUT, NOT ANSWERED (Q-42, with the amendment to decisions D4
    and D8 that the design needs). Until an answer the hold stands
    (H-12).
13. The decisions carried in AGENTS.md. The refusal of the two kinds
    of typed data: ANSWERED, yes, at the opening. The audit firm, its
    budget and scope: NOT ANSWERED (Q-09).

Added at the opening:

14. The app refuses the two kinds of typed data on every dApp
    connection. DONE (p34-14, b300931). Left: not seen on a device,
    and its two sentences are English only (C-45).
15. The forwarding program for a throwaway wallet's bundler. PARTLY
    (p34-15, 3c4abbd): built, and run on stand-ins only. Its first
    start against the real bundler, the smart account in the
    development build, parallel sends seen for real and the iOS
    Simulator wait until after the cleanup (C-61, with C-36, C-19 and
    C-08 behind it). One point of p34-15 had no row and gets one now
    (C-88).
16. The prototype of the mandate. DONE (p34-16a, a1389f7; p34-16b, the
    live pass; p34-16c, 2f79e29 and 26deea9): the whole story ran on
    Ethereum Sepolia and every bound held, with the limits recorded
    (C-46, C-47). The second slice its README describes, Scout buying
    under a mandate, is not built (C-88). The test coins of its
    throwaway accounts were returned and their keys deleted.

Added by the Chairperson's question of 2026-12-26:

17. The pre-commit secret scan's rule on runs of word-list words, and
    the scan's first test suite. DONE (p34-17, cc6ec52). The CTO
    undoes the change if the Chairperson says so (H-19). The scan's
    other rule, on structural lines of the secrets folder's files, is
    unchanged (C-56, Q-19). The scan's speed was taken up by phase 35
    (C-75, closed there).

One finding of the phase on third-party code is kept private by the
Chairperson's decision of 2026-12-26 (H-04; docs/THREAT_MODEL.md, row
F-118); the commits were rebuilt without it before the first push, as
"The commits rebuilt before the push" above records.

Pushing. The phase's first fifteen commits are pushed (up to fc7fb37;
CI succeeded). Its last two commits (ed0aba2, the design document, and
444783e, its record) and this closing status are approved by the same
answer but stand on top of phase 35's commits, which no answer names
(Q-01), so they are local until that question is answered.

Counts. At the first push (fc7fb37): engine 1,566; app 14,364 across 75
suites; repository suites 3,466 across 19. The phase's last code commit
is cc6ec52; the commits after it change documents only.

What the phase delivered, in one paragraph: the app refuses the two
kinds of typed data that would let a dApp install a spending module
behind the user's back; a mandate for an agent, enforced by deployed
contracts, ran whole on Ethereum Sepolia outside the app, was
recovered from the chain by a restored wallet and ended against a
racing payment; the contracts it rests on were matched to published
source by a compilation of our own; a forwarding program for a
throwaway wallet's bundler exists and has run on stand-ins; the
findings register runs to phase 33's findings and this phase's; and a
design says what a mandate feature
in the app would be, what it would cost and under which four
conditions it could be built on one test network.

Questions the phase put to the Chairperson that are not answered:
whether the mandate feature is built (Q-42), and whether phase 35's
commits may be pushed (Q-01, first asked with this phase's first
push).

## The phase 34 running status, moved verbatim from AGENTS.md at the close

PHASE 34's last item of work is delivered: the design of a mandate
feature as a document (docs/AGENT_MANDATE_FEATURE.md, p34-8), whose
conditional go for Ethereum Sepolia is put to the Chairperson (Q-42);
nothing of it is built. Its closing status is still to be written
(docs/phases/phase-34.md); items 10 and 11 are taken up by phase 35;
the forwarder's first real start and parallel sends for real wait
until after the cleanup. Its last code commit is cc6ec52.

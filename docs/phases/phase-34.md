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

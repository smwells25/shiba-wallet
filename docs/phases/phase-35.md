# Phase 35 (proposed): a cleanup of the technical debt, with a review of the user experience

This file is a PROPOSAL. Phase 35 is not open. The CTO wrote it on
2026-12-26 after the Chairperson's message of that day, word for word:

"when we get to phase 35 I think we might want to consider doing some
cleanup... what do you think? I don't recall us ever doing any cleanup
so I think there may be a lot of tech debt... if it is significant I'd
like us to spend one phase only addressing the tech debt and iterate
over additional future phases if necessary if tech debt is significant.
If so, please prepare for the next iterable amongst the additional
enhancements planned for phase 35. A part of addressing this tech debt
is worth performing a UXD review. You are approved to hire a team of UXD
Shibas and an Architect Shiba for this specific UXD review purpose and
also approved to hire a team of Shibas to evaluate and address the tech
debt situation. There is likely to be overlap between these two streams
of work so plan the order of operations accordingly."

The CTO's reading of the message is recorded in docs/phases/phase-34.md
("The Chairperson's message of 2026-12-26 on cleaning up"). One part of
it is not certain and is question 1 at the end of this file.

## Is the debt significant?

Yes. The Chairperson is right that the project has never had a cleanup:
thirty-four phases added features, repairs and records, and none went
back over what was there.

To answer with evidence and not an impression, five agents took a census
on 2026-12-26, one area each, reading only (no change to the repository,
no test run, nothing under the secrets folder, no emulator, no network
request). Every count in their reports comes with the command that
produced it. The reports are working papers in the git-ignored
.local/p35/ (debt-engine.md, debt-app-wallet.md, debt-app-ui.md,
debt-tests-tooling.md, debt-docs-records.md). The CTO has read three of
them in full (the tests and tooling, the app's non-visual code, the
screens and components) and the other two through their authors'
summaries, and has NOT checked the census's counts against the code; the
phase's first step does that for every finding it acts on.

| Area | Size | Verdict | What weighs most |
|---|---|---|---|
| The app's non-visual code (app/src/wallet, config) | 130 files, about 91,700 lines | Heavy, concentrated | One file of 7,099 lines with 249 exports (the smart-account module); two React providers of 1,294 and 1,042 lines; no shared way to ask "was this included?", so ten places read receipts their own way |
| Tests and tooling (app/scripts, scripts/, the runner) | about 120,750 lines of app checks | Heavy | At least 792 checks in 58 of 77 suites assert on the exact TEXT of the app's source, and 607 mutation checks look up exact source fragments; the test harness is copied into every suite (75 copies of one function); a full run takes 384 s, one step at a time |
| Documents and records | about 63,800 lines | Heavy, but cheap to repair | AGENTS.md, loaded at the start of every session, is about two thirds running log; no single list of what is carried open (56 distinct items, some listed in six places, six dropped without being closed); several public documents contradict the code |
| Screens and components | 81 files, about 49,000 lines | Moderate to heavy | Nine screens of 1,400 to 3,600 lines that hold state, wallet calls and layout together; the same pieces built by hand again in each screen (seven identical network badges, eleven label-and-value rows); the theme holds colours only, so every font size and spacing is a number written where it is used |
| The engine (packages/) | about 39,800 lines | Moderate | The EVM package grew one module at a time, each with its own copy of the same helpers; the JSON-RPC transport throws away an error's code and data, so errors are told apart by the wording of their message; about 1,500 English sentences live in the engine and reach Spanish only by exact match |

What the same census found in GOOD order, and proposes to leave alone:
strict TypeScript with no `any` and no suppressed error in the engine or
the app's non-visual code; no static import cycle; one registry of every
storage key; one funnel through which every transaction and every
smart-account operation is sent; the runner's design and the offline
guard's idea; the CI workflow; the engine's tests, cross-checked against
independent libraries; the colour palette and its contrast checks;
navigation; field labelling; next to no TODO or FIXME left behind. The
debt comes from growth without a cleanup, not from carelessness.

## The finding that decides the order

The two streams the Chairperson names, the cleanup and the review of
the user experience, meet in one place, and the census found it from
three sides independently: **the app's checks pin the source text**.
Node cannot draw a React Native screen, so thirty-four phases of checks
assert that a screen's file contains an exact line. The consequences:

- A cleanup that changes no behaviour (a component moved out of a
  screen, a local renamed) turns many checks red for the wrong reason;
  about two thirds of a sample would fail this way. A red check then no
  longer says whether behaviour changed.
- About one check in five of the sample is a "this file does not
  mention X" pin, which stays green when the code moves to another file
  and then checks nothing.
- One fixture pins 3,327 English texts byte for byte as they stood at an
  old commit; a change of wording needs an entry with a reason for each.
  36 strings stay English in Spanish today because a check pins them.

So neither stream can start by changing screens. Whatever the review of
the user experience proposes, and whatever the cleanup restructures,
would be paid for twice in the checks, and some real safety checks
(no key use on a screen, the lock before signing) would be at risk of
being weakened by accident. The checks have to be made to survive a
change of structure FIRST, and every safety pin has to be expressed
again as a check of behaviour, never deleted.

The second meeting point is **where the words live**. Sentences the
user reads are written in the engine (about 1,500), in the app's
non-visual code (523 exported English constants, 159 of them held a
second time in the string table), and in the screens. A review that
rewrites wording before the words have one home would rewrite them
twice; a cleanup that moves the words before the review has said which
ones stay would move them twice. The order below moves the HOME first
(a mechanical change that alters no word), then lets the review change
the words in one place.

## The plan (proposed)

Limits for every step: the limits of phase 31 hold (test networks only;
no hosted component; nothing posted anywhere and nobody outside
contacted). In addition, for this phase:

- NO NEW FEATURE. A change either leaves behaviour as it is or repairs
  a named defect.
- A change that is meant to leave behaviour as it is has to show it:
  the whole offline runner green before and after, in an isolated
  worktree; no check weakened, and every check that pins source text
  either kept or replaced by a check of behaviour that the same
  mutation still fails; a look on the emulator for every screen
  touched.
- Small slices, each reviewed by the CTO before it is committed, as in
  every phase so far.
- The code that holds keys (the key vault in storage.ts) is not
  restructured without a specific defect.
- No dependency is upgraded as part of the cleanup; an upgrade is its
  own decision with its own tests.
- Nothing that past records cite as evidence (the demonstration, the
  prototypes) is removed without the Chairperson (question 2).

**Stage 1, the ground (cleanup; nothing a user sees changes).** Can run
beside stage 2.

1. The census checked: for every finding the phase acts on, the count
   or the claim confirmed in the code first; the "suspected, not
   confirmed" lists of the five reports worked through or struck.
2. The checks made ready for change: one shared helper for what every
   suite copies today (the check function, the in-memory store, the
   mutation loader); every source-text pin classed as wiring or as
   safety, and the safety pins listed; the byte-for-byte pin of old
   English retired in favour of the checks of table consistency and
   placeholders, which stay.
3. The runner: suites in parallel where they share nothing, a way to
   run one suite under the offline guard, the stale claims about run
   time corrected; the secret scan reading files through one process
   instead of one per file (entry p34-17), with tests.
4. Small guards the census found missing: the engine's tests
   type-checked and the engine linted; a compiler option that refuses
   syntax the checks cannot load; the offline guard's uncovered ways of
   reading a file; the live scripts under scripts/testnet given one
   convention (dry by default, one flag), since eight of them send for
   real by default today.
5. The records: AGENTS.md cut back to rules, decisions, holds and the
   current phase, with its running logs moved to where records belong;
   ONE register of what is carried open (the census's list of 56 items
   is its first draft), replacing the lists that are repeated up to six
   times; the documents that contradict the code corrected
   (docs/ARCHITECTURE.md on the adapter interface, pending question 3;
   app/README.md and the root README, which describe the app of phases
   2 and 3; docs/RELEASE.md's status table; docs/PRIVACY.md, which
   does not name the bridging services the app now calls;
   docs/AUDIT_SCOPE.md, docs/MAINNET_READINESS.md and the feature
   table, which phase 34's items 10 and 11 already owe).

**Stage 2, the review of the user experience (finds and proposes;
changes nothing).** A team of four reviewing agents and one architect,
all on Opus, as the Chairperson approved.

6. Reviewer A, the flows: on the Android emulator, with the app as it
   is, the main journeys from start to end (first run and backup in a
   throwaway wallet of the development build, send
   and receive on each chain family, the smart account, sessions and
   recurring payments, a dApp's requests, recovery, settings). One agent
   drives the emulator at a time, so this reviewer works alone on the
   device, under docs/agent-rules/EMULATOR.md and with the real
   wallet's limits. The lines that have never been seen on a device
   (phase 34's item 1) are looked at on the way where a journey passes
   them.
7. Reviewer B, the words: every sentence a user reads, in English and
   in the Spanish drafts, including the error messages (23 functions
   turn an error into a message today) and where each sentence lives.
8. Reviewer C, the look: consistency of type, spacing, components and
   states (loading, empty, error) from the code and from reviewer A's
   screenshots; what a small set of shared sizes and components would
   be.
9. Reviewer D, access: the screen-reader findings carried from phase 33,
   the uneven places the census found (two switches without a name on
   the sheet that approves a dApp's request), touch targets, contrast,
   text size.
10. The architect: reads the five census reports and the four reviews
    and writes ONE ordered plan: the target structure (where words
    live, the shared sizes and components, how a screen's flow is
    separated from its layout, how the largest modules are split);
    which structural repair has to come before which change of the
    user experience; and which screens are not worth restructuring
    as they are because the review proposes to change them anyway.
    The plan names what phase 35 does and what is left for a further
    cleanup phase.

The reviews' proposals for what a user sees come to the Chairperson
with the architect's plan (question 4). Stage 3 does not wait for that
answer where it changes nothing a user sees.

**Stage 3, the structural repairs, in the architect's order.** The
CTO's expectation of that order, from the census (the architect may
change it):

11. The engine's transport keeps an error's code and data and gains the
    typed reads the app now makes by hand (receipt, code, call).
12. One reader for "was this included?" in the app, for a transaction
    and for a smart-account operation, with the ten hand-written
    readers moved to it. This is the cheapest large gain in the census:
    it removes the cause of six defects carried since phase 33 (a
    status that stays "waiting" or "pending" for something that is on
    the chain). Each of those is a visible repair and is seen on the
    emulator where it can be reached.
13. The lane guard and its notice applied in the one function every
    operation is sent through, instead of path by path (one path, the
    guardian recovery's submit, has no guard today; guardians are not
    set up on any wallet).
14. One home for the words (no word changed): the duplicated English
    constants give way to the string table's entries; the engine's
    sentences get identifiers the app can translate; the device prompts
    that are English only go through the table.
15. Shared sizes for type and spacing, and the shared components the
    review names, replacing the hand-built copies.
16. The largest files split along their responsibilities behind the
    same exported names: the smart-account module, the two providers,
    and those of the nine large screens that the architect's plan
    keeps in their present shape.

**Stage 4, the changes to the user experience that the Chairperson
approves**, made on top of stage 3 and each seen on the emulator. How
much of stage 4, and of items 15 and 16, fits in phase 35 is not known
before the architect's plan exists; what does not fit is named there
and becomes the next cleanup phase, as the Chairperson's message
foresees.

## Defects the census found that are not debt

Found by reading; none was tried, and each is confirmed first (item 1).
They are repaired early in the phase, whatever the order of the rest:

- Two switches on the sheet that approves a dApp's request have no
  name for a screen reader (the same switch has one on every other
  screen).
- The direct revocation of a session may wait up to 30 seconds longer
  than its caller asks, because a deadline is not passed on (inferred
  from the code and from a check that takes 31 seconds).
- The account list: a stored record of a newer version is read as "no
  record", and the next change would then write over it (inferred; a
  downgrade or a restored backup would be needed to meet it).
- Nine screen-reader labels on the Bridge, Lend and Staking confirm
  screens stay English in Spanish.
- docs/PRIVACY.md does not mention the bridging services.
- The WebAuthn challenge is encoded by hand-written base64 although a
  library for it (`@scure/base`) is already in the dependency tree.

## What phase 34 still owes, and where it would go

Phase 34 is open. Of its plan: item 8 (the design of a mandate feature,
a document) is next and stays in phase 34; items 10 and 11 (the
documents for leadership and the auditors) are the same work as item 5
above and would move here; item 1 (lines never seen on a device) is
taken up by reviewer A where a journey passes them, and the rest stays
carried; item 15's remainder (the forwarding program's first start, the
smart account in a development build, parallel sends for real) is new
ground, not cleanup, and would wait for the phase after the cleanup.
The CTO proposes to close phase 34 when item 8's document is written.

## What the plan would cost, as far as it can be said now

No money except the Chairperson's credits for the work itself; no run
with an AI model through the project's own API key; no test coins
beyond what a look on the emulator needs. For scale: the census took
five agents and about 1.15 million tokens of their work in all. Stage 2
is five agents again, with reviewer A's emulator passes on top. Stages
1 and 3 are many slices of the size of this project's usual slices,
each with its review; the CTO cannot give an honest figure for them
before item 1 and the architect's plan, and will give one then.

## What the plan does not do

It adds no feature and decides nothing about the agent mandate. It
does not touch a main network. It does not remove the demonstration or
the prototypes, rewrite the history files, or change what a user sees
without the Chairperson having seen the proposal (the repairs of named
defects apart). It does not replace an audit, and it does not replace a
review by a designer who is a person or by a native Spanish reader, who
is on hold.

## Questions the plan raises (put to the Chairperson with the plan)

1. "Please prepare for the next iterable amongst the additional
   enhancements planned for phase 35": the CTO reads this as "phase 35
   is the cleanup alone; the new work that would have been phase 35
   moves to the phase after it; prepare both". Is that the meaning, or
   should the cleanup share phase 35 with new work?
2. The demonstration of an agent's purchase and the personal-agent
   prototypes (about 54,000 lines; a quarter of every test run; cited
   as evidence by phases 30 to 34, and the mandate prototype still in
   use): keep them through the cleanup (the CTO's recommendation,
   until the mandate decision is made), or remove them now?
3. The adapter interface of decision D3: docs/ARCHITECTURE.md
   describes a rich interface that every chain implements; in the code
   it is five methods that nothing implements, and the chains are
   reached through narrower interfaces that are real and in use.
   Correct the document to what exists (the CTO's recommendation for
   this phase, cheap), or build the described layer (new work, a later
   phase)? Requirement 4 is the Chairperson's, so the choice is too.
4. May the structural repairs that change nothing a user sees go ahead
   as soon as the phase opens, with only the proposed changes to the
   user experience coming to the Chairperson first (the CTO's
   recommendation)?

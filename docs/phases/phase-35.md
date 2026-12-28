# Phase 35: a cleanup of the technical debt, with a review of the user experience

PHASE 35 WAS OPEN from 2026-12-26 to 2026-12-28 AND IS CLOSED (its
closing status is the last section but one; "The opening", after the
plan, gives
the Chairperson's answers and what they change in the plan; the entries
follow it). The sections up to the opening are the proposal as the CTO
wrote it on 2026-12-26, before the phase was open, after the
Chairperson's message of that day, word for word:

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
it was not certain and is question 1 of the proposal; the opening
answers it.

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


## The opening (2026-12-26)

The Chairperson answered the plan's questions and three older ones the
same day, word for word except for one sentence, which is described in
brackets:

"1. yeah let's reduce scope of phase 35 to cleanup
2. keep through cleanup
3. let's build the layer later as new work and note such in the
documentation, also evaluate whether we should implement that now since
we're doing tech debt review
4. absolutely, you don't necessarily need to come to be regarding UX
changes... if it is very significant please ask for review but most of
the time I will defer to the Expert UXD Shibas.
5. always try to recover testnet coins unless there is a good reason not
to (tx fees too high would eat up recovered funds, UTXO dust, etc)

[A sentence here says that one finding on third-party code stays
private for now; its words are kept in the private findings file.] you
are approved to push phase 34. Doge may download any solidity compiler
required, there may be other pragma you'll need in the future.

please open and begin phase 35. when complete begin preparing phase 36
as new iteration to follow 35 or whether new functionality can be added.
if new iteration then you're approved to begin phase 36 too!"

("Doge" is the name the Chairperson uses for the CTO.) PHASE 35 IS OPEN
since 2026-12-26. The CTO's reading of each answer, and what it changes
in the plan above:

1. Phase 35 is the cleanup alone. New work waits for the phase after
   the cleanup is done.
2. The demonstration and the prototypes stay through the cleanup. The
   cleanup may still touch them where a shared piece changes under
   them, and must keep their suites green.
3. The adapter layer of decision D3 is built later, as new work, and
   the documentation says so (stage 1, item 5 corrects
   docs/ARCHITECTURE.md accordingly). The Chairperson also asked for an
   evaluation of building it now, during the cleanup; the architect's
   first report gives it, and the CTO puts the result to the
   Chairperson only if it argues for building now.
4. Structural repairs that change nothing a user sees start at once.
   CHANGES TO THE USER EXPERIENCE NO LONGER WAIT FOR THE CHAIRPERSON:
   the team's proposals are made as the reviewers recommend, and only a
   very significant one comes to the Chairperson first. The CTO's
   working meaning of "very significant", given to the reviewers: a
   change to a flow that moves funds or handles keys, the removal or
   renaming of something users rely on, a change of the product's look
   as a whole, or anything that contradicts a recorded decision of the
   Chairperson. Stage 4 of the plan is changed accordingly, and
   question 4 is answered more widely than it was asked.
5. A standing rule from now on, for every phase: when a throwaway test
   account's work is over, its test coins are sent back before its key
   is deleted, unless the fee would eat the amount or what is left is
   dust. Applied the same day to the mandate prototype's two throwaway
   accounts (docs/phases/phase-34.md, "The Chairperson's answers of
   2026-12-26 (second message), and what followed").

The remaining sentences concern phase 34 and are recorded there. The
last one is read as: when phase 35 is complete, the CTO prepares phase
36; if the cleanup needs a further iteration, phase 36 is that iteration
and may begin without a further word; if the cleanup is done, phase 36
would be new functionality, and that plan is put to the Chairperson
before it begins.

**How the phase began.** On 2026-12-26 the CTO started stage 2 and the
checking half of stage 1 together, since neither changes the
repository: four reviewing agents (the flows, on the Android emulator;
the words; the look; access) and the architect on the first part of its
work (the evaluation of the adapter layer, the census's main findings
checked in the code, and a first design for checks that survive a
change of structure). All run on Opus. Their reports go to the
git-ignored .local/p35/. The entries below record what follows.

## Entries

### p35-0 (2026-12-26): the architect's first report, and the reviews of the words, the look and access (no code)

**The adapter layer of decision D3: the evaluation the Chairperson
asked for.** The architect read the code and the document side by side.
What exists: a key provider per chain family in core, registered by
CAIP-2 id; one engine package per family with its own interface; narrow
shared interfaces that are implemented and used (history, prices,
bridges, swap quotes, NFT ownership, token discovery); EVM networks as
data. What docs/ARCHITECTURE.md describes and the code does not have: a
single `ChainAdapter` interface with capabilities that every chain
implements (in the code a five-method stub that nothing uses). The
recommendation, which the CTO takes: DO NOT BUILD THE LAYER DURING THE
CLEANUP. Building it now makes no repair of the cleanup cheaper and
makes two dearer (the transports' typed errors and the split of Send);
it is a new contract, not a cleanup; it cannot be done safely before
the checks are made ready; and its benefit lies in adding a chain
family, which no current plan does. Instead: the documents are
corrected to what exists and name the layer as planned new work, the
unused type is removed, and three rules are followed in the repairs
the phase makes anyway, so that the later layer costs less (the
transports of all three families throw one typed error; the reader for
"was this transaction included?" returns a result that does not depend
on the family; Send's choices by family are gathered in one module).
This agrees with the Chairperson's "later", so nothing is put back to
the Chairperson.

**The census's main findings, checked in the code by the architect.**
Confirmed, several of them wider than the census had them: five
places that each decide alone what a missing receipt means; the
account list overwritten at launch after an unknown version of its
store (inferred from the code, not run); the guardian recovery's
submission outside the lane guard; of thirty source-text checks
sampled, twenty-one would fail wrongly under a harmless restructuring
and six could pass wrongly when the forbidden code moves to another
file; a deadline that none of the four callers of the settlement read
passes on; the offline guard's partial cover of the secrets folder;
the two unnamed switches of the dApp approval sheet; the engine's
transport dropping the node's error code and data; a hand-written
base64 beside the audited library. The architect ran nothing; every
statement is from reading.

**The first design for checks that survive a restructuring,** and the
first three builder slices that follow from it: one shared harness for
the suites; a helper that answers questions about the source by its
structure (functions, calls followed across files, JSX elements and
their attributes) with the switch labels as its first user; and the
seventeen "this text never mentions X" safety checks of six suites
rewritten to follow calls.

**The three reviews that need no device** (each an agent on Opus,
reading the app's strings, styles and components; their reports are in
the git-ignored .local/p35/uxd/). In short:

- The words. The safety habits of the text are strong (what is at
  stake is said before a signature; an unknown outcome is not called a
  failure). The debts: no fixed names for the product's core concepts,
  protocol terms in about 310 entries, about 400 entries longer than
  200 characters, button labels and device-prompt titles without a
  common form. A glossary and a voice guide are proposed.
- The look. No scale for type, spacing or corner radii; the same row,
  badge and notice built many times; Home is fifteen links of equal
  weight, and Receive has no visible control of its own; every notice
  is the same amber box whatever its weight. Tokens and nineteen
  shared components are proposed.
- Access. Two consent switches without a spoken name (repaired in
  p35-2); gaps in the recovery-phrase grid and quiz for a screen
  reader; changes of phase that are not announced (13 of 125 progress
  indicators carry a label); a swap quote that refreshes silently;
  live regions that work on Android only; one badge in the dark theme
  below the contrast the guidelines ask for.

**What the reviewers marked "very significant",** which by the
Chairperson's answer 4 comes to the Chairperson before it is built:
the test-network banner, which says "not real funds" on a screen that
also lists Bitcoin, Dogecoin and Solana on their main networks
(CONFIRMED IN THE CODE BY THE CTO: the banner is built from the
Ethereum network's profile alone, app/src/i18n/banner.ts, and the
app's own Bitcoin send note says so); moving the choice of network out
of Settings, Developer; renaming the Sessions link and the sections of
Settings; Home rebuilt around a few main actions; one margin for every
form screen; a rule for how a failed send is shown; Settings
regrouped; and a native change so that a hardware keyboard cannot
reach the screen behind a request sheet. Everything else the team
proposes is made as proposed and reported afterwards. The fourth
review, of the flows on the Android emulator, was still running when
this entry was written.

### p35-1 (2026-12-26): one shared harness for the app's check scripts (stage 1, item 2; commit 5207f80)

The census counted 75 copies of the same check function (TST-3). A
builder (Opus) added app/scripts/harness.mjs and moved onto it the 53
suites whose copy was byte for byte the same, found by hashing each
suite's function. The harness exports `check` with its counters as
live bindings, so a suite reads `passed` and `failed` as it read its
own variables and keeps its own closing line; `createSuite`, `errOf`,
`checkRejects`, `memoryStore` and `mutantLoader` come with it. Seven
suites took the shared store and three the shared mutant loader.
app/.gitignore now ignores the scratch folders of mutation checks,
which a stopped run had left as untracked files (TST-13; seen for real
in this phase's preparation).

**Checks.** A new suite, check-harness (58 checks): the output of check
compared line for line and stream for stream with a verbatim copy of
the old function over 396 calls; the live counters, the closing line
and the exit codes in child processes; 22 broken copies of the harness,
each caught, after a control with an unchanged copy (the control
mattered: without it a difference between a real path and a symbolic
link in the temporary folder had made every broken copy look caught).
The builder compared every step's output of the whole runner before
and after: the same lines, one count of text files apart.

**The CTO's review.** Every line removed from or added to the existing
suites listed and read: 53 copies of the block gone, 53 imports added,
the local stores and loaders replaced. Four mutations planted by hand
in the harness, each caught. The whole runner: see p35-2.

**Left:** 22 suites whose check function differs (seven only in the
stream a failure goes to), and the stores and loaders that differ in
behaviour. The architect's design and the code disagreed in three
small places (the stream of a failure line among them); the builder
followed the code.

### p35-2 (2026-12-26): checks can ask about the source by its structure; the two unnamed switches of the dApp approval sheet named (stage 1, item 2, and the defect UI-7; commit 2f25d9e)

**The helper.** app/scripts/source-query.mjs parses the app's sources
with the TypeScript compiler API of the app's own installed TypeScript
and answers: the functions a file defines; the calls inside a
function, in order; what a function can reach through calls and
through functions passed on, across files, with the path by which each
name was first reached; the JSX elements of a tag with their
attributes. It can run over sources in memory, or over the real tree
with some files replaced, so a check is tried against a mutated tree
without a file being written. It has no type checker: a call through a
parameter, a hook result or a class instance is recorded and not
followed. Its suite, check-source-query (65 checks), works on fixtures
in memory and catches 22 broken copies of the helper.

**The repair.** The switch "Send anyway (I understand it will probably
fail)" and the switch that acknowledges an identity risk, both on the
dApp approval sheet, had no accessibility label: a screen reader
announced two consent switches without saying what they consent to
(found by the census, confirmed by the architect and by the review of
access as its first finding). Each now carries the sentence shown
beside it, from the string table, in both languages. No new sentence
was needed.

**The check that keeps it repaired.** check-sheet-a11y (65 to 77
checks) now asks, by structure, that every Switch under app/src (35 in
15 files) has a spoken name and the app's colours, that no file
imports Switch under another name, and that the two switches of the
sheet are named with the very sentence drawn beside them.

**The CTO's review.** The helper read whole. The label stripped from
the first switch of each of the 15 files in turn, through an overlay:
15 of 15 reported. A GAP FOUND AND CLOSED: a label written as
undefined, null or a string of spaces passed the builder's rule; the
rule now refuses them, with a check that fails on the old rule. A
limit noted for the slices that follow: a check that says "X cannot be
reached" is only as strong as what the helper could follow, so slice
p35-3 is asked to make the helper list what it did not follow and to
have each such check pin that list.

**Runner.** On slices p35-1 and p35-2 together: ALL GREEN, engine
1,566; app 14,499 across 77 suites (14,364 plus 58, 65 and 12);
repository suites as before. Repeated on the pushed tip with the two
documents slices: the same, repository suites 3,466 across 19.

**Not done:** the two labels have not been heard with TalkBack; the
emulator was in use by the review of the flows.

### p35-D3 (2026-12-26): decision D3 written as the code is; the unused ChainAdapter type removed (stage 1, item 5; commit 84b1a2c)

By the Chairperson's answer 3 and the architect's evaluation (p35-0).
docs/ARCHITECTURE.md's section 4 now describes what exists and, as
section 4.4, the common adapter layer as planned new work; decision D3
is replaced and marked as revised; the root README, docs/AUDIT_SCOPE.md
(which had the registry keyed by SLIP-44; it is keyed by CAIP-2 chain
id), the feature table's row 28 and the D3 line of AGENTS.md follow.
The five-method `ChainAdapter` interface is removed from
packages/core with its re-export: a type that nothing in the
repository implemented or imported.

The builder (Opus) checked the architect's replacement text against
the code sentence by sentence and corrected it in eight places (three
UTXO key providers come from the shared constructor, not two; only
bridges have a registry of providers; passkey signers exist already;
core does not own the transaction pipeline; the three preparatory
repairs are recommended, not done; and others). Listed and left: the
package descriptions of chains-utxo and chains-solana and two comments
in chains-evm that still say "adapter"; three other statements of the
architecture document the builder doubts ("every cross-layer
dependency is an interface", an engine-level feature-flag service,
"feature packages depend on core").

### p35-docs (2026-12-26): the public documents that no longer matched the repository, the privacy notice first (stage 1, item 5; commit 5a214e6)

**docs/PRIVACY.md.** Section 2, which tells a user which outside
services receive what, was brought up to date against the code and is
marked with the commit and the date; the rest of the notice was not
reviewed again. The census had found the bridging services missing.
THE BUILDER FOUND MORE: the default providers of the five Ethereum
test networks, of Bitcoin signet and of Solana devnet; networks a user
adds; price history for the profit-and-loss panel, whose start date
tells the price service roughly when the user's oldest transfer
happened; the in-app browser; and that, while the Bridge screen
follows a transfer, the other network is read through the built-in
providers even if the user replaced them. ONE SENTENCE WAS WRONG: the
notice said images of spam NFTs are not loaded; in the code the
indexer's own copies are tried first for every NFT, and for one
flagged as spam only those are loaded. The builder lists every outside
host the code can contact with the file and line that shows it; all
are now named.

**The others.** docs/STORE_LISTING.md no longer says the app has no
web browser. app/README.md no longer describes the app of phases 2 to
4. The root README lists what has been proven on live networks since
and the folders added since. docs/RELEASE.md, docs/BITCOIN_ASSETS.md,
docs/DEMO.md and one line of the feature table lose status notes that
had been overtaken.

**The CTO's review.** Checked again in the code: every host of the new
rows (the five test networks' defaults, signet, devnet, LayerZero
Scan, Circle's attestation service, the two browser sites); the
15-second tracking; the web view's settings and what the library keeps
on each platform; the order of NFT image candidates and the spam rule;
the refusal of an off-chain ENS lookup; the 365-day window of the
price history. All as written. One correction: the notice cited a
commit hash of the history as it was before the rebuild of phase 34;
it now cites the pushed commit, at which the app's code is the same.

**Not checked by anyone:** anything at run time or on the wire; the
sections of the notice after section 2. Not part of this slice:
AGENTS.md's slimming, the single register of carried-open items, and
the refresh of docs/MAINNET_READINESS.md, docs/AUDIT_SCOPE.md and the
feature table.

### p35-3 (2026-12-26): checks that say "this code never reaches X" follow calls across files (stage 1, item 2; commit 5452b9d)

**The fault repaired.** Seventeen checks in six suites said that a
piece of source text does not mention a name (the phrase reader, the
device check, the secure store, console logging). Such a check keeps
passing when the forbidden call is moved into a helper file, which is
what stage 3 will do with code. The architect's design (part c of the
first report) asked for checks that follow calls instead.

**What was built.** app/scripts/source-query.mjs: `reach` and
`reachModule` now also return every call and reference they recorded
and could not follow (a value from a hook, a parameter, a package, a
method of an object the helper cannot type), with the place and the
reason. `cannotHide` is one shared rule for the places a check may
leave out of that list: a package (unless the check keeps it, as the
engine packages are kept where the forbidden thing is a network
request), an ECMAScript built-in global (never `console` or `fetch`),
the setter of React's `useState` or `useReducer`, and a method call
whose method name no app source defines. `reachCheckRows` turns one
rule into its rows: nothing forbidden is reachable; the places not
followed are exactly those listed for the check in the new
app/scripts/fixtures/blind-spots.json (a new place fails the check and
asks a person to read it; a listed place that has gone fails it until
it is struck); four mutants that move the forbidden call into a new
file are each caught. For rules better stated over the whole tree
there are `importClosure`, `dynamicLoads`, `namesIn`, `usesOf` and
`scriptsNotScanned`.

**The rules restated.** check-key-import 321 to 368 checks,
check-storage 269 to 288, check-watch-only 192 to 219, check-dca 187
to 203, check-recurring 226 to 231, check-inbox 115 to 121;
check-source-query 65 to 136. Six text pins were replaced by the
stronger form; the others stay beside the new checks because they
also say something positive. Two rules became scans of every source
file: expo-secure-store is loaded at run time by WalletContext.tsx
alone, which only hands it to the storage seam; and the names of the
imported-key entries, and every string that starts with the key root,
are spelled in store-keys.ts alone.

**Three rules do not hold as written once calls are followed.** The
builder stopped on each, as briefed, and the app was not changed. The
CTO read each path in the code; in each the name reached is not what
the rule was written against, so nothing is wrong in the app and the
three text pins stay until the rules are stated exactly (p35-3b):

- removing a watch-only account reaches `importedKeyVault.list`
  (through `remainingEvmAddresses`), which reads the public record of
  imported accounts and prompts for nothing;
- the WalletConnect context reaches `importedKeyVault.read` through
  the wallet's `signWith`, which is how an account with an imported
  key signs (decision D9);
- the Import key screen reaches AsyncStorage through the wallet's
  `importPrivateKey` and `loadAccounts`, which is the public account
  list.

**The CTO's review.** The whole offline runner on the patch over
eaab4ff: ALL GREEN, engine 1,566, app 14,690 across 77 suites,
repository suites 3,466 across 19. Four mutations planted in the real
tree: a log call moved into a new helper file, a forbidden function
imported under another name and passed on, and a device check moved
into a helper were each caught, with the path by which the name was
reached. THE FOURTH WAS NOT CAUGHT: a call written as
`(globalThis as any).ctoGate?.ask()` is left out by the rule for
methods no app source defines. The old text pins did not see it
either; the rule is narrowed in p35-3b.

**Limits.** The 308 entries of the blind-spot lists were read by the
builder when the lists were written; an entry is a place the check
cannot see into, not a proof that nothing is there. The largest group
is what a screen takes from the wallet context (`useWallet`), which
the helper does not follow; the builder followed each by hand once.
The helper has no type checker. Not converted: the negative pins of
check-recurring (three), check-dca (one), check-inbox (one) and
check-key-import (one) that the builder listed. No file under app/src
changed.

### p35-rec (2026-12-26): one register of what is open, the devices' state in a file of its own, and AGENTS.md cut back (stage 1, item 5)

**The debt.** AGENTS.md is read at the start of every task. About two
thirds of it had become a running log: six blocks of questions put and
answered, three lists of carried-open work that repeated the closing
statuses, the emulator's history pass by pass, a ledger of test coins.
The census counted 56 open items listed in up to six places each, and
six that had been listed once and then silently left out.

**What was built** (a builder on Opus, in a worktree; no code and no
check changes).

- docs/OPEN_ITEMS.md, the one register. Part 1, the work carried open:
  C-01 to C-76, each with a stable id, the phase it arose in, where its
  fullest record is, what it needs (a device, a live run, an outside
  decision, only work) and its status, with a table of the items that
  earlier lists carried and that are closed. Part 2, the questions that
  wait for the Chairperson: Q-01 to Q-42. Part 3, the Chairperson's
  holds and standing answers: H-01 to H-22, each with its date and the
  place where its words are recorded. The head says how the register is
  kept: an item is added when a record leaves it open, its row is
  changed when a record closes it, a closing status cites ids, and
  nothing is listed anywhere else.
- docs/DEVICE_STATE.md: the emulator's wallets and accounts, the
  simulators, which Metro serves from which worktree, the development
  build and its throwaway wallet, and the test accounts' coins; the
  state as last recorded first, the history after.
- AGENTS.md, from 45,074 characters to about 19,900. It keeps the
  objective, the toolchain, the layout (brought up to date), the
  decisions, every standing rule word for word, the read-first table
  with two new rows, and then three short blocks: the holds that
  constrain action, the safety facts, and the current phase, which is
  now rewritten at each update and not appended to. The aim of 17,000
  characters was not reached, because no rule was cut for it.
- A paragraph in AGENTS.md and the headers of docs/HISTORY.md and
  docs/HISTORY-phases-13-27.md say how an older citation of the form
  "AGENTS.md, phase N" is resolved; the citations themselves are not
  rewritten (C-76).

**The proof that nothing was lost.** The builder's report maps every
paragraph and list item of the old AGENTS.md to where it is now (kept,
moved to a file and heading, or merged into a register row); the only
drops are duplicates of text that stays in a phase record. A script
extracted every address, commit hash, pass id, date and amount with a
unit from the old file: 131 distinct, all 131 present in the three
files afterwards. The six items the census found silently dropped are
rows (C-05, C-06, C-13, C-15, C-39, C-40). Where two records disagreed
(six places, listed in the builder's report), the phase record was
followed and the row says so.

**The CTO's review.** Read whole: the new AGENTS.md and
docs/DEVICE_STATE.md. Sampled against the phase records, all as
written: the rows C-06, C-15, C-39, the hold H-20, and four facts of
the device-state file that the old AGENTS.md did not carry (what the
watch-only account watches, the names of the two multisigs, the block
of the last balance read, the mock company's test USDC). Each of the
42 hash-like strings in the three files is a commit of this repository
or one of two commits of MetaMask's framework, and none is in the
rewrite map of 2026-11-03. Three changes by the CTO: the push hold says
that phase 34 is pushed; "both ENS names expired" became "were
registered until", since nobody has read the registry since; and the
three rule files under docs/agent-rules/ now point at the two new
files. The whole offline runner on the resulting tree: green, counts
unchanged (engine 1,566; app 14,690 across 77 suites; repository
suites 3,466 across 19).

**Not verified.** Nothing in docs/DEVICE_STATE.md was observed afresh:
every fact is copied from a record, and the review of the flows has
driven the emulator since the last recorded pass. Of the register's
rows only C-05 was confirmed in the code when the register was made;
the others were checked against the phase records. The recommendations
that exist only in the git-ignored sheet of open questions are not in
the register, whose rows say "None recorded" there.

### p35-0b (2026-12-26): the review of the flows on the emulator, and the architect's plan for stages 3 and 4 (stage 2, items 6 and 10; no code)

**The review of the flows** (reviewer A, an agent on Opus, alone on the
Android emulator; the report and 121 screenshots are in the
git-ignored .local/p35/uxd/, with every URL, long hex run, long
address and QR code greyed out). The app looked at was Expo Go served
at 7e36fab, a little older than main. Nineteen findings, FLOW-1 to
FLOW-19. The ten the reviewer puts first:

1. Home never shows the smart account's address, balance or tokens; it
   appears only as a switch on each money screen, under three names.
2. The test-network banner says "not real funds" while Bitcoin,
   Dogecoin and Solana are on their main networks (seen on the device;
   confirmed in the code in p35-0).
3. Home's Ethereum card is fifteen text links of equal weight, without
   a Receive link; the Inbox is at the very bottom.
4. Settings is one scroll of about 45 screen heights, with the choice
   of network under "Developer", just above the Danger zone.
5. The confirm screens are long and each ordered differently; the
   Bridge review is about ten screen heights, with amounts to 18
   decimals.
6. The Send forms open with explanations, not fields, and never show
   the balance available.
7. Wiping the wallet asks for no device check (read in the code; see
   below).
8. On the Sessions grant form the Android Back key went to Home and
   the form was lost; inferred for Send, Staking and Bridge.
9. A tap on an Activity row leaves the app for a block explorer; one
   transaction is drawn as two cards; a smart-account row shows the
   fee as its amount.
10. The session form asks for a raw function selector; revoked
    subscriptions stay listed.

Not reached by the reviewer: the first run and the backup (reviewed
from the code, since they cannot be walked without losing the real
wallet), Lend, a change of network, Swap's quote (no key for the
quoting service is configured), Dogecoin and Solana Send, the dApp
browser beyond its list, the Bridge quote's 60-second sentence (not
seen after 65 seconds), the dark theme, Spanish, TalkBack, iOS and a
release build. The Mac ran the whole runner during the pass, so none
of the slowness seen is a finding. The device as left is in
docs/DEVICE_STATE.md.

**The architect's plan** (the same architect, resumed; the git-ignored
.local/p35/architect-part2.md). Its first page merges the eighteen
proposals that the four reviews mark very significant into ten
decisions for the Chairperson (docs/OPEN_ITEMS.md, Q-02):

1. A device check before the final "Wipe wallet". CONFIRMED IN THE
   CODE by the architect and again by the CTO: the wipe in Settings
   shows a dialog that offers to export the recovery records and two
   confirmations, and nothing on that path asks for the fingerprint,
   a PIN or a passphrase, while revealing the phrase and removing a
   network do ask. Small. The architect's conditions: the prompt looks
   the same in both wallets of the duress design, and it must not shut
   out a user whose protected storage is broken. A completed wipe is
   tried only on a throwaway wallet. Recommended for phase 35.
2. The test-network banner: now, a banner that names its scope and a
   mark on each card that is on a main network (small; the architect
   reads it as the repair of a false sentence, the reviewers as very
   significant, so it is put to the Chairperson); later, one test mode
   that moves every chain together (phase 36; it touches the Dogecoin
   demonstration).
3. Home rebuilt around its main actions, after a mock-up (phase 36).
4. Settings as an index of sub-screens, "Developer" renamed
   "Networks", one name for sessions (phase 35 if approved in time).
5. One layout for every screen that confirms moving money, and a
   failed send shown in place (large; phase 36).
6. The smart account on Home and one "Pay from" choice in every money
   flow (large; phase 36, after 3 and 5).
7. The first run and the backup (phase 36, after a mock-up).
8. Templates for session grants: new functionality, to the Chairperson
   first.
9. One side margin of 16 dp on every screen (small once the shared
   screen component exists).
10. A native module so that a hardware keyboard cannot reach the
    screen behind a request sheet: new work, phase 36 or later.

The architect adds one that the reviewers did not mark: the proposal
of five status words everywhere would rewrite the line that tells a
user whether money moved and whether to send again, and would replace
"refused", which the Chairperson decided on 2026-12-26 stays.

**The order: twenty slices**, about 270 hours of a builder plus about
40 for the small proposals that need no decision (the architect's
judgement, not a measurement): (1) the byte-for-byte fixture of old
English retired, its files kept; (2) the engine's transport keeps an
error's code and data and gains typed reads; (3) a home for shared
components and the shared sizes; (4) what the checking helper still
lacks; (5) and (6) one reader for "was this included?", for a
transaction and for a smart-account operation; (7) the submission
funnel split out of aa.ts; (8) the lane guard in that funnel; (9) the
rest of aa.ts's split; (10) the wallet layer's words in one home;
(11) the device prompts through the string table; (12) decisions 1
and 2 when approved; (13) to (16) the shared components; (17)
Settings split into section components with nothing visible changed;
(18) Home's and Send's checks converted; (19) Swap's flow separated
from its layout; (20) the WalletConnect provider's rendering moved
out. Changed from the plan's expectation: the fixture goes first,
because every move of a sentence fails against it; the funnel is
split out before the guard moves into it; the components run beside
the wallet work from the start; the engine's sentences and the wallet
provider's split move to phase 36. Home, Send's confirm, the grant
form, the first-run screens and the dApp approval sheet are not split,
because a redesign would rebuild them; their checks are converted
first.

**The CTO's reading.** The plan is taken as the order of work. Slices
2, 3 and 4 were started on 2026-12-26; slice 1 follows the account
list's repair, which touches the same fixture. Nothing of the ten
decisions is made before the Chairperson answers, the banner included.

**Not settled by the architect:** whether the wipe's prompt should be
the app's usual gate, which first tries to open the phrase, or the
plain system prompt; whether a swap quote can be had on Sepolia for
slice 19's look on the emulator; whether routing the device prompts
through the table counts as touching the key vault; whether a test
renderer as a development dependency counts as a dependency upgrade.
The split of aa.ts was placed at its section headers without each
function being checked.

### p35-def (2026-12-26): three early defect repairs (commits 15f5cbe, f75c7fa, eba6d83); the fourth is in p35-def-b

One builder on Opus, four stacked patches, each defect confirmed in
the code first. The whole offline runner on the three committed here
together with p35-3b: ALL GREEN (engine 1,570; app 14,926 across 77
suites; repository suites 3,466 across 19).

**a, the deadline that was not passed on (15f5cbe; C-70).** The read
at the including block waits up to 30 seconds for a node that is
behind, and its four callers passed only their poll interval, so a
direct revocation that the Sessions screen gives 60 seconds could take
about 90. The read takes the caller's deadline and waits until the
earlier of the two; the four finalizers each measure one deadline from
their start. Checks on a stand-in node that stays behind, for each
caller, each with a mutant; check-direct-revoke fell from about 33 to
about 7 seconds. The CTO's mutations: the read ignoring the deadline
fails all three suites; a deadline measured after the receipt wait is
not told apart (C-79). Not seen on a device.

**c, nine spoken labels (f75c7fa; C-72).** The "From account" and
"Owner account (signs)" rows of the Bridge, Staking and Lend confirm
screens are built from existing string-table entries; English is word
for word as before, Spanish is now spoken in Spanish. A rule over the
whole app, asked by structure, finds no spoken attribute with text
outside the table; on the old source it finds exactly the nine. The
CTO's mutations: a site put back is caught; English held in a variable
is not seen (C-79). Not heard with TalkBack (C-78).

**d, the WebAuthn challenge's base64 (eba6d83; C-73).** The
hand-written encoder gives way to `base64urlnopad` of `@scure/base`,
already installed at 2.4.0 and declared by the other three engine
packages; chains-evm declares it too, and each lock file gains that
one line. Nothing was fetched and no version moved. Four new tests
keep the old encoder as the reference; the output is identical.

**b, the account list after an unreadable record (C-71): NOT
COMMITTED YET.** As built, a stored list that this version cannot
read (an unknown version, text that is not JSON, no array of
accounts, a failed read) is never written over: the nine changes a
user can ask for are refused with a sentence, and the two functions
that reconcile the list at launch save nothing. The CTO's review found
the repair incomplete as a flow: a user whose list is damaged could
no longer switch accounts and had no way out short of wiping the
wallet, where before they lost names silently but could go on. The
builder was sent back to add what the contacts, sessions and
guardian-record stores already have, a notice and a "Reset account
list" action with a confirmation. Importing or removing a key while
the list is unreadable is left as it is, and pinned by checks, since a
change there would be a change to a flow that handles keys.

**A departure from the rules, without effect.** The builder made one
scratch commit in its own worktree with the hook bypassed, after
running the scan by hand. No such commit reaches main: every patch is
applied and committed here with the hook running. The builder was
told, and the standing brief for stage 3 now says so.

### p35-3b (2026-12-26): the checks that follow calls resolve what a screen takes from a React context; three rules stated exactly; the files that load each key-touching package pinned (stage 1, item 2; commit 770c876)

**What was built** (one builder on Opus; no file under app/src
changes).

- *Contexts.* A name that a component takes from a hook is resolved to
  the provider's function when that needs no guessing: the hook
  returns `useContext(C)`; `C` is a top-level const made by
  `createContext`, not exported, used only as that argument and as one
  `C.Provider`; the provider's value is an object literal (also
  through a const or one `useMemo`) without a spread; the object has
  exactly one property of that name. The wallet, WalletConnect,
  preferences and lock contexts fit. Everything else stays a place not
  followed, with its reason: an exported context, two providers, a
  spread, a destructuring default, a hook that does more than return
  the context (`useI18n` is one).
- *The helper's two gaps.* A call rooted at the global object is
  always kept in the list of places not followed; "a member name no
  app source defines" now counts property assignments, object-literal
  keys, class members and destructuring defaults.
- *Boundaries.* A rule can stop at a named function, and a second row
  shows that the boundary is not vacuous: without it a forbidden name
  is reached, and only through it.
- *Packages.* `packageLoadRows` pins the exact set of files that load
  a package at run time, with five mutants (an import, a renamed one,
  a re-export, `import()`, `require()`).

**The three rules of p35-3, stated exactly.** Removing a watch-only
account reaches nothing that reads a secret and no device check; it
may read the list of imported accounts, which the builder read in
storage.ts: slots, addresses and dates, no key material, no prompt.
WalletConnect code never imports a key and never names the
imported-key vault, up to the wallet's `signWith`. The Import key
screen logs nothing anywhere and touches no AsyncStorage up to the
wallet's `importPrivateKey`.

**An observation by the builder, confirmed by the CTO in the code.**
The device check that precedes a signature (`requireLocalAuth`, then
the vault's `openPhraseForApproval`) opens the protected imported key
that the signature will use and holds it for that one signing call.
So the WalletConnect context does reach the imported-key store by a
path that none of the rule's forbidden names covers. This is the
design (one prompt per operation, as for the phrase), not a defect;
the suite's comment now says what the rule does not cover.

**The sets of files that load each package**, pinned as found:
expo-secure-store by WalletContext.tsx; expo-local-authentication by
biometric.ts; the AsyncStorage package by store-keys.ts;
react-native-passkeys by passkey-native.ts; @reown/walletkit by
walletconnect.ts; expo-file-system by three components; expo-clipboard
by nine files, without a wrapper, although it carries a revealed
imported key (C-77).

**Counts.** check-source-query 136 to 211 (now on the shared harness,
its output otherwise unchanged); check-key-import 368 to 401;
check-storage 288 to 302; check-watch-only 219 to 229; check-dca 203
to 220; check-recurring 231 to 257; check-inbox 121 to 133;
check-storage-seam 101 to 108; check-passkeys 180 to 187;
check-records-backup 147 to 154; check-wc 472 to 479. Four old text
pins were replaced by the stronger check; five stay beside it. The
blind-spot lists grew from 308 to 923 entries: ten new rules each
list what they cannot follow, and resolving the context opens the
wallet's own code to them. The builder read each added entry at its
source line and grouped them (built-in methods of maps, sets and byte
arrays; error classes; the vault's own methods; parameters; instances
held in state or refs; values chosen at run time; the translation
hook's functions; the two deliberate boundaries).

**The CTO's review.** Read: the function that decides whether a
context may be resolved, and the approval gate in storage.ts. Four
mutations in the real tree, all caught: a vault call put inside a
wallet-context function that WalletConnect reaches only through
`useWallet` (reported with the path through the context, and as a
breach of the boundary row); a device check hidden in a new file and
called from `removeWatchOnly`; the call through `globalThis` that
p35-3 did not see; a second file that loads
expo-local-authentication. The tool that reports new and vanished
list entries after a change is kept in the git-ignored
.local/p35/tools/.

**Limits.** An entry of a blind-spot list is a place the check cannot
see into, not a proof that nothing is there; the classes of entries
that are parameters, instances and run-time choices were judged by
reading, not followed (C-79). The helper has no type checker. The
other contexts were judged to fit by reading; only the wallet context
is exercised by a rule on the real tree. Nothing ran on a device.

### p35-def-b (2026-12-26): the account list's repair, with its way out (C-71; commit 32ebe4f)

This completes p35-def, part b. One builder on Opus (the same as for
parts a to d), then the CTO's review and two changes of the CTO's own.
The whole offline runner on the tree: ALL GREEN (engine 1,570; app
15,029 across 77 suites; repository suites 3,466 across 19).

**What is committed.** A stored account list that this version cannot
read (an unknown version, text that is not JSON, no array of accounts,
or a storage read that failed) loads as the first account, marked
unreadable, and nothing saves over the record: the nine changes a user
can ask for are refused with a sentence, and the two functions that
reconcile the list at launch return without saving. While the mark is
set, Settings → Accounts shows a warning (what is shown, what a reset
loses and keeps, and that updating the app is the other way out when a
newer version wrote the record) and a destructive "Reset account list"
button with one confirmation, as the contacts, sessions and
guardian-record stores already have. The reset reads the record again,
leaves a readable one alone, and then loads the list as launch loads
it, so imported keys and multisigs are listed again. No key is touched
and no device prompt is added. Importing or removing a key while the
list is unreadable is left as it was and pinned by checks, since a
change there would be a change to a flow that handles keys.

**The CTO's two changes.**
- As built, the reset also went ahead when the storage READ itself
  failed, because the reader counts a failed read as unreadable. A
  failed read says nothing about the record, which may be intact, so
  the reset now refuses in that case with a sentence of its own ("…
  could not be read from the storage of this phone just now, so it was
  not reset …"), and nothing is removed or written. The loaded list is
  still marked unreadable after a failed read, so nothing is saved
  over the record either.
- Two statements of the wallet's state provider were not held by any
  check, which two of the CTO's ten mutations showed: that a refresh
  after a change to the multisig store starts from the list in memory
  while both lists carry the mark (otherwise imported keys drop out of
  the list until the next launch), and that the reset replaces the rows
  of imported, watch-only and multisig accounts. Both are now pinned as
  written, each with two mutants. The other eight mutations were caught
  as built (the button outside its condition, either reconcile function
  saving, the mark not reaching the screen, the reset not committing
  the reloaded list, a change not refused, an unreadable record read as
  the default list, the confirmation skipped).

**Counts.** check-accounts 121 → 217; check-i18n 475 → 482. Eleven new
string-table entries, each with a Spanish draft that no native speaker
has read (the hold on a native reviewer stands).

**A change to the user experience, made without asking first** (the
rule of 2026-12-26): a warning and a reset button that appear only in
a state no wallet is known to be in. The CTO judged it not very
significant: it moves no funds, handles no key, and removes nothing a
user relies on; without it the repair would have left such a user
unable to change the list at all. It is reported to the Chairperson
with this entry.

**Not verified.** Nothing was seen on a device. The provider's reset
action, the launch loader that moved to module level and the refresh
are pinned by call order and by text, not executed by any check; the
launch path has to be seen once on the emulator (the account list
loads as before). The unreadable state itself cannot be reached on the
emulator's real wallet without damaging its stored list, which is not
done; it can be seen only on a throwaway wallet. The warning is about
110 words long and has not been read on a small screen.

### p35-tool (2026-12-26): the secret scan reads in one process, the offline guard hides the secrets folder from every call, the runner runs one suite by name (stage 1, items 3 and 4; commits cba2bae, a74a7ae, 21d1c39)

One builder on Opus, three stacked patches, then the CTO's review:
both safety tools read in full, the old and new scanner compared, and
sixteen mutations of the CTO's own. The whole offline runner on the
three together with slice 2 of stage 3: ALL GREEN (engine 1,636; app
15,029 across 77 suites; repository suites 3,656 across 21).

**a, the secret scan (cba2bae; C-75).** A scan of a tree or of the
staged change started one `git show` per file. It now lists the files
with their object ids and reads them through one `git cat-file
--batch`. No rule changed. The read fails closed: each answer is
checked against what was asked, and anything else stops the scan with
exit code 2 before any summary. The CTO compared the old and the new
scanner on two whole trees in the main checkout: the same output and
exit code, about 35 seconds before and under 3 seconds after.
check-secret-scan 26 → 43, with a stand-in git that damages the batch
in ten ways. The CTO's five mutations (contents given to the wrong
file, the answering object not compared, extra output accepted, a
failed batch read as empty files, staged mode reading the disk) were
all caught.

**b, the offline guard (a74a7ae).** The guard hid the secrets folder
from readFile and from module loading only. Against the old guard the
new suite finds 93 ways through, among them listing, stat, streams, a
symbolic link, watching, copying, and a worker thread, which read the
content of a stand-in file. A path is now hidden when it passes through
a directory of that name, judged by its text and by its real place on
disk; every path-taking function of node:fs refuses it as it refuses a
missing path; listings, watch events and copies leave it out; worker
threads load the guard. New suite check-offline-guard, 137 checks on a
stand-in folder. The CTO's six mutations: five caught; removing the
copy filter alone is not caught because the listing filter already
keeps the folder out of a copy on this Node version, and removing both
is caught.

What the guard still does not cover is written in its header and is
register row C-81: programs other than Node that a suite starts, a
Node child started with NODE_OPTIONS removed, Node's internal
bindings, functions a module kept before the guard loaded, and a
recursive removal of a PARENT directory, which would delete the
folder. The builder's proposal for the first two (running guarded
steps under the operating system's sandbox) is not built and not
tested.

**c, the runner (21d1c39).** `npm test -- --suite <name>` builds the
engine and runs one named suite under the same guard, which gives the
main checkout a guarded way to run a single suite. `--jobs <n>` runs
several steps at a time with the same printed result; the default
stays 1. A new table RUN_ALONE in scripts/ci/suites.mjs names the
steps that run by themselves afterwards: the engine's tests (one of
them does seconds of CPU work against a five-second limit and failed
twice in five runs with four jobs) and three suites that read
untracked files or take free ports. New suite check-run, 36 checks.
The CTO's five mutations found one gap: a repository suite named by
--suite could run WITHOUT the guard and no check noticed, because only
an app suite was tried; the CTO added the missing check, and both
mutations (app and repository) are now caught. The builder measured a
whole run at about five minutes with four jobs against about eight
with one, on this machine, with other runners beside it.

**Not verified.** None of the three has run on Linux, which is what CI
uses (ubuntu, Node 24): the guard's suite uses symbolic links, watching
and worker threads, and the runner's suite depends on timing. The
first CI run of these commits will be the first test of that (C-81).
The whole runner was then run once in the MAIN checkout, where a real
secrets folder exists, on fe18288 (after slices 3 and 4): ALL GREEN
with the same counts as in a worktree (engine 1,636; app 15,193 across
78 suites; repository suites 3,656 across 21); the guard reported
hiding the folder in five steps (check-doge, check-indexer,
check-agent-measure, check-bundler-forwarder and check-secret-scan).

### p35-s2 (2026-12-26): the EVM transport keeps the node's error; typed reads (stage 3, slice 2; commit c99896a)

One builder on Opus; the CTO read the change and planted eight
mutations, all caught. Engine 1,570 → 1,636 (66 new tests); the app's
and the repository's counts unchanged.

httpTransport now throws a JsonRpcRequestError carrying the method,
the HTTP status and the node's error object (code, message, data); the
message is byte for byte what it was, and `name` stays 'Error'.
NodeClient gains blockNumber, getCode, call and getTransactionReceipt,
strict about the shape of an answer. Nothing reads the new fields or
calls the new reads yet.

**A departure from the architect's wording, accepted by the CTO.** The
plan said the error carries `code` and `data`. The builder found that
own properties of those names would change behaviour: the simulation's
revert reader, the ENS revert reader, the lending error describer and
the ERC-1271 classifier look for `code` or `data` on any error, and
the Send screen's simulation warning would change its text. The fields
are therefore non-enumerable and the node's error sits under
`jsonRpcError`. The census (ENG-2) and the architect's first report
said that keeping the two "makes the classifiers exact without a
change to the classifiers"; that would have been a change of
behaviour. A later slice that moves a classifier onto the fields makes
that change in its own diff. The builder listed the readers of the
message text that those slices have to move (the failover rule in
endpoint-probe.ts, the broadcast-outcome rule in send.ts, and about a
dozen describers); the list is in its report, kept with the slice's
patch.

**Not verified.** The class under Hermes (the type guard also accepts
a registered-symbol brand for that reason); the strict receipt reader
against a real node (a node that omits `gasUsed` or sends malformed
logs would make it throw; no caller yet).

### p35-s3 (2026-12-26): a home for the shared user-interface pieces and the tokens (stage 3, slice 3; commit d2a1aa2)

One builder on Opus. A move, not a change: Button, WarningBox, the
field-label helpers, switchColors and screenStyle go from
app/src/components.tsx to app/src/ui/, each word for word, and
components.tsx exports them again so that every import keeps working.
The stylesheet that the Bridge, Handle, Lend and Staking screens
borrowed from StakingViews.tsx becomes app/src/ui/confirm-styles.ts;
the five borrowers (the architect counted StakingViews itself; the
fifth is StakingScreen) import it from there. New
app/src/theme-tokens.ts holds a type scale, weights, spacing, radii
and opacities, each value chosen by counting what the app uses today;
no screen uses it yet.

New suite check-ui-home (52 checks) holds the move against a fixture
recorded from the files before it: the same exported names resolving
to the same declarations, every declaration's text unchanged, the same
imports, the same style values. Five suites that read components.tsx
by path are pointed at the new files, and the builder showed for each
that the mutation its pin caught before is still caught.

The CTO's review: a comparison of its own, line by line, of what the
patch removes from the two old files with what it adds under src/ui
(363 lines removed; all but the import lines and the one renamed
declaration reappear unchanged), and four mutations, all caught (a
padding changed on the way, a re-export dropped, the Button's disabled
state no longer exposed, a borrower with a stylesheet of its own).

**For later slices to decide.** The pressed opacity token is 0.8 by
count; the architect and the look review said 0.7, and Button, the
most used pressable, uses 0.75. Roles the count does not support were
left out (card padding, stack gap, a 48 dp touch minimum).

**Not verified.** Nothing was seen on a device. A wrong re-export
would show as a red screen at load, and a style difference only on a
screenshot: Staking, Bridge, Lend and Handle (form and review), a
button, a choice chip, a warning box, a labelled field with TalkBack
and the Settings switches in dark mode have to be looked at on the
emulator (C-82).

### p35-s4 (2026-12-26): what the checking helper still lacked, first part (stage 3, slice 4; commit fe18288)

One builder on Opus; scripts only. app/scripts/source-query.mjs gains
`findExported` (the function a file exports under a name, followed
through re-exports, star exports and renamed exports, strict where
`reach`'s own resolver is lenient), an `exported` option on the reach
checks so that a rule survives the split of a large file,
`catalogText` and its inverses (the sentence a string-table key shows,
read by structure, agreeing with the app's own lookup for every key
in both languages), and scans for size and colour literals in
styles. check-source-query 211 → 323.

**A new ratchet.** The suite now pins, per property, how many size
literals stand outside src/ui and src/theme-tokens.ts (1,442 after
slice 3; 1,485 before it) and how many colour literals stand outside
src/theme-palette.ts (24). A count that rises fails ("a literal was
added"); a count that falls fails too until the baseline is lowered
with `node scripts/check-source-query.mjs --lower-style-baseline` in
app/, so that every fall is recorded on purpose. The CTO lowered it
once, for slice 3's move (ten properties). A change that has to add a
literal raises the baseline with `--allow-rise`, as a reviewed change.

The CTO's review: three mutations. A new size and colour literal in a
screen fails both baseline rows. One of the mutations of slice p35-3b
planted again (a device check hidden in a new file, called when a
watch-only account is removed) is still caught, which shows that the
reach checks kept their teeth through the helper's change. A size
written through a helper call (`Number('13')`) is not counted: the
scans read literals only, a limit the builder named (C-79).

**Left for later slices.** `useI18n` is not followed by the reach
checks (seven listed blind spots); an element wrapped by a local
component is not resolved; rendering a screen in Node would need a
test renderer as a development dependency, which is a decision for
the CTO and, as a new dependency, outside this phase's rules.

**One failure in the first whole run of slices 3 and 4, not repeated.**
The first whole run on the tree with both slices failed one check of
check-rpc-fallback ("identity + freshness together stay within one
timeout": 176 ms measured, where the probe cannot answer before its
250 ms deadline), while two other whole runners used the machine. The
check measures with the wall clock. Neither slice touches the probe or
that suite. The suite then passed in 33 runs, 30 of them six at a
time, and the second whole run was ALL GREEN (engine 1,636; app 15,193
across 78 suites; repository suites 3,656 across 21); both logs are
kept. The cause was not found; it is register row C-84.

### p35-s1 (2026-12-26): the English of the app is pinned by one snapshot with an update command (stage 3, slice 1; commit 7cf300e)

One builder on Opus; check scripts, two fixtures and one section of
docs/CONTRIBUTING.md; no file of the app's source changes.

check-i18n compared every English entry with the text the app showed
at commit c5baff6 and kept bookkeeping for each id (the old text, or
listed as new, or listed as changed), so that moving or rewording a
sentence failed for reasons that had nothing to do with the change.
That bookkeeping is retired. In its place one snapshot,
app/scripts/fixtures/i18n-english-snapshot.json, holds every English
entry as an array of { id, en } sorted by id (3,919 entries), and
`node scripts/check-i18n.mjs --update-english-snapshot` is the one step
after a deliberate rewording: it rewrites the snapshot, re-records the
golden calls whose English changed, prints every change and writes no
file that has nothing to change. The fixture of c5baff6 and the golden
files stay in the repository.

**Three constraints the slice met, and how each was settled.**

- A snapshot written as an object keyed by id lets the pre-commit
  secret scan see runs of word-list words across entries: its search
  for recovery phrases reads the whole file. The array form keeps each
  entry's text apart from the next.
- The agent-purchase demonstration is a removable module, and its
  forty English entries may not stand in a general file outside its
  marked blocks. They are in a snapshot of their own inside the
  module's folder, registered between the module's markers.
- check-agent-purchase-app pins the exact list of files in that
  folder, and the builder stopped there to ask. The CTO read the check
  and the removable-module registry and chose to list the new file
  there, with a new check that no file of the app names it and that it
  holds only the module's ids (180 → 184 checks), over a stand-alone
  folder, where three checks walk every file.

**An order of the CTO that was wrong, and withdrawn.** Following the
architect's plan, the CTO twice told the builder not to bring back any
comparison with the English recorded in the golden files
(app/scripts/fixtures/i18n-*-golden.json: 1,196 recorded calls of the
functions that put sentences together, each with its arguments and the
English returned). Reading the old and the new suite side by side
showed that the replay of those calls is a check of behaviour that the
snapshot does not replace: the snapshot pins what each entry says, the
replay pins how a function fills and joins entries. The CTO planted
three composition bugs in the tree without the replay; all three were
still caught, but by suites that cover 3 of about 157 such functions.
The order was withdrawn, the replay restored, and the update command
extended to re-record a golden call's output when a rewording changes
it. The lesson is recorded here on purpose: the architect's plan is no
substitute for reading what a retired check protects.

check-i18n: 482 checks before, 487 after (482 − 11 − 16 + 4 + 18 + 10;
27 retired with the bookkeeping, 32 added); 118 mutants.

The CTO's review, in a tree of its own: two values swapped in
tokenGasFeeSentence (caught by the replay and by a Spanish check), a
wrong id in accountSwitcherLabel (six failures), a sentence of the
demonstration reworded (its snapshot), a Spanish placeholder renamed
(the placeholder check), the module's snapshot file missing (caught).
Rewording `tokenGas.circle.fee` and running the update command changed
exactly one snapshot entry and fifteen golden outputs; afterwards only
the check that pins a few sentences word for word inside the suite
failed, which is edited by hand (docs/CONTRIBUTING.md says so). The
update command with nothing changed wrote nothing.

**One failure in the first whole run, not repeated.** The first whole
run on the slice's tree failed one engine test
(test/smart-account.test.ts, "buildUnsignedOperation signs, byte for
byte…": `Error: Test timed out in 5000ms.`) at a load average of 64,
while builders' runners and the emulator used the machine (625 s). The
slice touches no engine file. The second whole run was ALL GREEN
(engine 1,636; app 15,202 across 78 suites; repository suites 3,656
across 21; 414.8 s). Both logs are kept; the failure is added to
register row C-84.

### p35-s18 (2026-12-26): the checks of Home and Send ask about the screen's parts, not about the text of one file (stage 3, slice 18; commit 5876c07)

One builder on Opus, two rounds; check scripts and one section of
docs/CONTRIBUTING.md; no file under app/src or packages changes. The
slice was taken ahead of the plan's order, before the rebuilds of Home
and Send that it prepares: its one prerequisite is slice 4, and the
plan marks it as work that can run beside other slices.

Many checks of the two screens searched the text of HomeScreen.tsx or
SendScreen.tsx for a line as it is written today. A rebuild splits a
screen into several files, and such a check would then fail for no
reason or, worse, pass because the line it guards against stands where
it does not look. New helper app/scripts/screen-parts.mjs defines one
screen's parts (the route file src/screens/<Name>Screen.tsx, which
must exist; its views file when there is one; every .ts and .tsx file
under src/screens/<name>/) and asks questions over all of them by
structure: the calls made and their arguments, the elements drawn and
their attributes, the conditions a node sits under, the order of calls
in a function. Code placed anywhere else is not seen, and a part that
cannot be found makes a check fail, never pass. Eighteen suites use
it; new suite check-screen-parts (94 checks) checks the helper itself
on in-memory sources with mutants of the helper.

**Safety and wiring.** A check that protects something the user relies
on (the device check before every signature, the spending-limit notice
on every confirm, the watch-only notice, the Ordinals warning, what
Hide amounts masks) is rewritten over the parts. A check that only
pins how a screen happens to be written is named "wiring:" and carries
the comment `// wiring pin (<Screen>.tsx): a rebuild of the screen may
drop or move this on purpose.`; the comment stands at 140 places in 32
suites. docs/CONTRIBUTING.md states the rule: a wiring check may go
with the code it pins, said in the commit; a safety check is rewritten
over the new parts and still fails for its mutation.

**Round 1, and what the CTO sent back.** Five mutations of the CTO
were caught (the device check replaced by a stub, one spending-limit
notice removed, Home's watch-only notice removed, the confirm's
Ordinals warning never shown, a new file under src/screens/send/ that
signs without the device check). In three of the five runs the suite
printed its failure and then stopped with an uncaught error ("the
mutation anchor occurs 0 times"): the suites' own mutants were
anchored on the literal text of the screen, so the first change to a
screen would have stopped the suite before its later checks ran. The
CTO ordered mutants that never throw for a lost anchor and are derived
from the node the check located. The CTO also overruled three "wiring"
marks, which are safety: Home's spoken Solana token lines going
through the masking function, the amount held outside the wallet
masked by Hide amounts, and test tokens left unpriced through
tokenPriceAssetId.

**Round 2.** `mutantTree(q, edits)` answers { tree } or { reason } and
never throws; `mutantCaught(q, edits, isCaught)` turns a mutant that
cannot be built into one failed check whose detail begins "mutant
could not be built:"; an edit is literal ([file, from, to]) or derived
from a node ({ node, to, what }). The CTO's seven mutations on the
tip, all caught and no suite stopped: the device check stub (check-aa,
10 failures), the spending-limit notice (check-spending-policy), the
watch-only notice (check-watch-only), the Ordinals warning
(check-doge), Home speaking the plain Solana token line (check-activity
and check-spl-tokens), Home pricing a token by its plain asset id
(check-home), a new part of Send signing without the device check
(check-aa).

The whole offline runner on the slice's tree: ALL GREEN (engine 1,636;
app 15,365 across 79 suites; repository suites 3,656 across 21;
427 s).

**Limits.** The parts rule is a convention: a rebuild that puts a
screen's code outside the three places has to extend `screenParts`,
and the checks fail until it does. Whether each of the 140 wiring
marks is rightly a wiring mark was read by the builder and sampled by
the CTO, not read one by one; a rebuild that drops one says so in its
commit, which is where a wrong mark would be seen.

### p35-emu1 (2026-12-27 UTC): the slices of 2026-12-26 seen on the emulator; the Android system had restarted by itself (C-82, C-78; no code)

One agent on Opus drove the emulator from 03:11 to 04:46 UTC. It
changed no tracked file, ran no Gradle, opened nothing in the secrets
folder, signed, sent and approved nothing (every review was left by
Back), never opened a recovery phrase or key screen, and never pressed
"Reset account list", which was never shown. The CTO checked afterwards
that the processes it names are the ones running, that the kept files
exist, and compared the twenty kept pairs of captures itself.

**The device as found: the Android system had restarted before the
pass.** The emulator's process (41599) and its caffeinate were running
as recorded, but the device log shows the system process failing at
01:42:24 UTC ("FATAL EXCEPTION IN SYSTEM PROCESS: batterystats-handler
… failed to set system property"), every app ending with
DeadSystemException at 01:44:30, several restarts of the framework, a
second failure at 02:22:10 ("Lost network stack", which the message
itself calls a side effect), and a stable start at about 02:30 UTC.
Nobody was driving the emulator at 01:42; the cause was not looked
for. The agent found the screen asleep behind the keyguard ("PIN is
required after device restarts") and no Expo Go task. It read
isKeyguardShowing first, typed the device PIN recorded for the AVD,
answered "Wait" to one "System UI isn't responding", opened the app
and unlocked the wallet with the enrolled finger. THE WALLET WAS
INTACT: the same seven accounts in the same order, Account 1 active,
Ethereum Sepolia, every setting as docs/DEVICE_STATE.md records it.
The evidence is in the git-ignored
.local/p35/emu1/consoles/system-crash-found.txt.

**Metro.** The app is now served from the scratchpad worktree wt-app44
at 444783e (the app's code as of fe18288; slices 1 and 18 change check
scripts only). The agent stopped the old Metro after checking its two
process ids against the state file.

**The account list after 32ebe4f (C-82, first part): SEEN.** The app
loads after a reload with no red screen; Settings → Accounts lists the
same accounts, names and order (the screen's dump and its pixels are
identical to the capture taken on the old code); no unreadable-list
notice and no "Reset account list" button is shown; switching to
Account 2 and back works. NOT TRIED: the notice and the reset
themselves, which need a throwaway wallet with a damaged list.

**The move of d2a1aa2 (C-82, second part): SEEN, no difference.**
Twenty captures were taken on the old code and again on the new:
Home, Settings (top, the Accounts section with its warning box, the
switches in light and in dark mode, the choice chips), the Staking,
Bridge and Lend forms and reviews, the Handle form and its name
check, and the Send form. Fourteen pairs are the same bytes. Of the
six others, the CTO's own comparison finds: one differs only in the
status bar's clock; one in an eleven-pixel strip at the right edge,
where the scroll indicator was caught at another moment of its fade;
four in live figures only (a fee, a block number, a reserve's
figures). No difference in spacing, size, font, colour or text.
Reviews were reached with the smallest amounts that quote (1 wei on
Staking, 0.000002 test ETH on Bridge, 0.000001 USDC on Lend, which is
shown on Arbitrum Sepolia only; the network was switched there and
back three times). Handle was taken only to "Step 1 of 2": its next
step stores a pending registration on the phone.

**Heard with TalkBack (C-78, and the pieces of d2a1aa2).** Word for
word: "From account: Account 1, 0x772e…F44F" on the regular review of
Staking, of Bridge and of Lend, and "Owner account (signs): Account 1,
0x772e…F44F" on the smart-account review of each (the screens' own
"Use the smart account" switch, which is not saved, was turned on to
reach them). f75c7fa changed nine places, three on each screen: these
are six readings, and the pass does not show which of each screen's
two "From account" places was heard, so one place per screen may be
unheard. Nothing was heard in Spanish. A Button: "Review. Button"; a
disabled one: "Review. Button. disabled"; a selected choice chip:
"selected. Stake → stETH. Button" (the tick is not read; the
unselected chip is read without "not selected", which is Android's
usual form). Send's recipient field: "Recipient", then "0x… or ENS
name. Edit box. Enter an Ethereum address (0x…) or an ENS name such
as nick.eth. for Recipient".

**A warning box is not announced as a warning outside the request
sheets.** The Staking screen's warning is read as its text alone,
without "Warning". The CTO's brief expected the word; the brief was
wrong about the code: app/src/ui/WarningBox.tsx adds "Warning:" only
where the WalletConnect request sheets ask for it (p33-25b). Whether
every warning box should say so is already asked (docs/OPEN_ITEMS.md,
Q-36); this hearing is what the question's other answer sounds like
today.

TalkBack was turned off afterwards; the system's three settings lists
are line for line as at the start, and TalkBack's own preference file
differs only in counters and time stamps.

**Other things noticed, none caused by the new code.** After a switch
between light and dark mode the first frame is unsettled for a few
seconds (the header under the status bar, the test-network banner at
the bottom edge) on the old code and the new. TalkBack reads "(Kernel
v3.3 (ERC-7579))" on Send as "ERC-7579 2 Right paren". Chrome was
running after the system's restart and was left alone.

### p35-s5 (2026-12-26): one reader for "was this transaction included?" (stage 3, slice 5; commit 52437ba)

One builder on Opus, three rounds. This slice changes behaviour on
purpose, in one case: a transaction that the node lists in a block but
for which it returns no receipt. p33-15c repaired that case in the
inheritance scan and in the direct revocation of a session; the
census found the old reading ("a null receipt means not included") in
the app's other waits (WAL-1 of the census). The rule now stands once.

**The rule and the reader (new app/src/wallet/inclusion.ts).** The
receipt decides. Only when the receipt is null is the transaction
itself asked for (eth_getTransactionByHash): with a block number it is
included and its outcome is not known (success null); listed without a
block it is waiting; null means not found; a read that fails throws.
`readInclusion` reads once; `waitForInclusion` is the one poller, with
one set of defaults (two minutes, a read every four seconds), a
deadline measured once and returned, and two choices each caller
states: what a failed read means (ends the wait; counts as "not seen";
or only a failed lookup counts as "not seen") and what an inclusion
without a receipt does (the answer at once, or the wait goes on for
the receipt to the end). `transactionInclusion` and its types stay
exported from pending-transactions.ts under their names.

**The callers moved, each keeping its own decision on "included,
outcome not known".**

- sessions.ts, the direct revocation: the answer at once, since the
  permission read back from the chain decides; the wait's deadline is
  passed on to that read (as 15f5cbe required).
- handle.ts: the progress read keeps a step "pending" when the outcome
  is unknown, as the plan's exception asks (the resolver read that
  p33-15c needed is still not verified; S6 and S7 of p33-15a stay
  open, C-22). The wait (three minutes) now answers "included" where
  it answered "timeout", and the Handle screen says so with an
  existing sentence.
- delegation.ts (the EIP-7702 upgrade) and recovery.ts (a guardian's
  approval): `success` may now be null. The Upgrade screen shows
  "Included — status: …" with the status read from the chain, never
  "included but failed"; the Recover screen says "included" and reads
  the stage from the chain, never "reverted".
- recovery.ts, the owner change's block: from the receipt or, without
  one, from the lookup.
- lending.ts: returns the receipt or null as before (there are no logs
  to describe without a receipt).

Not moved, with the CTO's agreement: the bridge's source-receipt
reader, the reader of an ENS renewal in the activity sentences and the
handle's renewal result. Each reads a receipt's logs, which the lookup
cannot give.

**The CTO's four decisions on what the builder asked.** (1) The
deadline is as built: it bounds the loop, is returned and is passed
on. Giving up a single read that hangs at the deadline would be a
further change of behaviour and is left open (C-86). (2) The three
readers above stay. (3) The Handle screen's answer to "included,
outcome not known" reuses `handle.tx.notSeen`, which says "after two
minutes" where this wait lasts three; a sentence of its own goes to
the review of the words (C-86). (4) The wording of the Upgrade and
Recover screens for an unknown outcome goes to the same review.

**The review, by round.** Round 1: the CTO read inclusion.ts whole and
every caller's change. Six mutations were caught (the rule never
asking the lookup: fourteen failures in check-inclusion and failures
in five other suites; the handle's progress read calling a
receipt-less inclusion done; the handle's wait calling it a timeout;
recovery reading every failed read as "not seen"; a receipt without a
status counted as success; lending returning an empty receipt). TWO
WERE NOT CAUGHT: the upgrade's wait reading a failed receipt read as
"not seen", and the direct revocation waiting to the end for a receipt
it does not need. The CTO ordered a check for each and, since two
escaped, a check of every option that every caller passes. Round 2
added those, by behaviour on a faked clock (`underFakeClock` in
app/scripts/inclusion-mutant.mjs: node:test's fake timers, so a
caller's own two-minute default runs in no real time), each option
with a copy of the caller that passes another value and fails the
check named for it; the two mutations are caught, and so are three
more of the CTO's (the handle's default wait shortened, lending
answering at once, the deadline not passed on). One gap remained: the
owner change swallowing a failed inclusion read ("leaves the block
unrecorded, as before") was pinned by nothing. Round 3 pinned it for
both reads that can fail, and made the one case that had failed by an
uncaught error (a replacement broadcast included instead of the
record's own) fail by a named check.

New suite check-inclusion (60 checks). No file under app/src changed
after round 1. The whole offline runner on the slice's tree: ALL GREEN
(engine 1,636; app 15,525 across 80 suites; repository suites 3,656
across 21; 261 s).

**Limits.** The repaired case is shown on stand-ins only; no public
node was asked in this slice (docs/phases/phase-33.md, p33-21c,
finding 1, records the case). Changing the pinned line of the
owner change on disk makes check-recovery stop at its mutant's lost
anchor, which names the line, before its named checks print. The
faked-clock checks assume that nothing else in the code under test
waits on setTimeout. check-lending cannot tell the old rule from the
new one for its caller: both return null without a receipt.

**To be seen on the emulator in a later pass (C-82):** the pending
card on Activity, a Bridge record, the Upgrade screen's "Included —
status", the Recover screen's note, the Handle's setAddress step, the
Lend screen's success view and a direct revocation in Sessions.

### The Chairperson's answers of 2026-12-27, and the first push of phase 35

The CTO's report of 2026-12-27 ended with three questions: whether
phase 35's verified commits, with phase 34's last two on top, may be
pushed after the usual pre-push checks; whether a device prompt may be
added before the final "Wipe wallet" step and the test-network banner
corrected so that it stops saying "not real funds" above main-network
Bitcoin, Dogecoin and Solana rows; and whether the mandate feature
should be built on Ethereum Sepolia, as new functionality for a later
phase. The Chairperson's answer, word for word:

"to answer your 3 questions:
1) approved to push phase 35
2) approved to add device prompt and corect test-network behavior
3) yes Ethereum sepolia at least for testnet"

**The CTO's reading.**

1. Phase 35's verified commits may be pushed after the pre-push checks
   recorded with every push, as for phases 32 to 34 (Q-01 answered;
   H-05).
2. Decisions 1 and 2 of the ten (Q-02) are approved as they were put:
   a device check before the final "Wipe wallet", and the banner
   corrected now. The second half of decision 2 as the architect wrote
   it, one test mode for every chain later, was not in the question and
   is not read as answered. The two approved changes are slice 12 of
   the plan. The wipe is a flow that handles keys: it is tried on a
   throwaway wallet only, never on the emulator's real wallet.
3. The mandate feature is to be built for Ethereum Sepolia, a test
   network, as docs/AGENT_MANDATE_FEATURE.md designs it (Q-42
   answered). "At least for testnet" is read as: test networks, with
   Ethereum Sepolia the one named; no main network. The answer is to
   the question as put, so the document's conditions go with it: the
   audit condition of docs/AGENT_MANDATE.md, section 12, applies to
   main networks only; decisions D4 and D8 are amended for a mandate
   account's salt, and the records backup gains a kind, when the build
   begins; the CTO's weighing of the finding of F-118 is written in the
   private findings file before it begins. It is new functionality and
   phase 35 is the cleanup alone, so it is planned with phase 36 and
   nothing of it is built in this phase. H-12 changes accordingly: the
   feature is approved for Ethereum Sepolia; what stays is that no
   module is installed on any account of the emulator's real wallet
   until a plan of the build says how it is tested there, and that the
   design is seen by the user-experience reviewers first.

**The first push of phase 35, of twenty-seven commits (2026-12-27).**
Before the push, all on the commit to be pushed (76b1393): the whole
offline runner with the bundle in the main checkout, ALL GREEN (engine
1,636; app 15,525 across 80 suites, 2 live-only skipped; repository
suites 3,656 across 21; 110 steps passed, 2 skipped; 296 s); the secret
scan of the whole tree of each of the twenty-seven commits, clean every
time; the CTO's own search of the 35,983 added lines and of every
commit message for a pairing link, a symmetric key, an API key's
prefix, a path into the secrets folder, a uuid, the user's name or
e-mail, the names of key files, values of 64 hexadecimal characters,
long URL paths, and the words and figures of the finding that stays
private: nothing but documented paths that name the secrets file
without its values, string ids, public test addresses and the app's
own English sentence that shows the form of an indexer address with a
placeholder. No commit of the unrebuilt history of phase 34 was
reachable from the branch, and the remote was still at fc7fb37.

`git push origin main`: fc7fb37..76b1393. The twenty-seven commits are
phase 35's up to the records of slices 1, 5 and 18, and phase 34's
last two (ed0aba2, 444783e) with its closing status. CI for 76b1393:
completed, success. The workflow runs on Linux (ubuntu-latest): the
secret scan of the whole tree, then `npm test`, the whole offline
runner. It is the first run on Linux of the scan that reads in one
process (cba2bae), of the offline guard that hides the secrets folder
from every call (a74a7ae) and of the runner's new options (21d1c39),
which had run only on macOS (C-81, second part, closed by this run;
the guard's limits in its first part stand).

### p35-s6a (2026-12-27): a smart-account submission says how it was accepted; the reader for an operation waits on six questions, which the CTO decided narrowly (stage 3, slice 6, first part; commit 905a9ca)

One builder on Opus. The plan's slice 6 has two halves. The builder
built one and stopped on the other, as its brief told it to when a
repair would change what a screen says or whether "Send again" is
offered.

**Built: the made-up result is gone (WAL-2's type hole).**
`submitWithPendingRecord` (app/src/wallet/aa.ts) returned, on the path
where the bundler answers with an error and its lookup then finds the
operation, the device's hash and the signed operation cast to the
caller's result type (`as unknown as T`). It now answers
`{ accepted: 'answer', result }` or `{ accepted: 'found-after-error',
userOpHash, userOp }`, and the five callers (sendAa, sendSessionCalls,
submitGuardianRecovery, sendPasskeyCalls, submitColdAa) read which.
Nothing a user sees changes; tsc passes with the honest types, so no
caller read a field that was not there (no finding). Each caller's
found path is shown by behaviour in its own suite against a stand-in
bundler, with copies of the caller that claim the stand-in estimate
for it, treat it as refused or drop what the path does know. Counts:
check-aa 565 → 570, check-sessions 219 → 223 (one text pin replaced by
a check of behaviour), check-recovery 335 → 339, check-passkeys 187 →
193, check-cold-aa 138 → 141.

The CTO read the source diff whole and planted five mutations. Four
are caught by named checks (recovery dropping the engine's
`gasEstimateSource` on the accepted path; sendAa claiming 'send-time'
on the found path; sessions throwing on the found path; cold signing
answering the accepted path with an operation without its signature).
The fifth is in code the slice does not change: the found path no
longer settling the spend as accepted is caught by neither check-aa
nor check-spending-policy. The call re-keys a count to the reference
it already has, so it may change nothing that can be observed; this is
not established (C-79). The whole offline runner on the slice's tree:
ALL GREEN (engine 1,636; app 15,547 across 80 suites; repository
suites 3,656 across 21; 271 s).

**Not built: one reader for an operation. The builder's six questions
and the CTO's decisions.** The plan says "the receipt, then the lane
sequence for a record with a nonce". The builder found that every one
of the five places the plan names would, if its reading were repaired,
change a screen, the lane guard's verdict or the offer of "Send
again".

1. The rule. ADOPTED: the receipt decides; only when it is null is the
   operation looked up by its hash; a lookup with a block number means
   "included, outcome not known"; one without means the bundler holds
   it; null means not found, and then the lane sequence is read as
   today. The CTO read ERC-7769 on 2026-12-27 (eips.ethereum.org,
   through a summarising fetch): an included operation is returned
   "with the addition of entryPoint, blockNumber, blockHash and
   transactionHash", a pending one as null or with those three null.
   What the bundlers in use really return was not verified.
2. Activity's pending card and "Send again". REPAIRED IN ONE DIRECTION
   ONLY (second part of the slice, being built): the order of today's
   reads stays, and a lookup with a block number is "included, outcome
   not known", is never offered "Send again", and is treated as the
   pending list treats a regular transaction in that state. Existing
   sentences only; the builder stops if none fits.
3. The lane guard and Sessions. NOT CHANGED: a lookup with a block
   number still answers what it answers today. The guard's rules are
   questions already with the Chairperson (Q-26 to Q-31).
4. `waitForAaReceipt` (Send, Swap, Staking, Lend, Handle, Bridge,
   Multisig, cold signing, WalletConnect). NOT CHANGED: each screen
   would need its own answer to an unknown outcome (the Handle screen
   would say "reverted"). The builder also found twelve places that
   wait for an operation's receipt outside any shared reader, which the
   plan does not name (C-89).
5. `fetchUserOpReceipt` and a dApp's `wallet_getCallsStatus`. NOT
   CHANGED (a null receipt stays "pending"; the product choice of
   p33-15a).
6. `readBridgeUserOpReceipt`. NOT CHANGED.

The CTO decided point 2 without asking first, although it touches the
offer of "Send again": the change only withholds the offer for an
operation that the bundler reports in a block, which is the direction
that cannot make a user pay twice. It is reported to the Chairperson
afterwards.

**Where the architect's report was wrong about the code** (the builder's
list): three of its line references point at a neighbouring line; its
reader leaves out the bundler's lookup with a block; and it does not
name the twelve direct waits.

### p35-s6b (2026-12-27): one reader for "was this smart-account operation included?", used by Activity's pending card (stage 3, slice 6, second part; commit 6594166)

The same builder on Opus, building what the CTO decided in p35-s6a
(points 1 and 2).

**The rule** is in a module of its own,
app/src/wallet/operation-inclusion.ts (`readOperationInclusion`), next
to the rule for a regular transaction (inclusion.ts, p35-s5). In the
order the reads are made: the receipt (an object means included, with
its success flag and the bundle transaction's hash; a failed read
throws); only without a receipt, the lookup by hash (an object whose
blockNumber is a hex quantity means included with its outcome not
known; any other object means the bundler holds it; null means not
found; what a failed lookup means is the caller's choice); only when
nothing was found, and only for a record that stores its nonce, the
caller's lane read.

**The one caller** is `checkUserOperation`
(app/src/wallet/pending-transactions.ts), which the pending card's
"Check status", its "Send again" and the list's own re-read use. It
keeps its choices: a failed lookup counts as not found, and its lane
read is passed on.

**What reads differently.** One case: no receipt, and a lookup that
names a block. Before, the card said "The bundler still holds it and
has not included it yet." for as long as the bundler answered that
way. Now it says "Included in transaction ..." (or "Included." when
the lookup's hash is not a 32-byte hash), the record leaves the
pending list as it does for a receipt, and "Send again" is never
offered. The sentences are existing ones. Nothing else changes: the
lane guard, Sessions, the waits for a receipt, a dApp's
`wallet_getCallsStatus` and the bridge's reader read as before (C-89).

**What the repair does not tell.** A lookup does not carry the
operation's outcome, so an operation in that state that reverted reads
"Included ..." like one that succeeded, and its record is forgotten
like the other's. Before the repair the same operation read "still
holds it" for ever, which was wrong in another way. Telling the two
apart on the card needs the bundle transaction's logs from a node
(the operation's UserOperationEvent carries its success;
packages/chains-evm/src/activity-decode.ts decodes that event for
Activity's list), which is a new read for the card, not built (C-89).
Whether Activity's list of included transactions then shows such an
operation as failed was not checked.

**The builder's two notes.** (1) The records already hold a reading of
Alto's source at 214b76b7 (lanes.ts; phase-29.md): its lookup finds
only operations already in a block. If that reading is right, then on
a bundler built on Alto every object the lookup returns names a block,
the old sentence was wrong there whenever it was shown, and the
repaired case is every operation whose receipt the bundler no longer
returns, not a rare one. This is a reading of source, not an
observation of a bundler; the comments say "not observed". (2) Two
comments (aa.ts on `settleAaOperationIncluded`, lanes.ts on what the
app reads of the lookup) described the old reads and are corrected.

**Checks.** The new check-operation-inclusion (28: fourteen cases of
the rule against a stand-in bundler, and fourteen planted mutations of
the rule, each caught by a named case). check-pending 473 → 490: seven
checks of the caller's behaviour and ten mutations (of the caller, and
of the rule under an unchanged caller).

**The CTO's review.** Read the source diff and the new module whole;
ran check-operation-inclusion, check-pending, check-aa, check-lanes,
check-sessions and check-activity on the tree (all pass); planted
seventeen mutations, sixteen of them real and one that changes nothing
as a control:

- in the rule: a lookup with a block read as waiting; a lookup without
  a block read as included; any non-null blockNumber counted; a failed
  receipt read swallowed; the lookup's hash not validated; a failed
  lane read counted as moved past; the lane asked for a record without
  a nonce; the lane read before the lookup; a receipt's "0x0" no
  longer read as failed;
- in the caller: an inclusion by lookup offered "Send again"; a failed
  lookup thrown; the lane read not passed on; waiting mapped to
  unknown; place-used mapped to unknown; an unknown outcome made a
  success; "Send again" offered at once for an unknown operation.

All sixteen are caught, and the control is not. One was caught only by
an uncaught error: an older line of check-pending awaited the caller
without a guard, so a caller that throws on a failed lookup ended the
suite before its summary. The CTO guarded that line (three lines of
the check script; the failure is now a named line, and the builder's
own check and mutant for the same case also fail by name). That is the
only difference between the builder's patch (id 86d4b6daa9f9) and the
committed one (id c19332ee9f4d).

Whole offline runner on the tree: ALL GREEN (engine 1,636; app 15,592
across 81 suites; repository suites 3,656 across 21; 315 s).

**Not verified.** What any bundler in use answers to the lookup. The
repaired case on a device: it is shown on stand-ins only. On the
emulator, one small smart-account send from Account 1 on Ethereum
Sepolia watched to "Included in transaction ..." would show that the
ordinary path still reads as before (C-82).

**Reported to the Chairperson afterwards** (a change that touches the
offer of "Send again", made without asking first because it only
withholds the offer; p35-s6a, point 2).

### p35-s13a (2026-12-27): a Text piece, and the font sizes of Staking, Bridge, Lend and Handle named by the type scale (stage 3, slice 13, first batch; commit 21aa9dc)

One builder on Opus.

**What changed.** The 28 font sizes written as numbers in the shared
confirm stylesheet (app/src/ui/confirm-styles.ts, 10), StakingViews
(9), BridgeViews (6) and HandleViews (3) are now steps of the type
scale (`typeScale.<step>.fontSize`, app/src/theme-tokens.ts); the five
other files of these four screens had none. Five styles also take
their weight from the step, because the step's weight is the one they
had (stepTitle, successTitle, rowValue, summary, providerLabel); nine
keep their own weight written, because the step sets none or another.
The baseline of style literals falls: fontSize 436 → 418 (the ten in
src/ui were never counted), fontWeight 195 → 192. A new piece,
app/src/ui/Text.tsx (`<Text variant>`: React Native's Text drawn at one
step, every prop passed on, the caller's style after the step's), is
built, checked and exported from components.tsx. NOTHING USES IT YET:
the 28 sizes sat in stylesheet entries shared by about 213 elements,
so replacing the number in the stylesheet was the smaller change, as
the brief allowed.

**What looks different: two sizes, by the look reviewer's table**
(.local/p35/uxd/review-look.md, section 6.5; at most 2 dp each):

| Style | Where it shows | From | To |
|---|---|---|---|
| `confirmStyles.stepTitle` | the bold section and step headers of the four screens | 17 | 18 (title3) |
| `confirmStyles.successTitle` | the centred "Sent ✓" titles and Handle's result title | 26 | 24 (title1) |

The other 26 sizes were already a step's size and are drawn as before.
Weights are unchanged everywhere.

**One point where the table and the CTO's brief differed.** The table
also moves card titles from 15 to 16 (headline). The brief allowed a
move only for a size that was not already a step's, and 15 is the body
step, so the builder left the three card titles at 15 and asked. The
CTO's decision: the table is followed (the Chairperson defers to the
reviewers on the look), in the next batch, for these three and the
card titles that batch reaches.

**Checks.** The new check-ui-text (31): the piece compiled with the
app's TypeScript and called against a stand-in for React Native; each
of the eleven variants draws exactly its step and nothing else; the
caller's style wins and is passed on as the same value; the eleven
props screens give Text today (read from the source) and twenty
accessibility props reach the native Text unchanged and nothing is
added; thirteen planted mutations. The new check-type-scale (27), on
the list app/scripts/fixtures/type-scale.json (the batch's nine files
and 28 places, each with its step, its size before and now, where its
weight comes from, and its style's other properties): every font size
in a listed file is a step of the scale; the places are exactly the
list's; each is drawn, with the scale as loaded, at the listed size
and weight; no weight changed, only sizes that were not a step's
moved, by at most 2 dp, to a nearest step, and the moved places equal
a constant in the suite's code, so the list alone cannot move a size;
with mutations of the tree, the tokens and the list. check-ui-home 52
→ 59: its comparison of the confirm stylesheet with the text recorded
before slice 3 reads a step as the number it replaced, and allows only
the list's moves.

**The CTO's review.** Read the source diff whole (no JSX line changes;
only stylesheet values, three imports, the new piece and two export
lines); planted fourteen mutations and ran the four suites on each
(check-type-scale, check-ui-text, check-ui-home, check-source-query).
Thirteen are caught by named checks: a title at the wrong step; a row
label, an input and the monospace row at another step; a weight taken
from another step; a kept weight changed; a line height and a margin
changed; the scale's body step changed under the stylesheets; a card
title moved to 16 without the list; and in the piece: the caller's
style placed first, font scaling switched off, a default role added.
One is not caught, as the builder had said: a style in BridgeViews
that sets no font size (a radio's width) is pinned by no check (C-79).

Whole offline runner on the batch over slice 6: ALL GREEN
(engine 1,636; app 15,657 across 83 suites; repository suites 3,656
across 21; 270 s).

**Not verified.** Nothing was seen on a device: whether the 18 dp
headers wrap differently (in Spanish too), how the 24 dp success
titles look, iOS. The piece was exercised only under Node against a
stand-in, and no screen uses it. Not run on Linux until it is pushed.

**The batches that follow** (the builder's proposal; Home, Settings
and Send are left to their own slices): 2, the recovery family's
shared stylesheet (RecoveryViews, borrowed by Guardians, Recover,
OwnerRotation, ApproveRecovery, Inheritance, Multisig, ColdSign,
RecordFileActions and Sessions); 3, the shared confirm components
(SpendingPolicyViews, BalanceChangePreview, RiskWarnings and others,
which also draw on Send, Swap and the WalletConnect sheet); 4, the
confirm screens with their own stylesheets (Swap, Approvals, Sessions,
Upgrade, Passkey); 5, the lists (Activity, Nfts, Tokens, Portfolio);
then the rest. Every batch edits the same two fixtures, so batches run
one after another. One row of the reviewer's table cannot be followed
as written: "17 modal titles → 20" on Activity is 3 dp, against the
table's own limit; that title goes to 18 (title3) unless the reviewers
say otherwise.

### The second push of phase 35 (2026-12-27)

Under the Chairperson's answer of 2026-12-27 ("approved to push phase
35"), the CTO pushed `76b1393..8ccb77f` (five commits: 905a9ca,
f4df720, 6594166, 21aa9dc, 8ccb77f). The checks before it, all on
8ccb77f: the whole offline runner in the main checkout, ALL GREEN
(engine 1,636; app 15,657 across 83 suites; repository suites 3,656
across 21; 113 steps, 2 skipped; 399 s); the secret scan of each of
the five commits' whole trees, clean; the CTO's own search of the
2,456 added lines and the 189 lines of the five messages for pairing
links, session keys, API keys, uuid-shaped strings, runs of 64 hex
characters, long URL paths, paths under the secrets folder, the user's
name and address and the private matter of H-04: nothing; no commit
from before the rebuild of 2026-12-26 reachable from main. CI on the
pushed commit completed with success (Linux), which also ran slice 6's
and slice 13's new suites there for the first time.

### p35-s13b (2026-12-27): the recovery family's and Cold sign's font sizes named by the type scale; card titles at 16 (stage 3, slice 13, second batch; commit 0a30df5)

The builder of the first batch, on Opus.

**What changed.** The 29 font sizes written as numbers in
app/src/components/RecoveryViews.tsx (18: the shared `recoveryLayout`
stylesheet and the file's own styles), ColdSignScreen (6) and
ColdSignViews (5) are steps of the type scale. Every one was already a
step's size, so nothing on Guardians, Recover account, Owner rotation,
Approve recovery, Inheritance, Multisig or Cold sign is drawn
differently; a before-and-after pair of captures of those screens
should match, and a difference is a finding. Six styles take their
weight from the step where it was already theirs; six keep their own.
The eight files that draw through the shared stylesheet
(GuardiansScreen, RecoverAccountScreen, OwnerRotationScreen,
ApproveRecoveryScreen, InheritanceScreen, MultisigScreen,
MultisigViews, RecordFileActions) had no size of their own and are
listed as finished files, so a size written as a number in one of them
fails check-type-scale. Sessions takes only the QR piece from
RecoveryViews and does not change. The baseline falls: fontSize 418 →
389, fontWeight 192 → 183.

**What looks different: the card titles of Staking, Bridge and
Handle,** from 15 to 16 (headline), still bold, by the look reviewer's
table and the CTO's decision of p35-s13a (C-90, point 1): Staking's
risk-statement card header, "Your staking balances" and "Lido
withdrawal requests"; Bridge's trust-statement and transfer-status
cards; Handle's three card headings. Lend's card titles are drawn with
the step-title style (18 since the first batch) and are not card
titles by their style; Cold sign's heading (18) draws both section
headings and its success titles, so no row of the table applies to it.

**One more place where the table and the rule differ.** The paste box
of the recovery family (RecoveryViews `styles.input`) is 14, and the
table moves inputs at 14 to 15 (body). 14 is the callout step's size,
so the builder left it and asked. The CTO's decision is the same as
for the card titles: the table is followed, in the batch that reaches
the inputs (C-90).

**Checks.** check-type-scale 27 → 39. Its rule on moved sizes is
rewritten around a constant of the table's rows kept in the suite's
code: a moved place names its row (a section title from 17 to title3;
a success title from 22 or 26 to title1; a card title from 15 to
headline), starts from a size the row moves, lands on the row's step
and moves by at most 2 dp; the card-title row is the only one allowed
to move a size that was already a step's; a place that names a row but
did not move fails. The list (app/scripts/fixtures/type-scale.json)
holds 20 files and 57 places. Twelve new mutations of the tree, the
tokens and the list; one mutation of the first batch (a card title
recorded at 16) is now a rightful move and was replaced. check-ui-home
59 → 60.

**The CTO's review.** Read every changed source line (stylesheet
values and three imports; no JSX line); ran check-type-scale,
check-ui-home, check-ui-text and check-source-query on the batch over
the pushed tip; planted eleven mutations, all caught by named checks:
a title, a tag and a row at the wrong step; a kept weight changed; a
weight taken from another step than the size; a card title put back
at 15; a line height, a minimum height and a margin changed; a size
written as a number in a finished file that had none; the headline
step changed under the stylesheets.

Whole offline runner on the batch, under a machine load of about 19:
engine 1,636; repository suites 3,656 across 21; app 15,669 passed and
one failed across 83 suites. The one failure is a check of check-lending
that the batch does not touch and that depended on the machine's speed;
the suite run alone three times afterwards passed each time, 149 of 149.
The batch was committed with this stated in its message, and the check
was repaired in the commit that followed (p35-lend).

**Not verified.** Nothing was seen on a device: whether a 16 dp card
title wraps where the 15 dp one did not (in Spanish too); that the
recovery family and Cold sign are drawn exactly as before. Styles of
these files that set no font size are pinned by no check (C-79).

### p35-lend (2026-12-27): three checks of the lending wait no longer depend on the machine's speed (C-84; commit 0fe9f36)

The whole run of slice 13's second batch had one failure in 15,670
checks: check-lending's "waitForTransactionReceipt: polls until the
receipt answers", which that batch does not touch. The shared wait
(app/src/wallet/inclusion.ts `waitForInclusion`) counts the larger of
the time it has paused and the real time gone by, and three checks of
check-lending gave the lending screen's wait a few milliseconds of real
time with stand-in pauses (10 ms for three reads; twice 9 ms for four
reads 3 ms apart). Under a machine load of about 19 (several whole
runs at once) the real time ran out first. The suite run alone three
times afterwards passed each time, 149 of 149. The batch was committed
with the failure stated in its message (0a30df5), and the repair
followed in a commit of its own.

The CTO's change is in app/scripts/check-lending.mjs alone: the first
check gives the wait five seconds, and the other two count in seconds
(9 s, 3 s apart) with the same stand-in pauses, so the reads are
counted by the pauses and not by the clock. What each check asserts is
unchanged: the receipt at the third read after two pauses; four reads
to the end of the wait; a receipt that arrives meanwhile is returned.
Nothing under app/src changes.

Whole offline runner on the change: ALL GREEN (engine 1,636; app
15,670 across 83 suites; repository suites 3,656 across 21; 322 s).

**Left as they are.** Two checks of the same shape with a wider margin
(a wait of 40 ms, 20 ms apart, in check-handle and in check-lending):
their mutant uses the real pause, so counting in seconds would make
them slow. They are named in C-84 with the two older timing-sensitive
checks. The CTO now avoids several whole runs at once where it can.

### p35-s12 (2026-12-27): the device check before the final "Wipe wallet", and a test-network banner that names its scope (stage 3, slice 12; decisions 1 and 2a; commits e9383a8, 3f72057)

The two decisions of the ten that the Chairperson approved on
2026-12-27 ("approved to add device prompt and corect test-network
behavior"), built by one builder on Opus in two parts and two rounds.
Decision 2b (one test mode for every chain) is not read as answered
and is not built: the three choices in Settings stay as they are.

**First part: the wipe (e9383a8).** Settings showed two confirmation
dialogs and then wiped, so anyone holding the unlocked phone could
wipe the wallet by tapping through them. After the last "Wipe wallet"
the app now asks the owner's device check
(app/src/screens/settings/wipe-flow.ts `wipeAfterDeviceCheck`, with the
reason "Approve wiping the wallet from this device"). Passed: the wipe
goes ahead as before, on the plain path and with an app PIN (both
wallets of the duress design). Cancelled or failed: nothing is removed
or written, and an alert "Not wiped" says so with the check's own
message. The words of the two confirmation dialogs are unchanged. The
check is asked with a target that opens no secret
(`WIPE_CHECK_TARGET`, kind "none"): the key vault answers at once
without reading or writing anything, so the wipe stays possible when
the protected copy of the phrase can no longer be opened. The key
vault itself is not changed.

**Second part: the banner and the marks (3f72057).** The banner at the
bottom of every screen follows the Ethereum choice alone and said
"Amounts are test ETH, not real funds" of the whole screen, while the
Bitcoin, Dogecoin and Solana cards on that screen could be on their
main networks with real funds. It is shown under the same condition as
before and now has two sentences: "TESTNET — {network} is a test
network: amounts on it are test {symbol}, not real funds." and one
that says where Bitcoin, Dogecoin and Solana stand, for example
"Bitcoin, Dogecoin and Solana are on their main networks: real
funds.", from the networks that serve their cards. Each Bitcoin,
Dogecoin and Solana card on Home, the Receive header and the Send form
carries a mark, "Main network · real funds" in the warning colour or
"Test network" in the test-network colour, read from the card's own
network (app/src/config/network-scope.ts; app/src/ui/FundsMark.tsx),
whatever the Ethereum choice is. A network the app does not know as a
test network is never called one. The mark is part of the card's
spoken label and is not hidden with the amounts.

**Strings.** Eleven are added in English and Spanish (three for the
wipe, eight for the banner and the marks); no existing string is
reworded. The Spanish is a draft no native speaker has read. The
profiles' own banner sentences are kept, because checks read them, but
the app no longer draws them.

**Checks.** Two new suites: check-wipe-check (48) and
check-network-scope (50), each with twenty-seven planted mutations.
The first runs the flow with stand-ins over the real wipe lists on a
memory store (passed, no check available, cancelled, failed, a check
that throws: the last three leave the store exactly as it was), the
real key vault with a recording backend (the target makes no
secure-store call), the structure of Settings, and, across every
source file of the app, that Settings is the only taker of the
wallet's wipe. The second covers the scopes over the 32 combinations
of the three choices, the banner's exact English for each built-in
test network and for networks the user added, the Spanish, the mark's
words and colours, and, on Home, Receive and Send, that the mark comes
from the card's own network, is said in the card's label and is never
under "Hide amounts".

**The CTO's review, and why there were two rounds.** The CTO read
every changed source line, verified at the key vault's code that the
target of kind "none" reads nothing and that the device check never
throws, and planted twenty mutations on the first round. Eighteen were
caught by named checks. Two were not: the line that hides a revealed
phrase before the wipe could be dropped, and the two colours of the
mark could be swapped. One fact was pinned by no check: that Settings
is the only way to the wipe in the whole app. The builder was sent
back for a round that changed checks only (the source of the second
round is byte for byte the source the CTO had read). The CTO then
planted five further mutations, all caught: the two above; another
screen taking the wallet's wipe through a local name; a second caller
of the wipe step inside Settings; the wallet's context handing the
wipe out under a second name.

Whole offline runner: on the first part, ALL GREEN (engine 1,636; app
15,718 across 84 suites; repository suites 3,656 across 21; 389 s); on
the second part over the first, ALL GREEN (app 15,768 across 85
suites; 269 s).

**Limits, stated to the Chairperson.** (1) On a device with no
biometrics enrolled there is no prompt to show, and the wipe goes
ahead without one, as a send does today. (2) The app PIN is not asked
before the wipe. Whether either should change is a question of policy
that also applies to sends (C-91). (3) The mark of a Dogecoin card
rests on the mapping of the slot to a network, since the app knows no
Dogecoin test network. (4) The banner is longer than it was (two
sentences), which the flow review's row on the banner's height had
already named.

**Not verified.** Nothing was seen on a device when the slice was
committed: the prompt and its reason, the "Not wiped" alert, the
longer banner's height and the room it leaves the keyboard on Send,
the marks, their colours and how TalkBack reads them. A completed wipe
is tried on a throwaway wallet only, never on the emulator's real
wallet; the emulator pass p35-emu2 was started on 3f72057 for this.

### The stash incident of 2026-12-27, and the rule that follows from it

Two builders worked in two worktrees at the same time, and both used
`git stash` to set their work aside for a moment. A worktree has its
own index and its own HEAD, but the list of stashes (refs/stash) is
one list shared by every worktree of the repository. The builder of
slice 12 ran `git stash pop` and received the entry the builder of
slice 7 had just made ("st7-wip"), not its own. It noticed within
about a minute, took the changes out of its worktree again and put the
entry back with `git stash store`.

What the CTO checked afterwards: the stash list holds exactly one
entry, the held one of 2026-10-29 (Q-13), and it is intact; slice 7's
worktree is whole (its builder compared its files with the restored
entry and found no difference); slice 12's patch contains nothing of
slice 7. Nothing was lost and nothing reached a commit.

The rule, added to the builders' brief at once and to
docs/agent-rules/VERIFY_AND_COMMIT.md with this entry: no agent uses
`git stash`, in any worktree. Work is set aside with a patch file
(`git diff > <file>`) or a scratch commit in the agent's own worktree.

### p35-s7 (2026-12-27): the submission funnel, the lane guard and the planning of parallel sends move out of aa.ts (stage 3, slice 7; commit 2bd16fe)

The first split of app/src/wallet/aa.ts, by a builder on Opus. Nothing
is meant to behave differently.

**What moved.** Fifty-three top-level declarations, word for word and
in their order, from aa.ts (7,126 lines, now 6,041) to the new
app/src/wallet/aa-submit.ts (1,215 lines): the funnel every
smart-account submission goes through (`submitWithPendingRecord`, its
before-broadcast recorders, the channel that reports an accepted
operation, the memory of pre-checked gas estimates), the guard that
refuses an operation while an earlier one holds its lane
(`checkAaLaneFree`, `assertAaLaneFree` and their reads of the pending
records, the EntryPoint and the bundler), the planning of parallel
sends (`planAaQuoteLanes` and the guards that hold a quote to its
place) and `ethCall`. aa.ts imports what it calls and exports again
the 40 moved names it exported before (24 values, 16 types), so no
importer of aa.ts changes and no other file imports aa-submit.ts.

**Why there is no cycle.** aa-submit.ts takes only two types from
aa.ts, in a whole `import type` statement, which Node's type stripping
and the bundle's transform both erase. aa.ts imports aa-submit.ts
after every other import, so the other modules are evaluated in the
order they were. The moved module state (the recorders, the listeners
and the stand-in memory) exists once, in aa-submit.ts, and aa.ts
reaches it only through aa-submit.ts's functions. The lanes registered
beside a quote (`quoteLanes`) stay in aa.ts with the code that reads
them; slice 8 has to know this.

**Checks.** The new check-aa-split (30) compares both files with a
record of aa.ts taken before the move
(app/scripts/fixtures/aa-split-before.json): the same 250 exports of
the same kinds; each of the 308 declarations once, in its file and its
order, with the hash of its text from before; the same imports; each
piece of module state once; the moved values aa.ts exports being
aa-submit.ts's own objects, shown with a recorder and a listener
registered through aa.ts; no cycle under Node and under
babel-preset-expo; the order in which Node evaluates the app's modules
as before, with aa-submit.ts added just before aa.ts. The checking
helper gains `valueReexportSpecifiers` and `writeModuleCopies`: a
mutant of a module is now written together with fresh copies of the
modules it re-exports values from, so that it stays a separate
instance of the whole module and a mutation of moved code is found
(check-harness 83). Nine suites that build mutants of aa.ts or read
its text were converted (check-aa, check-lanes, check-pending,
check-i18n, check-home, check-token-gas, check-multisig, check-cold-aa,
check-passkeys), and the lists of blind spots gain one entry in four
lists.

**The CTO's review.** Three comparisons of its own, none through the
builder's suite: the lines of the old file against the lines of the
two new files as multisets (three old lines missing, all members of
import lists that became import statements of the new file; 104 new
lines, all imports, lists of exports, comments and one export clause);
the old file against the new aa.ts with `diff` (only removals, and 79
added lines of imports, exports and one comment); and the statements
of all three files through the TypeScript parser (308 statements
before, 255 and 53 after, none lost, none new, none changed, the
order kept in both files; eight statements of aa-submit.ts run at load
time: five constants, two classes and the export clause). The fixture
recorded again from the tree before the move is byte for byte the
builder's. Sixteen suites pass on the slice over 3f72057. Twelve
planted mutations, every one caught: eleven by named checks (a moved
function changed in two ways and a moved constant changed; a name no
longer exported by aa.ts; a registry of recorders of aa.ts's own; a
copy of `ethCall` of aa.ts's own; a value imported from aa.ts into
aa-submit.ts; a recorder registered when aa-submit.ts loads; and three
of the helper: a mutant pair applied to the first module only, the
copy left pointing at the real re-exported file, no re-exported module
found), and a type no longer exported by aa.ts by the type checker.

Whole offline runner on the slice: ALL GREEN (engine 1,636; app 15,829
across 86 suites; repository suites 3,656 across 21; 302 s).

**Found by the review, not repaired (C-79).** (1) Removing
`readLaneSequence`'s refusal of a nonce that belongs to another key is
caught by no check of behaviour, only by check-aa-split's record of
the text, which the next slice that changes the function has to
replace. (2) With the helper broken, check-lanes and check-aa ended
with an uncaught error and not with a named line; when one of
check-lanes' own mutants cannot be built it should fail by name, as
the newer suites do.

**Not verified.** The bundle's transform is shown with
babel-preset-expo under Node, a stand-in for Metro's own run, and the
runner's export step builds the real bundle without running it; the
app has not been loaded on a device with the split module (the
emulator pass p35-emu2 serves 3f72057, the commit before this one).
The slice has not run on Linux until it is pushed.

### p35-s13c (2026-12-27): the shared confirm components' font sizes named by the type scale; the recovery paste box at 15 (stage 3, slice 13, third batch; commit 7829c12)

The builder of the first two batches, on Opus.

**What changed.** The 21 font sizes written as numbers in the seven
components the confirm screens share (SpendingPolicyViews,
BalanceChangePreview, RiskWarnings, AaDepositNote,
TransactionNoteField, PrePromptCheckNote, PendingTransactions) are
steps of the type scale. Every one was already a step's size, so the
spending-limit card and warning, the balance-change preview, the risk
warnings, the deposit note, the note field, the pre-prompt note and
the pending cards are drawn as before on every screen that shows them.
Two styles take their weight from the step where it was already
theirs (the deposit note's value, the pending list's heading); six
keep their own. The baseline falls: fontSize 389 → 368, fontWeight
183 → 181. The list holds 27 files and 78 places.

**What looks different: the paste box of the recovery family,** from
14 to 15 (body), by the look reviewer's table (inputs at 14 or 16
become 15) and the CTO's decision of p35-s13b (C-90). It is the text
field of `PasteOrScan` in RecoveryViews, shown on Recover account,
Guardians, Approve recovery, Multisig and Inheritance: the typed or
pasted text and the placeholder grow by 1 dp; its label stays at 13.
Every other text field of the finished files was already at 15.

**Checks.** check-type-scale 39 → 58. The table's rows gain the input
row, the second row allowed to move a size that was already a step's.
A new rule follows every read of a finished file's style to the
element it is given to (140 styles, 926 uses, through a constant of
the same scope and through a style function) and requires that a
place naming the input row is given only to a text field, and that
every style of a finished file given to a text field is drawn at the
body step.

**The CTO's review.** Read every changed source line (stylesheet
values and seven imports; no JSX line); ran check-type-scale,
check-ui-home, check-ui-text and check-source-query on the batch over
3f72057; planted thirteen mutations, all caught by named checks: four
places at the wrong step; a weight taken from another step than the
size and a weight written as a number again; a line height and a
minimum height changed; the paste box back at 14 as a number; the
note field's input at 16; the body step moved in the tokens; a new
size written as a number in a finished file, in the stylesheet and on
an element; a text field drawn with a style that is not at the body
step.

Whole offline runner on the batch: ALL GREEN (engine 1,636; app 15,848
across 86 suites; repository suites 3,656 across 21; 304 s).

**Not verified.** Nothing was seen on a device: the paste box at 15,
and that the seven components are drawn exactly as before. The input
rule does not follow a style into a custom component (the builder
established by reading that none of today's draws a text field) and
does not resolve a constant that is shadowed in a nested scope (C-79).

### The third push of phase 35 (2026-12-27)

Under the Chairperson's answer of 2026-12-27 ("approved to push phase
35"), the CTO pushed `8ccb77f..7c4fce9` (seven commits: 0a30df5,
0fe9f36, e9383a8, 3f72057, 2bd16fe, 7829c12, 7c4fce9). The checks
before it, all on 7c4fce9: the whole offline runner in the main
checkout, ALL GREEN (engine 1,636; app 15,848 across 86 suites;
repository suites 3,656 across 21; 116 steps, 2 skipped; 343 s); the
secret scan of each of the seven commits' whole trees, clean; the
CTO's own search of the 6,555 added lines and the 291 lines of the
seven messages for pairing links, session keys, API keys, uuid-shaped
strings, runs of 64 hex characters, long URL paths, paths under the
secrets folder, the user's name and address and the private matter of
H-04: nothing, except 308 runs of 64 hex characters, which are the 308
hashes of declaration texts in app/scripts/fixtures/aa-split-before.json
(one per declaration, counted against the fixture); no commit from
before the rebuild of 2026-12-26 reachable from main. CI on the pushed
commit completed with success (Linux) at 07:47 UTC, which also ran
there for the first time the suites check-wipe-check,
check-network-scope and check-aa-split, slice 7's split module and
slice 13's second and third batches.

### p35-s13d (2026-12-27): the font sizes of Swap, Approvals, Sessions, Upgrade account and Passkey named by the type scale (stage 3, slice 13, fourth batch; commit 4a3b608)

The builder of the first three batches, on Opus.

**What changed.** The 96 font sizes written as numbers in eight files
are steps of the type scale: SwapScreen, ApprovalsScreen,
SessionsScreen, DcaViews, UpgradeAccountScreen, PasskeyScreen, and the
components DelegationViews (the EIP-7702 notice, which Send draws too)
and SessionGrantViews (the grant review, which the WalletConnect sheet
draws too). Seventeen weights come from their step where they were
already the step's. Five of the sizes are the monospace value of each
screen's row helper, written on the element (`monoFont ? { … fontSize:
13 }`) and named there, as the first batch did in StakingViews; no
exact-JSX pin names those lines. The list holds 35 files and 174
places; the baseline falls: fontSize 368 → 272, fontWeight 181 → 164.

**What looks different: five titles,** each by a row of the look
reviewer's table that earlier batches follow:

| File | Element | From | To |
|---|---|---|---|
| SwapScreen | the step header ("Step 1 of 2 — Approve", "Step 2 of 2 — Swap", the smart-account review's title) | 17 | 18 |
| SwapScreen | the success title ("Swap sent ✓", "Swap sent to bundler ✓") | 26 | 24 |
| ApprovalsScreen | the section titles ("Active approvals", "Could not confirm") | 17 | 18 |
| ApprovalsScreen | the success title ("Revoke sent ✓") | 22 | 24 |
| UpgradeAccountScreen | the success title ("Sent ✓") | 22 | 24 |

Every other size was already a step's size. No text field moves: the
eighteen of the batch were at 15.

**Left at their step, because no row covers them.** The per-call
header of the grant review (15, weight 600: the card-title row is for
bold titles, and following it would change the weight too) and the
network badges at 13, 14 and 15 (the tag row is for 10 and 11). They
are questions for the reviewers of the look, not decisions of this
batch (C-90).

**Checks.** check-type-scale 58 → 71. The rule on text fields now
follows a style that is handed to a component of the app into that
component, one level deep: it reports a place handed to a component
whose function draws a text field, and a place handed to a component
it cannot read. It still does not look deeper than one level or
resolve a constant shadowed in a nested scope (C-79).

**The CTO's review.** Classified every changed hunk under app/src with
a script of its own that resolves each token to its value: 64 hunks,
59 identical in value (sizes and weights), 5 with a changed size,
which are the five rows above, and none of any other kind. Ran
check-type-scale, check-ui-home, check-ui-text, check-source-query,
check-swap and check-approvals on the batch over 7c4fce9. Planted
twelve mutations, all caught by named checks: a place at the wrong
step; the step title back at 17 as a number; a weight taken from
another step; a kept weight changed; the row helper's size as a number
again and at another step; an input at callout; a line height changed;
the grant review's header moved to headline; a new size as a number in
a finished file; the footnote step moved in the tokens; a font style
handed to the note field's component.

Whole offline runner on the batch: ALL GREEN (engine 1,636; app 15,861
across 86 suites; repository suites 3,656 across 21; 406 s).

**Not verified.** Nothing was seen on a device: whether an 18 dp or
24 dp title wraps where it did not, in English or in Spanish, and
that everything else on these screens is drawn as before. The success
titles can be seen only after a send.

### p35-s13e (2026-12-27): the font sizes of Activity, NFTs, Tokens, Solana tokens, Portfolio's views and Insights named by the type scale (stage 3, slice 13, fifth batch; commit 5fabb1f)

The builder of the first four batches, on Opus.

**What changed.** The 60 font sizes written as numbers in seven files
are steps of the type scale: ActivityScreen, NftsScreen, TokensScreen,
SolanaTokensScreen, SolanaTokenSendScreen, PortfolioViews and
InsightsScreen. Thirteen weights come from their step where they were
already the step's. The list holds 42 files and 234 places; the
baseline falls: fontSize 272 → 212, fontWeight 164 → 151.

**What looks different: six sizes.**

| File | Element | From | To | In a list row? |
|---|---|---|---|---|
| ActivityScreen | the header of the note sheet ("Add note", "Edit note") | 17 | 18 | no |
| ActivityScreen | the status chips ("smart account", "with smart account", "failed", "pending"), weight unchanged | 10 | 11 | yes, every history row |
| NftsScreen | each collection's header in the list | 17 | 18 | a header item, at most two lines |
| TokensScreen | the three text fields of "add token" | 14 | 15 | no |
| SolanaTokensScreen | the three text fields of "add token" | 14 | 15 | no |
| SolanaTokenSendScreen | recipient and amount | 14 | 15 | no |

The note sheet's header is the one place where the table is not
followed as written (it says 20, which is 3 dp, over its own limit of
2): it has a row of its own in the suite, which says so and which the
suite refuses for any other place (C-90, point 2, closed by this).

**To be looked at first on a device.** Activity's chips sit beside
each other in the row's right column (at most 150 wide), their text
may wrap, and nothing limits it to one line: whether "with smart
account" beside "pending" at 11 wraps and makes a history row taller,
in English and in Spanish.

**Left untouched, for the reviewers of the look (C-90).** Three files
of the builder's plan each hold a size that is no step's and that no
row covers, so by the CTO's rule they keep their numbers and stay out
of the list: the NFT's name on its detail screen (NftDetailScreen, 22
bold; the steps 20 and 24 are each 2 dp away), the placeholder glyph
of an NFT image (NftImage, 22) and Portfolio's net-worth figure
(PortfolioScreen, 28 bold; 24 and 32 are each 4 dp away).

**Checks.** check-type-scale 71 → 82: the tag row; the departing row
for the one modal title, with its limit to one place; mutations of the
tree, the tokens and the list.

**The CTO's review.** The same classification as for the fourth batch:
51 hunks under app/src, 7 imports, 38 identical in value, 6 with a
changed size, which are the six rows above, none of any other kind.
Ran check-type-scale, check-ui-home, check-source-query,
check-activity, check-nfts and check-tokens on the batch over 4a3b608.
Ten mutations of the CTO's, all caught by named checks of
check-type-scale (two also by the baseline of check-source-query): a
chip back at 10 as a number; a chip given the tag step's weight; the
modal title at the table's 20; the NFT group title at another step; a
text field of Tokens back at 14; another property of a text field's
style changed; a place of Insights at the next step; a new size on an
element of the Portfolio views; a row title's weight changed; a text
field of Solana token send drawn with another style.

Whole offline runner on the batch: ALL GREEN (engine 1,636; app 15,872
across 86 suites; repository suites 3,656 across 21; 351 s).

**Not verified.** Nothing was seen on a device.

### p35-s8 (2026-12-27): no smart-account operation reaches the bundler without the lane guard; the guardian recovery submission gains the guard (stage 3, slice 8; WAL-6; commit 2793bf0)

A builder on Opus, in two rounds; the second changed checks only.

**The debt.** Every smart-account operation goes through one
function, `submitWithPendingRecord` (app/src/wallet/aa-submit.ts since
slice 7), but the guard that refuses an operation while an earlier
operation of this phone still holds its lane was called by each caller
on its own. One caller, the guardian recovery submission
(app/src/wallet/recovery.ts `submitGuardianRecovery`), did not call it,
and the check before the device prompt did not run it for a guardian
quote either, because that quote's lane was never registered. The
census counted six callers of the funnel; there are five (Send's
`sendAa`, passkeys, cold signing, sessions, guardian recovery).

**The repair.** The guard (`assertAaLaneFree`) now resolves with a
lane decision (`AaLaneDecision`: the lane it found free, frozen, with
this phone's operations on that lane that read as dropped), and keeps
each decision it made in a set of the module. The funnel takes the
decision as a required second argument, accepts only a decision of
that set, removes it (so each is used once) and refuses anything else
with an existing sentence before anything is recorded, counted or
handed over. Four callers keep their guard call where it was and pass
its answer on. The guardian path registers its lane where its quote is
made (so the existing check before the device prompt runs the guard
for it) and runs the guard at the submit, after the used-quote refusal
and before the quote is claimed.

**What behaves differently.** Only the guardian recovery, and only
towards refusing: a submission is refused, before the device prompt
and again at the submit, while an earlier submission of this phone on
the same guardian lane still waits (younger than ten minutes, or still
reported by the bundler) or while a young one could not be checked.
The refusal uses the existing sentences; no string is added; the
Approve a recovery screen already shows such refusals through the
shared describer. A refused quote is not used up: the same quote goes
out once the earlier operation is included or no longer reported.
Records on the account's root lane or on another guardian key do not
block. A guardian on another phone is not affected.

**What happened before, in the same case (from the code).** Nothing
in the app refused a second guardian submission at the same nonce; it
went to the bundler, which decided (a refusal, or a replacement when
the fees were enough higher). None of the bundlers' answers is
verified for a guardian operation.

**The case the CTO weighed before accepting.** While the bundler
keeps reporting an earlier submission that is never included, this
phone waits, as every other smart-account path has since phase 29.
Activity's card cannot remove such an operation, and "Send again" is
not offered for it. What the code leaves the user: another bundler
address in Settings (a bundler that does not report the earlier
operation makes the record read as dropped once it is older than ten
minutes), and another guardian's phone. The first is shown at the
level of the guard only (the bundler answering that it does not know
the operation), not through Settings and not on a device. The CTO
reads this as a delay and not as a recovery made impossible, because
the same rule already governs every send, the direction is towards
refusing, and a second submission at the same nonce was never certain
to be accepted before. It is reported to the Chairperson as a change
in a flow that handles keys (C-92).

**A limit of the design.** The funnel shows that the guard ran and
found a lane free, once, for this submission; it does not compare the
decision's lane with the operation it is then handed. A comparison
was left out on purpose: not every caller's recorded chain is shown to
be written the same way as the guard's, so a strict comparison could
refuse a path that works today. Each caller's own checks show that it
passes the decision of its own lane (C-92).

**Checks.** check-lanes 318 → 336, check-aa-split 30 → 38,
check-passkeys 193 → 198, check-cold-aa 141 → 146, check-sessions 223
→ 226, check-recovery 339 → 360, check-direct-revoke 102 → 104;
check-aa keeps its 571 with its direct calls of the funnel given a
decision. For each of the five callers: a mutant that removes the
guard from the funnel fails a named check of that caller, and so does
a mutant in which the caller passes a forged decision. The guardian
lane with stand-ins: registered for the recovered account on the
request's guardian key; free; waiting; held; dropped (the same quote
submits); unchecked; an old record without a nonce; other lanes; a
used quote refused as used, not as busy. The funnel refuses no
decision, a copy, a frozen literal and a used decision. The refusal of
a nonce read for another key, which only the text record of slice 7
held (C-79), has a check of behaviour with its mutant. check-aa-split
keeps every structural rule and names in lists of its own what this
slice added or changed (one export, three declarations, one piece of
state, four changed declarations, each of which must return to its
recorded text when its listed edits are undone); anything unlisted
still fails; the fixture is not recorded again.

**The CTO's review.** Read the whole source diff (six files, 170
lines). Ten planted mutations on the first round, nine caught by named
checks: the guardian guard on the root lane and for the wrong account;
the quote claimed before the guard; the decision listing the wrong
records; the session, passkey and cold-signing guards on another lane;
Send's guard ignoring the quote's own lane; the guard failing open
when a young record could not be checked. Not caught: the used-quote
refusal removed from the guardian submit. Three suites ended with an
uncaught error under these mutations (check-lanes, check-dca,
check-recurring) and one with no failing line at all
(check-direct-revoke). The second round pinned the refusal (two
checks, one mutant) and made the four suites fail by name and reach
their summary; its source is the first round's byte for byte (the same
patch id). The three mutations were planted again: all caught by name,
every suite with its summary. The builder also found and repaired a
mutant of check-lanes from an earlier phase that proved nothing (its
scenario answered the same on the real module).

Whole offline runner on the slice, on top of slice 13's fifth batch: ALL
GREEN (engine 1,636; app 15,934 across 86 suites; repository suites
3,656 across 21; 358 s).

**Not verified.** Nothing on a device: guardians are not set up on
the emulator's wallet (H-20), and a waiting operation needs a slow
bundler. What the bundlers in use answer to a second guardian
submission at the same nonce, and how long they keep reporting an
operation they do not include. That decisions never used (the checks
before a prompt make one each) are released by the runtime: they are
held weakly, which is not measured. The reused sentence of the
funnel's refusal says "Nothing was signed", which would be untrue on
the cold-signing path; only a programming error can reach it there.

### p35-s17 (2026-12-27): the Settings screen is split into section components, in one scroll as before (stage 3, slice 17; commits 8407405 and bf4a47c)

A builder on Opus, in one round, and one repair of a check by the
CTO in review. Two commits: the checks first, with no file under
app/src changed, then the move.

**The debt.** app/src/screens/SettingsScreen.tsx was 3,202 lines (the
architect's plan said 3,183): the route component with every section
of the screen written inside its one ScrollView, the rows of the
endpoint, indexer and smart-account sections, the app lock section,
the language section and the section of the user's own networks.
Twenty-seven check files and two fixtures read that one file by its
path (the plan said twenty-five).

**The first commit (8407405): the checks read the screen over all
of its parts.** app/scripts/screen-parts.mjs gains `isScreenPart`,
`partHolding`, `composedText`, `readScreen` and `gateBefore`.
`readScreen(appSource, 'Settings', 'ScrollView')` gives the screen as
one text in the order it draws: the JSX each section component returns
is written after its element in the route component's scroll and
taken out where it is written, so each piece is read once. Twenty-four
suites read that where they read the file. check-wipe-check places its
literal mutants in whichever part holds their anchor, accepts the one
taker of the wallet's wipe in any part of Settings while still
requiring exactly one in the whole app (with a mutant that adds a
second taker in a section), and audits the string accessor that
`useI18n` hands out, because the handler of a refused wipe now reaches
its `t` only through the hook. Three rules that guard a secret or a
deletion are asked by structure over every part of the screen, each
with mutants built from the syntax tree: the recovery phrase is
opened only after the device check on the phrase passed, on both
paths (check-key-import, 7 checks); a network the user added is
removed only after the device check whenever spending limits would be
deleted with it (check-custom-networks, 6); the phrase protection
upgrade starts only from the Protect button of its confirm dialog
(check-settings-protection, 5). Fifty-two checks in fifteen suites
that only pin how the present screen is wired carry the prefix
"wiring:" and a comment, so that a rebuild of the screen can tell them
from the rules it must keep.

**The second commit (bf4a47c): the move.** SettingsScreen.tsx is 554
lines. It keeps all of the screen's state, effects and handlers as
they were, the wipe (`onWipe`, `confirmWipe`, `wipeDeviceCheck`,
`wipeNow`, `onWipeRefused`) and the phrase reveal (`onReveal`) among
them, and its one ScrollView draws the sections in their order.
app/src/screens/settings/ holds twenty-five new section components
that only draw (every value arrives as a prop of the same name;
before its return a section reads the theme and the string accessor
and nothing else), the three components that existed already
(AppPinSection, LanguageSection, CustomNetworksSection), the
stylesheet (styles.ts), the shared fields (fields.tsx) and the type of
the route's navigation (types.ts). Every moved block is copied as
written, with its old indentation. No style value changes and no token
is applied (the plan's "tokens applied as it moves" was dropped by the
CTO before the build: a move that also changes the look cannot be
shown to be a move). The wallet's wipe is taken once, in the route
component; the Danger zone section is handed only `onWipe`. The
phrase protection section is drawn without a condition and returns the
conditional it was drawn under, so it draws nothing where it drew
nothing. The new check-settings-split (38) compares the parts with a
record of the screen before the move
(app/scripts/fixtures/settings-split-before.json: 30 children of the
scroll, 11 other outermost JSX trees, 62 named functions, 28 styles,
599 strings, one taker of the wipe): the scroll's children one for one
and in order, every function and the route component's statements
with their text, the styles, the strings, each section drawn once and
handed each value under its own name, and fifteen rows of values that
several places share. Four sweeps that listed only the top level of a
folder now read its subfolders, so that the sections do not silently
leave them: the scan for text outside the string table
(i18n-coverage-scan.mjs) and sweeps of check-approvals, check-lending
and check-notes (two).

**The CTO's review.** The patches as the builder gave them
(`git patch-id --stable` 476891002cff and 07dc9299f04e) applied
unchanged on top of slices 13e and 8. Three comparisons of the CTO's
own, none using the builder's suite: as multisets of lines, the old
file's 3,084 non-empty lines are all in the new files but nine (seven
declarations that gained `export`, and the two lines of the
conditional that the phrase protection section now returns), and
every added line is an import, a section's signature, props type,
preamble, element or plain prop, or a comment; every block of the old
file stands contiguously and in order in exactly one new file (2,961
lines in runs of four or more, the rest short runs between section
elements); and no name that was local to the old route component
reaches a new section through an import or a module-level name of the
same spelling (each arrives as a prop). `useI18n` returns the string
module's own `t`, `tx` and `localize`, so a section that reads them
from the hook calls the same functions. Thirteen mutations of the
CTO's, all caught: a wipe button that does nothing, a Hide button
that keeps the phrase, two sections swapped, a section that takes the
wallet itself, a style changed, the app lock section without its
scroll callback, another string id, a sentence outside the string
table (caught by the coverage scan in the new folder), a section
reporting its place under another id, a section drawn without its
condition, and three ways of weakening a device check.

**One hole found and repaired in review.** `gateBefore` accepted a
device check written inside an inner function that nobody waits for,
when the check stood under a condition, as it does for the removal of
a network: that mutation failed only check-settings-split's record of
the text, not the rule of check-custom-networks. The helper now counts
a gate only in the call's own function; check-screen-parts has a check
and a mutant of the helper for it (112 to 114), and the mutation fails
the rule by name. This is the CTO's change to the first commit, 30
lines added in two files, reviewed by nobody else.

**What behaves differently.** Nothing a user sees or hears is known to
change. The React tree has more component boundaries, and each section
subscribes to the theme and the language itself.

**Left for later (C-93).** The builder's classification of the
"wiring" marks was made mostly by two helper agents and checked by
count and by run, not judgement by judgement; the checks it was unsure
of are left unmarked, which is the safe side (an unmarked check reads
as a rule to keep). Several checks of what a section does when
pressed rest only on the record of the text (the wipe button's
`onWipe`, the app lock section's scroll callback, the id a section
reports its place under). The sections keep their old indentation.
Comments in other files (eight of them name SettingsScreen.tsx) still
point at the route file for code that now stands in a section file.

**Not verified.** Nothing was seen on a device: the whole scroll
before and after, in English and Spanish, the three positions other
screens open Settings at (Approvals and Insights at the network
endpoints, NFTs at the NFT indexer) and the app lock section's own
scroll.

Whole offline runner on the first commit: ALL GREEN (engine 1,636; app
15,975 across 86 suites; repository suites 3,656 across 21; 261 s).

Whole offline runner on the second commit: ALL GREEN (engine 1,636; app
16,013 across 87 suites; repository suites 3,656 across 21; 306 s).

### The fourth push of phase 35 (2026-12-27)

Under the Chairperson's answer of 2026-12-27 ("approved to push phase
35"), the CTO pushed `7c4fce9..e8a556a` (six commits: 4a3b608,
5fabb1f, 2793bf0, 8407405, bf4a47c, e8a556a). The checks before it,
all on e8a556a: the whole offline runner in the main checkout, ALL
GREEN (engine 1,636; app 16,013 across 87 suites; repository suites
3,656 across 21; 117 steps, 2 skipped; 339 s); the secret scan of each
of the six commits' whole trees, clean; the CTO's own search of the
7,938 added lines and the 268 lines of the six messages for pairing
links, session keys, API keys, uuid-shaped strings, runs of 64 hex
characters, long URL paths, paths under the secrets folder, the user's
name and address and the private matter of H-04: nothing; no commit
from before the rebuild of 2026-12-26 reachable from main. CI on the
pushed commit completed with success (Linux) at 09:53 UTC, which also
ran there for the first time check-settings-split, the split Settings
screen, slice 8's funnel and slice 13's fourth and fifth batches.

### p35-s13f (2026-12-27): the font sizes of twenty-six more screens and components named by the type scale (stage 3, slice 13, sixth batch; commit 83dccb3)

A new builder on Opus (the builder of the first five batches had
grown too large to continue cheaply), from the suite's header, the
contributing guide and the last two batches as models.

**What was built.** The 113 font sizes written as numbers in
twenty-six files are steps of the type scale. Under components/:
AccountsSection, BitcoinSignetBanner, Contacts, ImportedKeyReveal,
NotificationScheduler, PaymentRequestViews, PinCostMeasurement,
PriceAlertMonitor, QrScanner, RecurringDueBanner, SolanaDevnetBanner,
SubscriptionKeyHandover, WatchOnlyGate and WcApprovalSheet. Under
screens/: Backup, Browser, ConfirmBackup, Connections, Contacts,
ImportKey, Import, Inbox, PriceAlerts, ProveOwnership,
RecordsBackupSection and SpendingLimits. Twenty-four weights come from
their step; the others stay written. The list holds 68 files and 347
places; check-type-scale went from 82 to 101 with nineteen mutations;
the baseline fell from 212 to 99 (fontSize) and from 151 to 127
(fontWeight). No row was added to the table.

**The ten sizes that change on screen, each by a row of the look
review's table.**

| File | What | Before | Now | May wrap |
|---|---|---|---|---|
| ImportScreen | the recovery phrase box (the typed text) | 16 | 15 | it wraps by design |
| PriceAlertsScreen | the price field | 16 | 15 | no |
| AccountsSection | the four name and address fields of the accounts section in Settings | 14 | 15 | no; a long address scrolls |
| Contacts | "Contact name" under "Save as contact", on Send's result view | 14 | 15 | no |
| ContactsScreen | the rename, name and address fields | 14 | 15 | no |
| ConnectionsScreen | the WalletConnect pairing link field | 14 | 15 | no |
| ProveOwnershipScreen | "Challenge" and "Site" | 14 | 15 | the challenge wraps by design |
| BrowserScreen | each site card's name, weight 600 kept | 15 | 16 | yes, it limits no lines |
| ConnectionsScreen | each connected app's name, weight 600 kept | 15 | 16 | yes, it limits no lines |
| SpendingLimitsScreen | the three section titles, weight 600 kept | 17 | 18 | yes, with a long network name or in Spanish |

The recovery phrase box is in a flow that handles keys; only the size
of its text changes, by the rule that every text field of a finished
file is drawn at the body step. The approval sheet of WalletConnect
keeps every size and weight. The lock gate is not touched.

**Left untouched, for the reviewers of the look (C-90).** Files that
hold a size which is no step's and which no row of the suite covers
stay out of the list whole: the account switcher (10 places; the
account name in Home's header at 17 and the sheet title at 22), the
lock gate (7; its title, pad dots and pad keys at 22; its passphrase
field at 16 would have to go to 15 when the file is finished), Receive
(7; the chain name at 22), Welcome (3; the logo at 56), and the three
known before. The look review's own table has a row for modal titles
of 20 and 22 that names the account switcher and the lock gate, while
its scale puts the lock screen's title at another step; the suite
carries no such row, and the CTO adds none before the reviewers have
settled the lock gate, which is where the PIN is entered. Outside the
two folders, numbers remain in app/src/components.tsx (5, pinned by
check-ui-home), WalletConnectContext.tsx (3), connectivity.ts (2) and
App.tsx (3).

**The CTO's review.** The patch as given (`git patch-id --stable`
1bce81b60771) applied unchanged on e8a556a. The CTO's classifier of
hunks, which resolves each token to its value: 128 hunks of source,
26 imports, 92 identical in value, 10 moved (the ten above), none of
any other kind. Eleven mutations of the CTO's: ten caught by named
checks (a size back as a number in two files; a place at the next
step; a title at another step of the same weight; a card title named
by another step that draws the same size and weight; another property
of a text field's style changed; a new literal on an element; a
section title's weight changed; a text field at another step; a
weight written where the list says it is the step's); one was no
mutation (a second style of the same step given to a text field,
which the element's own style overrides).

**Left of slice 13.** Home and Send, in a batch of their own; the
stylesheet of Settings (14 places), once check-settings-split reads a
token as the number the list records for its place; the files above
that wait for the reviewers.

**Not verified.** Nothing was seen on a device: the ten moves, first
whether the card titles of Browser and Connections and the section
titles of Spending limits wrap, and the height of the fields at 15.

Whole offline runner on the batch: ALL GREEN (engine 1,636; app 16,032
across 87 suites; repository suites 3,656 across 21; 268 s).

### p35-emu2 (2026-12-27): on the emulator, the device check before the wipe, the test-network banner and its marks, and the slices 5, 6 and 13 (first two batches)

One agent on Opus drove the emulator from 07:00 to 09:53 UTC on the
code of 3f72057 (brief: .local/p35/BRIEF-emu2.md; evidence, masked, in
.local/p35/emu2/, mode 700). It changed no tracked file. Metro on port
8081 now serves the real wallet from the worktree wt-app45
(docs/DEVICE_STATE.md).

**The wipe, on the development build's throwaway wallet only.** The
focused package was read before every press in that build's Settings
and was the development build's each time. The first two dialogs are
as before ("Wipe wallet?", then "Are you absolutely sure?"). The last
"Wipe wallet" now brings the system prompt "Approve wiping the wallet
from this device". Cancelled: the alert "Not wiped" with
"Authentication cancelled. Nothing was removed: the wallet and its
records are still on this device.", and the account, contacts and
balances were as before. A wrong finger: the prompt says "Not
recognized" and stays open; the app says nothing until the prompt is
cancelled, then shows the same alert; nothing removed. The right
finger, at 08:20:55 UTC: the build's first-run screen. The throwaway
wallet 0x6a4A70e6E77F203a1A144169642D400B126D1F3b held no test coins,
so nothing was sent back. The prompt's second button reads "Use PIN"
(the device's own), not "Cancel". The system prompt cannot be
captured (the captures are empty files); it was read through the
interface dump and the device log. The wipe was not started on the
real wallet.

**The banner, word for word.** Real wallet, the other switches off:
"TESTNET — Ethereum Sepolia is a test network: amounts on it are test
ETH, not real funds. Bitcoin, Dogecoin and Solana are on their main
networks: real funds." With Solana devnet on (development build): "…
Solana is on its test network (devnet). Bitcoin and Dogecoin are on
their main networks: real funds." With both on: "… Bitcoin and Solana
are on their test networks (signet and devnet). Dogecoin is on its main
network: real funds." With the Ethereum choice off and Bitcoin signet on
there is no banner; the marks on the cards remain. The three-line banner
is 171 px tall against 130 px before (41 px, about 15.6 dp, more); the
four-line forms (a switch of the development build on, or Spanish) are
one line, 41 px, taller again. On Send for Bitcoin with the keyboard
open the banner sits above the keyboard, the focused field stays visible
above it, and Review is hidden behind it until one scroll. The last line
of Settings stays reachable above it.

**The marks.** "Main network · real funds" and "Test network" are on
the Bitcoin, Dogecoin and Solana cards of Home, on Receive and on
Send; none wraps; each adds one line (47 px). TalkBack reads the
Bitcoin card as "Bitcoin, bc1qqg3ght…pze8n2pl, Main network, real
funds. Button. Opens the Bitcoin receive screen". With Hide amounts on
the marks stay. In the dark theme the main-network mark was seen; the
dark "Test network" mark was NOT seen (it exists only where a switch
is on, which was looked at in the light theme before the wipe).

**The slices.** After the reload there was no red screen and no
warning box, and the account list of Settings was the list from before
with no notice of an unreadable list (slice 6). Compared with captures
taken before the reload, Home's top, Guardians, Recover account, Owner
rotation, Inheritance, Multisig, Approve recovery, Activity and Cold
sign are identical (two at a different scroll offset); Home's coin
cards, Receive and Send differ by the marks and the banner alone.
Compared with the captures of p35-emu1: on Staking, Bridge, Handle and
Lend the titles that moved to 18 dp and the card titles at 16 dp take
the same number of lines as before, and nothing below them moves by
more than 9 px. In Spanish no header was cut; the review header of
Bridge takes two lines as in English. NOT SEEN: the success titles at
24 dp (nothing was sent from those screens) and the pending card of
Activity (the one operation settled while its success screen was
open).

**The one send.** From Account 1's smart account on Ethereum Sepolia,
0.000001 test USDC to the dev EOA, the fee paid in test ETH from the
account's EntryPoint deposit (the agent's choice; the brief capped a
fee in test USDC at 0.25). Review showed the bundler's estimate as
passed; the device prompt read "Approve sending 0.000001 USDC from
your smart account"; "Included on-chain — succeeded" eleven seconds
after "Sent to bundler". The CTO read it again on four public nodes:
the transfer of 1 unit in block 12422203 (08:59:36 UTC), receipt
status 1; afterwards the smart account holds 17.134805 test USDC and
its EntryPoint deposit is 0.000470521290470942 test ETH (the fee was
0.000000073080504136), its EntryPoint nonce for key 0 is 70, and the
dev EOA holds 23.122599 test USDC and its test ETH as before.

**Findings (C-91, C-82).** (1) Send for Bitcoin still says "The TESTNET
banner at the bottom of the screen is about the Ethereum network chosen
in Settings → Developer, not about this send.", which the banner's
second sentence now partly contradicts. (2) In Spanish the banner begins
"RED DE PRUEBA:" and takes four lines; the step title of Lend's review
has a colon where English has a dash; some rows of Staking's review are
still English; one fee label of Bridge and the network pill wrap onto
two lines. (3) A wrong finger at the wipe's prompt gives no word from
the app until the prompt is closed. (4) The taller banner covers more of
a form while the keyboard is open.

**The device as left.** Expo Go in front on the real wallet's Home:
Account 1, Ethereum Sepolia, English (the language setting "System"),
light theme, Hide amounts off, TalkBack off, every accessibility
setting as found, only port 8081 forwarded, no WalletConnect
connection. The test network was set to Arbitrum Sepolia for Lend and
back; the language to Español and back; the system's dark mode on and
back. The development build shows its first-run screen. Nothing
listens on port 8082.

### p35-s13g (2026-12-27): the font sizes of Home, Send and the Settings stylesheet named by the type scale (stage 3, slice 13, seventh batch; commit 273e4df)

A new builder on Opus, from the suite's header, the contributing guide
and the sixth batch as a model. It handed back three stacked patches
(Home with components.tsx, Send, the Settings stylesheet), so that each
could be taken alone; all three were taken, as one commit.

**What was built.** The 49 font sizes written as numbers in four files
are steps of the type scale: HomeScreen.tsx (15 places), components.tsx
(5: the readiness card and the grid of phrase words), SendScreen.tsx
(15: 14 in its stylesheet and the monospace style of a confirm row)
and app/src/screens/settings/styles.ts (14). Seven weights come from
their step (Home's balance and token badge; Send's row value,
smart-account tag and success title; Settings' section title and
sub-title); every other weight stays written. No section file of
Settings and not SettingsScreen.tsx is touched. In Send, which moves
funds, nothing changes but the naming of font sizes and of three
weights. The list holds 72 files and 396 places; the baseline fell
from 99 to 50 (fontSize) and from 127 to 120 (fontWeight).

**The six sizes that change on screen, each by a row of the look
review's table.**

| File | What | Before | Now | May wrap or be cut |
|---|---|---|---|---|
| HomeScreen | the chain name on each chain card, on the Bitcoin signet card and on the cards of chains with no account; weight 600 kept | 17 | 18 | it wraps (no line limit) |
| HomeScreen | the stale-price note under a balance ("price may be outdated", "price from 12 min ago"), italic | 10 | 12 | one line in a cell at most 140 wide: it can end in an ellipsis sooner |
| HomeScreen | the token symbol in a token row's badge | 10 | 11 | one line in a pill 36 to 72 wide: a long symbol ends in an ellipsis sooner |
| SendScreen | the success titles "Sent ✓" and "Sent to bundler ✓" | 26 | 24 | it wraps (a centred header) |
| SendScreen | the smart-account tag ("EXPERIMENTAL · ERC-4337 smart account · …" on the confirm view; "EXPERIMENTAL" beside the switch on the form); weight and letter spacing kept | 10 | 11 | no line limit: the long tag may wrap, the short one may squeeze its row |
| settings/styles.ts | the typed text of every text field of Settings | 14 | 15 | single-line fields; a long address scrolls |

The text fields of Settings that move are the three of the network
endpoints section, the shared field of the sections (AaField in
settings/fields.tsx: the five smart-account fields and the fields of
the history indexer, the NFT indexer, prices, swaps and WalletConnect
sections), the fields of a network the user adds, and the two fields
of the app lock section in which words of the recovery phrase are
typed. The last are in a flow that handles keys; only the size of the
typed text changes,
by the rule that every text field of a finished file is drawn at the
body step. Send's own fields were at 15 already.

**Two new rows of the table, each for one place.** "Home chain name"
(17 to title3, the weight of 600 kept) and "stale-price note" (10 to
caption). Both are the look review's own rows
(.local/p35/uxd/review-look.md, section 6.5: "fontSize 17 on section
titles and chain name | 18 (`title3`) | … Home chain name" and
"fontSize 10, 11 | 11 (`tag`) | Home token badge, fiatStale
(stale-price note moves to `caption` 12), Activity chip, Send AA
tag"). Each names its one place in `only`, and the suite refuses the
row for any other.

**A rule of the suite gained an exception.** Rule 4 of
check-type-scale says that a size which is no step's goes to a nearest
step. The stale-price note goes from 10 to 12 although the tag step
(11) is nearer, because the reviewers' table says so. The row carries
`nearest: false`, and the rule is waived only for a place that the
row's `only` list names: a mutant that uses the row for Activity's
chip is refused twice (by `only`, and by the nearest-step rule, which
is not waived there). The CTO accepted the exception instead of
putting the note at 11, since the reviewers decide the look
(the Chairperson, 2026-12-26) and their table names this place and
this size.

**The checks.** check-type-scale went from 101 to 150 (49 new checks,
each a mutant of the tree, of the scale or of the list). check-ui-home,
which pinned the stylesheet of components.tsx, went from 60 to 65: the
styles of components.tsx are compared with their steps read as loaded
and with the list's moves (none there), Button's and WarningBox's as
written. check-settings-split went from 38 to 52: rule 4 reads a step of
the type scale in the stylesheet as the number or weight the list
records as `before` for that place, and reports a place the list does
not hold, a step the list does not name for it, a type scale not taken
from theme-tokens.ts, a size drawn other than before unless the list
records the move with a row, and a weight drawn other than before; its
record of the screen before the split (settings-split-before.json) is
unchanged, so the list is held to an independent record. Four weakened
copies of that rule each make the suite fail.

**The CTO's review.** The three patches applied unchanged on 980123f
(`git patch-id --stable` f7e9ed885296, 21291027dd98, 534d20ff74be),
and the tree was the builder's. The CTO's classifier of hunks: 53
hunks of source, 4 imports, 43 identical in value, 6 moved (the six
above), none of any other kind. The two rows were compared with the
look review's lines. Sixteen mutations of the CTO's, none of them the
builder's, all caught by named checks: the chain name at another
step; the stale-price note at another step; a kept weight changed; a
weight written where the list says it is the step's; two places at
the next step, one of them the monospace style written on an element;
a new literal on an element of Send and one on a text field of
Settings; the letter spacing of Send's tag changed (caught by the
list's record of a place's other properties); a weight taken from
another step; the app lock section's word field given another style;
a place of components.tsx at another step; and three changes of the
list (the stale-price note under the tag row; the token badge moved
under the stale-price row; a move rewritten as no move). The CTO
changed one thing: two parentheses in a row in the header comment of
check-ui-home were made one sentence (the commit's patch id is
eec5217e36e0).

**Left of slice 13.** The files that wait for the reviewers of the
look, which stay out of the list: the account switcher (10 places),
the lock gate (7), Receive (7), NftDetail (7), Portfolio (6), Welcome
(3) and NftImage (2). Numbers also remain in WalletConnectContext.tsx
(3), connectivity.ts (2) and App.tsx (3); those 50 are the whole
baseline. The Text piece of point 3 of C-90 is still not used.

**Not verified.** Nothing of this batch was seen on a device (pass
p35-emu3 ran on the commit before it): the chain names at 18, in
English and Spanish; whether the stale-price note at 12 is cut in its
cell, which matters because the note is a caution; the token badges
at 11 with a long symbol; Send's tag at 11 on the confirm view and
beside the switch; the success titles at 24; the fields of Settings
at 15.

Whole offline runner on the batch: ALL GREEN (engine 1,636; app 16,100
across 87 suites; repository suites 3,656 across 21; 448 s).

### p35-s9 (2026-12-27): the smart-account module split into a family of seven files (stage 3, slice 9; commits ddeb5d8, 0db615a and 8097687)

A builder on Opus, with the architect's plan, slice 7's record and the
three lessons given to every builder. It handed back three stacked
patches, each with the whole runner green on its own commit; the CTO
took the three as three commits.

**What was built.** The code of app/src/wallet/aa.ts (6,046 lines
after slice 7) lies in six files besides aa.ts, and aa.ts exports
every name again, so that no importer changed:

| File | Lines | Declarations | What it holds |
|---|---|---|---|
| aa-config.ts | 1,914 | 101 | the configuration of each chain, how it is stored, the readiness gate, the verification before anything is saved, the bundler's fee floor and the gas margins, the setters |
| aa-client.ts | 1,164 | 30 | the client construction, the shape of a quote, the clients of the two USDC-fee routes |
| aa-wording.ts | 562 | 34 | the wording of a smart-account send |
| aa-display.ts | 329 | 17 | the smart-account address for display, the receipt inspection |
| aa-cold.ts | 145 | 9 | the cold-owner client and its refusals |
| aa-submit.ts | 1,287 | 56 | as since slices 7 and 8: the funnel, the lane guard, the planning of parallel sends |
| aa.ts | 2,376 | 64 | the send path itself (the calls, the quote bookkeeping, sendAa, the signature as the smart account, the preview notes, the description of errors) and the names of the others |

The first commit moves the configuration, the second the client and
the cold-owner client, the third the wording and the display. Nothing
but import statements, export clauses and comments differs from the
code before.

**Where the plan was not followed, and why.** The architect's plan
made aa.ts a file of exports only and put the send path into
aa-client.ts. That would make a cycle at run time: the display module
builds a client (aa-client.ts), and the send path forgets a displayed
address (aa-display.ts). So the send path stays in aa.ts. A file of
its own for it (aa-send.ts) would avoid the cycle and is not in the
plan; it is left as a possible later slice. The plan's line ranges
also left out the types and storage of the configuration (they went
to aa-config.ts, with the paymaster setters, which use its private
read and write functions), and its counts were off (it gave 249
exports and 34 suites that name aa.ts; the record holds 250 exports,
and 36 suites name the file, 16 of which read its text, find a
function in it or mutate it).

**The module order.** No file of the family loads aa.ts. Each loads at
run time only files that come before it in the order aa-submit,
aa-config, aa-client, aa-wording, aa-display, aa-cold, and takes types
from a later one only in a whole `import type` statement, which both
Node's type stripping and the bundle's transform erase. aa.ts imports
the family after all its other imports and keeps four imports only so
that the app's other modules are evaluated in the order they were
(store-keys.ts, account-ids.ts, endpoint-url.ts and
zerodev-provider-route.ts).

**The checks.** check-aa-split (38 before, 80 now) holds the family to
the record taken before slice 7 (fixtures/aa-split-before.json,
unchanged: 250 exports, 308 declarations, 11 pieces of module state,
33 files in the evaluation order): the same exports of the same
kinds, each declaration once with its text from before and in its
earlier order, each piece of state once, no cycle, the same order of
evaluation with the family's files added just before aa.ts. Two of
its rules were rewritten for more than two files, none loosened: a
file may take from aa.ts only a type that aa.ts still declares, and
every edge of the family that points at a later file must be
type-only. `writeModuleCopies` of harness.mjs now points every copy's
relative imports, the bare ones included, at the copies of the other
copied modules, so that a mutant of the family is one instance of the
whole family (check-harness 83 to 88). check-source-query gained a
check that `findExported` gives, for every function aa.ts exports
again, the node `findFunction` gives in its home. The sixteen suites
that read the text of aa.ts read the family: check-home's "one write
path" now requires exactly one file that writes the configuration and
is shown with a second write planted in each file; check-token-gas,
check-pending, check-aa, check-readiness, check-storage-seam and
check-aa-kernel find their code through the re-exports. In check-aa,
check-cold-aa, check-multisig and check-passkeys a mutant that cannot
be built is now a FAIL line and the suite reaches its summary;
check-cold-aa used to end in an uncaught error there. The record of
what the source query cannot follow (blind-spots.json) changed in five
lines (one added, four changed): AaFundingError and AaFeeRoseError,
which aa.ts now exports again from another file, are listed as an
imported value where they were a variable; they were not followed
before either.

**The CTO's review.** The three patches applied unchanged on the
seventh batch of slice 13 (`git patch-id --stable` 9f9afaf64307,
788075937ba2, 13f1e9fe8dea). The CTO's own comparisons, none of them
using the builder's suite:

- Every top-level statement of aa.ts and aa-submit.ts before (311) is
  in the family once, with its text, its `export` keyword and its
  place in the order unchanged; none is new and none is twice.
- Lines: the 30 lines that are gone are import specifiers aa.ts no
  longer needs and comments that were rewritten; every line gained is
  an import, an export clause or a comment.
- Every name a file of the family imports from outside (163) is the
  same export of the same module that aa.ts or aa-submit.ts imported
  under that name before; every name it takes from the family (110)
  is declared in the file it is taken from, under its own name; every
  use of a family name outside its home (111) is imported from its
  home. One name looked like an exception and is none: `gwei` in
  aa-wording.ts is a parameter of aaWorstCaseSentence.
- The run-time edges of the family, read from the import and export
  statements, have no cycle.
- The 32 modules of the app that aa.ts reaches are evaluated in the
  same order as before (a depth-first walk of the static imports).

**The CTO's mutations.** Twelve, none of them the builder's, all
caught: a name that aa.ts no longer exports again (check-aa-split,
and the suites that import it stop); a second address cache made in
another file (the state rule); aa-config.ts loading aa-client.ts at
run time (the import rule); the cold-owner refusal for an account that
is not Kernel removed (the text record, and check-cold-aa by
behaviour); a bare import of aa.ts removed (the evaluation order);
the forgetting of one displayed address made to forget nothing (the
text record, and check-aa-split's check that the cache aa.ts empties
is the one aa-display.ts reads); isAaConfigured no
longer asking the readiness gate (the text record, check-aa and
check-readiness); a sentence of the wording changed (the text record,
check-aa and check-token-gas); the types of aa-submit.ts taken with
inline type specifiers, which makes Node load aa-client.ts (the
import rule); the cold-owner names exported as types only (the export
kinds); another function exported under the name setAaPaymaster (the
export origin, check-aa and check-readiness by behaviour); and a
quote claimed for submission no longer remembered, in the send path
that stays in aa.ts (the text record, and check-aa, check-cold-aa and
check-token-gas by behaviour).

**One difference found by the CTO, judged harmless.** aa.ts no longer
imports a value from the package @shiba-wallet/core, so that package
is no longer loaded directly before @shiba-wallet/chains-evm; it is
now first loaded by chains-evm's own imports, or by a module loaded
earlier when aa.ts is not the first module of the app to load. The
builder's report called it "already loaded earlier", which the walk
of aa.ts alone does not show. The two are library packages of this
repository; the CTO knows of no code in them that runs at load time
and depends on the other's order, and has not searched for one
exhaustively. The suite's order check covers the app's modules, not
packages.

**What stays loose.** check-readiness reads text, and aa-submit.ts
names 'cold-aa' as an origin of an operation, so removing the cold
gate's feature check is not caught there; check-cold-aa catches it by
behaviour (the CTO's mutation of the cold refusal, above, is of the
same kind). This looseness is as old as the file's first split.
Documents that cite aa.ts by line or name a private function of it
were brought up to date with the records of this slice where the CTO
found them: the audit scope (docs/AUDIT_SCOPE.md, which now names the
family and the file of each function it lists),
docs/AGENT_MANDATE_FEATURE.md, docs/LENDING_VAULTS.md and one comment
of scripts/testnet/cold-userop-smoke.mjs. The records of phases keep
their citations as written.

**Not verified.** Nothing was seen on a device: the bundle was built
by the runner's bundle step and its transform was read under Node,
not in Metro on the emulator. A smart-account send on the emulator
after this slice is owed (C-82).

Whole offline runner: ALL GREEN on each of the three commits (engine
1,636 and repository suites 3,656 across 21 each time; app 16,130,
16,140 and 16,152 across 87 suites; 360 s, 393 s and 369 s). The first
run on the first commit's tree had one failure: an engine test of
packages/chains-evm ("buildUnsignedOperation signs, byte for byte, …")
ran into its limit of 5 seconds, at 5,259 ms, while the CTO's mutations
ran beside the runner. Nothing of the slice is under packages/, and the
same tree, run again alone, was green; that run is the one counted
(C-94).

### The fifth push of phase 35 (2026-12-27)

Under the Chairperson's answer of 2026-12-27 ("approved to push phase
35"), the CTO pushed `e8a556a..e92e30a` (seven commits: 83dccb3,
980123f, 273e4df, ddeb5d8, 0db615a, 8097687, e92e30a). The checks
before it, all on e92e30a: the whole offline runner in the main
checkout, ALL GREEN (engine 1,636; app 16,152 across 87 suites;
repository suites 3,656 across 21; 117 steps, 2 skipped; 339 s); the
secret scan of each of the seven commits' whole trees, clean; the
CTO's own search of the 6,875 added lines and the 286 lines of the
seven messages for pairing links, session keys, API keys, uuid-shaped
strings, runs of 64 hex characters, long URL paths, paths under the
secrets folder, the user's name and address and the private matter of
H-04: nothing but two lines with 64 hex characters, which are the
placeholder signature values EIP7702_STUB_R and EIP7702_STUB_S that
slice 9 moved from aa.ts, where they were public already, into
aa-client.ts; no commit from before the rebuild of 2026-12-26
reachable from main. CI on the pushed commit completed with
success (Linux) at 12:05 UTC, which also ran there for the first time
the smart-account family of seven files with check-aa-split's 80
checks, and slice 13's sixth and seventh batches. The engine test
that ran into its time limit once on this machine (C-94) passed
there.

### p35-s10a (2026-12-27): the sentences of the broadcast outcomes and of the pending list live only in the string table (stage 3, slice 10, first part; commit 82fc4b5)

A builder on Opus, with the architect's plan and the three lessons
given to every builder. The CTO asked for the first part of slice 10
alone, to settle the pattern on two modules before the others follow.

**What was built.** Two wallet modules exported 23 sentences twice: as
an English constant and as an entry of the string table with the same
English, with a check of check-i18n that kept the two equal. The
constants are gone and the sentence lives in the table alone
(app/src/i18n/en.ts and es.ts).

- app/src/wallet/broadcast-outcome.ts lost 18 constants (the unknown,
  open, nonce-used and already-handed-over outcomes). One selector,
  `broadcastOutcomeWording(kind, recorded, reason)`, returns the key
  of the sentence and its parameters (the new exported type `Wording`,
  `{ key, params? }`). The errors' messages and
  `broadcastOutcomeSentence` render it in English through
  `translateIn('en', ...)` whatever the app's language, as the
  constants were English; the describer renders it in the app's
  language, as before. `localizedOutcomeSentence`, a second selector
  that made the same choices, is removed.
- app/src/wallet/pending-transactions.ts lost five (the damaged
  pending list, the Solana card, the two explainers and the spending
  note of the replacement review). The refusal of a write to a damaged
  list keeps its English message.
- app/src/components/PendingTransactions.tsx (six places) and
  app/src/screens/ColdSignScreen.tsx (two) name the key through `t()`
  where they showed a constant through `<T>` or `localize()`.
  `ReplacementConfirm` now calls `useI18n()` itself.

**The pattern, for the parts that follow.** A wallet module hands on a
key with its parameters, never a second copy of the English. What must
stay English (an error's message, a sentence kept in a record or sent
to another program) is rendered with `translateIn('en', ...)` at the
place that needs it. A component that shows a key through `t()` calls
`useI18n()` itself, because `t()` does not re-render on a change of
language as `<T>` did.

**The checks.** The new suite check-wallet-words (27 checks, registered
in scripts/ci/suites.mjs) renders every moved sentence in English and in
Spanish: for every kind, pending-list state, reason and option of the
code that hands it on (the two errors' messages, the describer, also for
an error made before the language changed, `broadcastOutcomeSentence`,
the WalletConnect sent view, the pending list's refusal) and for every
place a screen shows it, found in the syntax tree and named by file,
component and the conditions around it. The 155 rows are compared with a
record taken from the code before the move
(fixtures/wallet-words-before.json; `--record` rewrites it and runs only
on code that still has the constants). It also holds that no module
exports a moved constant and no file under src names one, that each key
is byte for byte the constant's English and the Spanish it was, that
each of the eight places showing a moved sentence through `t()` is in a
component that calls `useI18n()`, and that an error's message is English
whatever the language was when it was made. Thirteen planted mutants,
each one FAIL line when its anchor is gone. Eight suites that compared
with the constants (check-7702, check-aa, check-cold-aa,
check-cold-signing, check-i18n, check-pending, check-recovery, check-wc)
compare with the table's English, read by structure with the parameters
written out (60 seconds, 15 seconds), or with what the module hands on;
before, a comparison with a constant that the module built from its own
numbers could not see a wrong number. check-i18n's list of entries that
a wallet module also exports went from 485 to 480 (the five of
pending-transactions.ts; those of broadcast-outcome.ts stay in the list,
compared with what the module hands on), and its count of checks is
unchanged (490).

**The CTO's review.** The patch applied unchanged on e92e30a
(`git patch-id --stable` c2dccc0be77c). The source diff was read
whole: the selector makes the choices both old selectors made, and
`listed !== false` in the error and in the describer is the old
`unlisted === false` turned round. The CTO's own comparison, which
does not use the builder's suite or its record: one script run on the
tree before and on the tree after renders, in English and in Spanish,
the sentence, the error's message and the description for every
combination of kind, pending-list state and reason (a missing and an
unknown reason included), the handed-over outcome for an absent, true
and false `listed` (as an error and as a plain object), the five
sentences of the pending list, and an error made in Spanish and
described in English. The two outputs (219 lines each) are identical.

**The CTO's mutations.** Eighteen, none of them the builder's, all
caught by a named FAIL line: a word changed in an English entry and a
word in a Spanish one; an unlisted open operation given the listed
sentence; the nonce-used branch taken for an operation too; the
handed-over sentences swapped; the describer reading `listed === true`,
so that a missing value becomes unlisted; the describer's sentence in
English whatever the language; the handed-over error's message in the
app's language; the 15 seconds of the listed sentence replaced by 60;
the damaged list's refusal naming another key; the Solana card showing
the cancel explainer; the damaged-list line of one section showing
the Solana sentence; the explainers of ColdSignScreen swapped;
`useI18n()` removed from the Solana section; a removed constant
exported again; the spending note written back as a literal; the
unknown-outcome error ignoring whether the transaction is listed; the
describer giving the engine's bare unanswered error the timeout
sentence. Seven of them are caught by check-wallet-words alone (the
nonce-used branch, the two language mutations, the damaged-list
line, the explainers of ColdSignScreen, the missing `useI18n()` and
the constant exported again): that suite is the only guard of what the
screens show in Spanish and of the subscription.

**What behaves differently.** `ReplacementConfirm` re-renders on a
change of language through its own subscription; before, the `<T>`
element inside it re-rendered itself and the lines it showed through
`t()` and `localize()` changed only when its parent rendered again.
Nothing else is meant to differ.

**What is left of slice 10.** By the CTO's count (exported string
constants with a space in them whose exact English is an entry of the
table): cold-signing.ts 14 of 27, cold-aa.ts 16 of 25, delegation.ts
7 of 8, aa-wording.ts 5 of 9. The twelve sentence constants that
pending-transactions.ts still exports have no entry of the same
English, so a Spanish user reads them in English; giving them entries
would add Spanish, which is not a cleanup, and is left (C-95).

**Not verified.** Nothing was seen on a device: the Activity screen's
replacement review, the Solana card and the damaged-list line in
English and in Spanish are owed with the next emulator pass (C-82).
The Spanish is the drafts' Spanish as before; no native speaker has
read it.

Whole offline runner on the commit's tree: ALL GREEN (engine 1,636; app
16,179 across 88 suites; repository suites 3,656 across 21; 330 s).

### p35-emu3 (2026-12-27): the emulator pass on 980123f, before and after by script; its one send withheld

One agent on Opus drove the emulator from about 10:40 to 13:05 UTC,
under the brief .local/p35/BRIEF-emu3.md. It compared the code of
pass p35-emu2 (3f72057) with 980123f, which adds slices 7, 8 and 17
and the third to sixth batches of slice 13. The seventh batch,
slices 9, 10 and 14 came after it and are not in this pass. The
evidence is in .local/p35/emu3/ (owner-only; every kept capture
masked).

**The device.** As docs/DEVICE_STATE.md said at the start. Metro on
8081 was replaced: it now serves the worktree wt-app46 at 980123f
(2,532 modules; 3f72057 had 2,501). The real wallet in Expo Go was
reloaded and unlocked with the fingerprint after a reading of the
keyguard. The development build was loaded from a second Metro on
8082 with the old and then the new code and holds no wallet; that
Metro was stopped.

**What was seen.**

- The app loads without a red screen or a warning box; Home is the
  same picture above the banner, with the same balances and the same
  account list.
- Settings, 54 steps of a slow scroll before and after, compared by
  script: the one change is the placeholder of the "New account name"
  field (larger, the field 3 px taller), from the sixth batch;
  everything below moves by those 3 px (4 px further down, by
  rounding). Nothing else differs but live data. No title, hint or
  section of stored values changed: nothing found against slice 17.
- The fourteen links of Settings each opened their screen and came
  back. The link from Insights lands at "Network endpoints" at the
  same height as before. The links from Approvals and NFTs show only
  when an endpoint or the indexer is missing and could not be reached.
- Screen pairs: Sessions, the upgrade screen, Passkey, Swap (only its
  "Open Settings" view; no 0x key is set), Inbox, Tokens, Solana
  tokens and Contacts are identical. On Approvals, Activity, the note
  sheet, NFTs, the Apps browser, Connected apps, Prove ownership,
  Spending limits, Price alerts, the add-token forms and Recover the
  only changes are the ones the type scale's batches meant: a title, a
  chip or a placeholder one step larger or smaller, and the content
  below moved by 3 or 4 px. On Activity the "smart account" chip is
  larger, the right column wider, and some descriptions wrap at
  another word; the rows seen keep their number of lines. "test"
  typed into the token contract, price alert and contact name fields
  is not cut.
- The development build's Import screen: the phrase box, the word
  count and the button have the same bounds with the old and the new
  code. The screen blocks captures, so the comparison is by the
  interface dump and does not show the size of the text.

**Spanish.** With Español set for half an hour: every section title
of Settings is translated and on one line, except the Passkey
section's, which took two lines before this phase too. English is
left in three places, none from this phase: the suffix
"(watch-only)" of an account's name, "(test network)" in the title of
the Apps browser, and the descriptions of Activity rows with the
paragraph above them. The chip "cuenta inteligente" at its new size
makes the first Activity row wrap to three lines (325 px against 277
in English); there is no Spanish capture from before to compare with.
These go to the reviewers of the words and the look (C-97).

**The send was withheld, and why.** The brief told the agent not to
confirm if the review showed a refusal or warning the pass before had
not recorded. The review of 0.000001 test USDC to the dev EOA met
every limit (recipient, amount, network, fee, the bundler's estimate
passed), but its second risk note read: "No earlier transfers from
you to this address were found. This may be your first time sending
to it, so double-check every character of the address. Token
transfers could not be searched: the endpoint refused the search.
Searched: every ETH transfer you sent, through your history indexer."
Pass p35-emu2 had seen the other form ("The wallet cannot tell
whether you have sent to this address before: ..."). The agent went
back without signing. The CTO read the two public nodes afterwards:
the smart account's EntryPoint nonce for key 0 is still 70 and it
holds 17.134805 test USDC. No coin moved in the pass.

The CTO read the code that chooses the note
(app/src/wallet/risk.ts, firstInteractionLine; the same text in
3f72057 and 980123f). The "cannot tell" sentence is used when the
sender's transfers travel in another party's transaction and the
token search succeeded; when the endpoint refuses the token search,
the note opens with "No earlier transfers ... were found" and then
says that token transfers could not be searched. So the difference
between the two passes is the endpoint's answer on the day, not the
code under test. It is also a weakness in the wording, older than
this phase: for a smart-account sender no search could have confirmed
a transfer, so "cannot tell" is the truer opening in both cases. It
changes what a user reads on a review that moves funds, so it is put
to the Chairperson with a recommendation and not repaired here (Q-43).

**What the pass did that the brief did not ask.** A tap in the
Spanish run opened an Activity row's explorer page in Chrome, closed
with Back; a tap on Home opened Expo Go's Tools menu, closed; the
first attempt at the Send form typed the address into no field and
was abandoned; a scroll helper called without arguments left a touch
down on the review, released by hand, with the screen unchanged.
Nothing was signed or saved in any of these.

**Not seen, and owed to the next pass (C-82).** One smart-account
send, which now has to come after slices 9 and 10 in any case; the
view after it with its "Contact name" field; the seventh batch's six
moves; slice 10's replacement review and Solana card in English and
Spanish; slice 14's spacing and cards on Home, Send and the other
screens; the Approvals "Could not confirm" section and failed or
pending Activity chips, for which the wallet has no rows.

### p35-s14 (2026-12-27): the shared Screen and Card pieces (stage 3, slice 14; commits 47044bf and 3b35e4a)

A builder on Opus, with the architect's plan and the three lessons
given to every builder. It handed back two stacked patches made on
8097687, each with the whole runner green on its own commit.

**What was built.** Each screen wrote its own `content` (or `list`)
style for its scroll view's content container and its own `card` style
for its cards: 57 stylesheet entries (30 content, 5 list, 22 card),
the count of the architect's plan. Four pieces under app/src/ui draw
them now:

- `screenContentStyle(layout)` (screen-style.ts): the padding,
  paddingTop, paddingBottom, gap, alignItems and flexGrow a layout
  gives, and nothing else.
- `cardStyle(layout)` (card-style.ts, new): a one-point border, which
  every one of the 22 cards had, and the layout's radius, padding and
  gap.
- `Screen` (Screen.tsx, new): the app's ScrollView with the layout's
  style on its content container, the caller's own content style
  after it, every other prop passed on, the ref included (React 19
  hands a function component its ref as a prop).
- `Card` (Card.tsx, new): a View with the card's style first and the
  caller's style after it, every other prop passed on.

The first commit removes 50 of the 57 entries in 48 files of screens
and components; the second converts Home (its list and three cards,
with the radius of 14 they had) and Send (seven scroll views), which
removes three more. Four are left: the Settings content, which
check-settings-split holds to its record entry by entry; and the
approval sheet's content and frame and the account switcher's list,
which wait for the reviewers of the look with the lock gate (C-90).

**No value was moved.** A value is written as a token only where it
equals that token: 24 and 16 as the two gutters, 48 as the bottom
inset, 24, 16, 12 and 8 as steps of the spacing scale, 12 and 10 as
radii, 8 as the card gap. Every other value stays the number it was.
What is uneven stays uneven and is listed for the reviewers of the
look (C-96): gutters of 16 on Approvals, ColdSign and the confirm
family against 24 elsewhere; content gaps of 14 (most forms), 20
(Backup, ConfirmBackup, Connections), 28 (Tokens, SolanaTokens) and 10
(Activity, the Contacts list); a top padding of 48 on the imported-key
reveal; a card radius of 14 on Home against 12 elsewhere; a card
padding of 14 on ten cards and 12 on others; card gaps of 6, 8 and 10.

**The checks.** The new suite check-ui-containers (100 checks,
registered in scripts/ci/suites.mjs) has three parts: the two
functions loaded under Node; Screen and Card compiled with the app's
TypeScript and called with React Native and the app's ScrollView
replaced by stand-ins (each layout property drawn as given, the
caller's style last, 24 props of a scroll view and 16 of a view passed
on, the ref, exactly one element); and every content container and
card of the app, 142 and 64 sites in 52 files, compared with a record
of the tree before the pieces existed
(fixtures/ui-containers-before.json): the same kind of element in the
function of the same name, the same attributes and spreads, the same
children (as a hash of their source text), and a style that resolves
key for key to the same values, with tokens read as loaded and a
Screen or Card expanded through the compiled component. A rule holds
that only the listed content, list and card entries are left. The
suites that pinned `<ScrollView` or a stylesheet entry on these
screens follow the pieces, each with the mutant it caught before:
check-bridge, check-key-import, check-multisig, check-notes (which now
also requires that a file drawing `<Screen` imports the shared piece
and that the piece draws the app's ScrollView, not React Native's),
check-spl-tokens, check-staking, check-subscriptions, check-token-send,
check-type-scale and check-ui-home (65 to 71; its edit-based mutants
now print a FAIL line when they cannot be built). The baseline of
style literals fell: borderRadius 116 to 96, gap 252 to 227, padding
120 to 79, paddingBottom 16 to 14.

**Joining with slice 10's first part.** The builder worked on 8097687
while the first part of slice 10 landed (82fc4b5); both change
PendingTransactions.tsx and ColdSignScreen.tsx. The builder's patches
did not apply as files; its two scratch commits joined by a three-way
merge without a conflict, and the second patch kept its id
(9d5575d1bd0e). On the joined tree one check of the new suite failed:
the record hashes the children of each site, and slice 10 had changed
a child of three cards of the pending list and of one view of
ColdSign. The CTO took the record again from 82fc4b5 with the suite's
`--record`, after showing that taking it from 8097687 gives the
builder's file byte for byte; the new record differs from the
builder's in those four hashes and in nothing else. The first commit
(patch id d0021c785233) is the builder's first patch with that record.

**The CTO's review.** The four pieces and every converted check were
read. The CTO's own comparison, which uses neither the builder's suite
nor its record: a script reads the diff of app/src line by line and
accepts a changed line only as an import, a removed stylesheet entry,
an added layout constant, a tag renamed between ScrollView and Screen
or View and Card with nothing else changed, or a site, where the
stylesheet entry (alone, or first in an array) gives way to the
layout, the rest of the caller's style stays in its order, and every
other attribute is the same text; for each site it then reads the
entry's value from the syntax tree of the tree before (following the
sheets that screens import under another name) and the layout's value
from the tree after, with the tokens as loaded, and compares them key
for key. 189 sites in 63 pairs of entry and layout came out equal
(130 Screens, 45 Cards, 14 through the two functions); the 16 changes
the script did not classify were read by eye: seven more sites (three
FlatLists whose constant is made by screenContentStyle, four elements
written over several lines), five import lists, and the comments and
new functions of two files under src/ui. All 53 removed entries are
accounted for by a site with the same values.

**The CTO's mutations.** Twenty, none of them the builder's, all
caught by a named FAIL line. In the pieces: the bottom padding drawn
as top padding; a card without its border; the caller's content style
put before the layout's; the caller's style of a card dropped; a
default of the Screen's own (taps handled). At the sites: ColdSign's
content gap one step wider; Home's card radius moved from 14 to the
token's 12; the refresh control of Approvals lost; one view of Swap
with an empty layout; a card of the multisig views without its
colours; the Activity list no longer growing; Send's confirm view
without its key (also check-token-send); Inbox's pressed card styled
by the bare layout; a content entry written into Portfolio's
stylesheet again; the keyboard inset of the Tokens form lost (also
check-notes). In the shared values: the form gutter of the tokens
moved from 24 to 16; the confirm family's content gap from 14 to 12;
the recovery card's padding from 12 to 16. One mutation writes the
gutter of Contacts as the number 24 again, the same value: the sites
are rightly unchanged, and the baseline of style literals refuses the
new literal (check-source-query).

**What stays loose.** One of the twenty hands a text style of Swap to
a Screen's content container. check-ui-containers refuses it, because
the site differs from the record. check-type-scale does not: before
this slice it reported a style handed to the app's ScrollView as a
place it could not follow, and it follows the Screen piece, a plain
function, without a report. A font size on a content container sets no
text, so nothing a user reads depends on it; the rule's mutant of that
kind now aims at the watch-only gate, which still draws the ScrollView
itself.

**A defect of the suite, found by the CTO after the commits.** The
record holds a hash of the children of each site, and `--record`
refuses a tree that already draws the pieces. The CTO could take the
record again for the join above only because the commit before the
slice had no pieces. As committed, any later change to a child of a
card or of a screen's content fails the suite, with no supported way
to accept it, and a new screen's Screen or Card has no row. Nothing is
wrong in the app; the next slice that edits a screen would be stopped.
The builder was asked for a follow-up: a command that brings the
record up to date from the current tree, prints every difference site
by site, and refuses a changed layout, an added or a lost site unless
told to accept it (C-96).

**What behaves differently.** A Screen's content container gets a new
style object on every render where it had the stylesheet's one; the
values are equal. The Screen and Card components are one more level in
the component tree; a key on a Screen still gives the ScrollView it
draws a fresh native view. Nothing else is meant to differ.

**Not verified.** Nothing was seen on a device, and Node renders no
screen: the record and the stand-ins show the same elements, props and
style values, not pixels. Owed on the emulator (C-82): spacing,
borders and scrolling on Home and Send (the form, the confirms, the
success views, taps with the keyboard open), Handle (its scroll to an
anchor uses the ref), Approvals (pull to refresh), Activity and Nfts,
Inbox's pressed card, the recovery screens and one screen of each
other family.

Whole offline runner: ALL GREEN on each of the two commits (engine
1,636; app 16,287 across 89 suites; repository suites 3,656 across 21;
303 s and 344 s).

### The sixth push of phase 35 (2026-12-27)

Under the Chairperson's answer of 2026-12-27 ("approved to push phase
35"), the CTO pushed `e92e30a..8657107` (five commits: 82fc4b5, 47044bf,
3b35e4a, 8dda672, 8657107). The last of them is a correction made before
the push: the entry p35-emu3 cited two rows of the register by the wrong
id (Q-32 where Q-43 was meant, C-90 where C-97 holds the findings),
which the CTO saw while writing the brief of the next emulator pass. The
checks before the push, all on 8657107: the whole offline runner in the
main checkout, ALL GREEN (engine 1,636; app 16,287 across 89 suites;
repository suites 3,656 across 21; 119 steps, 2 skipped; 332 s); the
secret scan of each of the five commits' whole trees, clean; the CTO's
own search of the 9,209 added lines and the 189 lines of the five
messages for pairing links, session keys, API keys, uuid-shaped strings,
runs of 64 hex characters, long URL paths, paths under the secrets
folder, the user's name and address and the private matter of H-04:
nothing but 276 lines with 64 hex characters, of which 196 are the
hashes of a site's children in the record of check-ui-containers
(app/scripts/fixtures/ui-containers-before.json) and 80 are the
placeholder hashes (`abab…`, `cdcd…`) of check-wallet-words and its
record; no commit from before the rebuild of 2026-12-26 reachable from
main. CI on the pushed commit completed with success (Linux) at 13:49
UTC; it ran there for the first time the suites check-wallet-words and
check-ui-containers.

### p35-s14c (2026-12-27): the record of the content containers and cards can be brought up to date (stage 3, slice 14, third part; commit 98180cc)

The defect the CTO found after slice 14's commits (the entry p35-s14,
and C-96): the record that check-ui-containers compares the app with
holds a hash of each site's children, and it could only be taken from a
tree without the shared pieces. So no later change to a child of a card
or of a screen's content could be accepted, and a new screen had no row.
The builder of slice 14 was resumed for it.

**The command.** `node scripts/check-ui-containers.mjs --update-record`,
run in app/, reads the sites of the current tree exactly as the
comparison does and prints every difference from the record, one line
per site and per kind of difference. Alone it writes the record only
when the children of sites are all that differ. Each other kind needs a
flag of its own: `--accept-style-changes`, `--accept-attribute-changes`,
`--accept-element-changes`, `--accept-sites-added-or-gone`. The reason
for four flags and not one: each is a different question for a review
(spacing; a property such as keyboard handling or refresh; what is drawn
and where; which sites exist), and with one flag accepting one kind
would let the others in unnamed. A site that cannot be read through
Screen or Card is never written; a misspelt flag is refused; a refusal
exits 1 and writes nothing. The old `--record` mode is removed (it is in
the history of the file at 47044bf). The comparison itself now pairs the
sites of a file in source order so that a site added or gone in the
middle does not shift every site after it, and it prints the same lines
as the update. Content handed to an element as a property (the header of
Home's list) is held as an attribute; a long attribute is printed as the
length and hash of each side and the stretch that differs. The record's
sites are unchanged by this commit; no file of the app changes.

**The CTO's review, and what it sent back.** The first patch (119
checks) was read whole and ten mutations of the suite's own update code
were run against it. Seven were caught. Three were not: the command line
accepting a kind of change without its flag, the command line not
refusing an unknown flag (no check went through the block that reads the
typed arguments; the checks called the functions below it), and the
function a site sits in not being compared (no mutant moved a site into
another function; that gap is as old as the suite). The builder moved
the body of the command into one function that the suite drives with
typed arguments on overlays of the tree and a copy of the record, added
three runs of the real command as a child process on a copy (the
environment variable CHECK_UI_CONTAINERS_RECORD_FILE exists for that
alone; it names the file the command writes), and added cases for a site
moved into another function and for a site replaced by an unrelated one
(it is printed as one changed site and needs the flag of every kind that
differs; the flag for added or gone sites never accepts it). On the
revised patch (152 checks) the CTO ran twelve mutations, the ten and two
more (the command exiting 0 whatever the update returns; the command
ignoring the file the environment names): all caught by named FAIL
lines. The lists are kept in .local/p35/slices/
(p35-st14c-cto-mutations-first-patch.txt and
p35-st14c-cto-mutations.txt).

**Shown on a real case.** The second part of slice 10 (p35-s10b) was the
first change to need the command: nine differences printed, eight of
children and one attribute, refused without
`--accept-attribute-changes`, written with it, nine lines of the record
changed.

**What is loose.** The pairing is a heuristic: which site of the record
a changed site is paired with can surprise a reader when many fields
change at once; every difference is still printed and needs its flag.
The printing of a long attribute compares character by character, so two
edits far apart in one attribute print as one stretch, cut at 400
characters. The child process checks read the real tree. By the
builder's measurement the suite takes about 46 s alone and 125 s under
the runner; the CTO did not measure it.

**Not verified.** Nothing on a device; the commit changes a check and
its record's description only.

Whole offline runner on the commit's tree: ALL GREEN (engine 1,636; app
16,339 across 89 suites; repository suites 3,656 across 21; 340 s).

### p35-s10b (2026-12-27): the sentences of off-line signing and of the account upgrade live only in the string table (stage 3, slice 10, second part; commit de765d6)

One builder on Opus, under .local/p35/BRIEF-st10b.md, on 82fc4b5; the
CTO joined its patch onto main, where slice 14 had changed the same
screens (two conflicts in ColdSignScreen.tsx, each a sentence line
beside a closing tag; the joined change has the builder's changed lines,
compared line for line).

**What moved.** 37 exported English constants of
app/src/wallet/cold-signing.ts (13), cold-aa.ts (16) and delegation.ts
(8) that repeated an entry of the string table are removed; the 45
places on ColdSignScreen, ColdSignViews, HomeScreen,
UpgradeAccountScreen and DelegationViews that showed them now show the
entry through `t()`. No entry changed, none was added. The pattern is
the first part's (p35-s10a). The builder's census, which the CTO checked
against the pairs it took from the diff: of the exported sentence
constants, 14 of 27 in cold-signing.ts, 16 of 25 in cold-aa.ts and 8 of
8 in delegation.ts equal an entry (the CTO had counted 7 for
delegation.ts: the eighth, the upgrade explanation, equals its entry
only with the delegate's short address put in, as
`upgradeExplanationText()` already did).

**One constant stays, for a script.** `COLD_SIGN_QR_TOO_LARGE` is read
by scripts/testnet/cold-signer.mjs as the message of an error it throws.
A builder cannot run a script under scripts/testnet, so the script is
unchanged and the constant stays exported; its value is now
`translateIn('en', 'coldSign.tooLarge')`, so the English is written
once. check-wallet-words keeps a list of such names with the reason for
each, and refuses any other moved name that is exported again.

**Two sentences stay English on purpose, as before.** The caption of a
single smart-account request code is handed on in English and translated
by the component that shows it; and the title "Not sent" of a refusal on
the off-line signing screen, which the screen keeps in its state and
shows as it is, so a Spanish user reads it in English. The second is a
remnant in Spanish older than this slice; it is recorded for the
reviewers of the words (C-95) and not changed here, because changing it
changes what a user reads.

**Left as they are.** The constants with no entry of the same English
(11 of cold-signing.ts, 9 of cold-aa.ts), and two that differ from an
entry (`COLD_SIGN_HOME_LINK`, whose arrow the entry lacks, and
`COLD_SIGN_QR_DAMAGED`): giving them entries would add Spanish, which is
not a cleanup (C-95).

**Checks.** check-wallet-words grows from 27 to 45 checks and its record
from 155 to 253 rows; the record of the new rows was taken on the
unchanged code, and the 155 earlier rows came out byte for byte. Sixteen
pairs of check-i18n that compared a constant with its entry are gone
with the constants; the English of those entries is held by the exact
lists of check-cold-signing, check-cold-aa and check-7702 (now read from
the table by key) and by the record. The builder planted its mutants in
the real files for each converted check; all were caught. One blind spot
is recorded, older than this slice: the check of check-i18n that a value
"stays English with Spanish active" compares a value taken when the
module was loaded in English, so it cannot see a constant made in the
active language at load; check-wallet-words loads the module with the
app in Spanish and does see it.

**The CTO's review.** The source diff read whole. Its own comparison,
not using the builder's suite: every changed line of the five screens
paired with the constant it lost and the key it gained (45 pairs, none
left over), each rendered before (`localize` of the constant, in a tree
at 3b35e4a) and after (`t` of the key) in English and in Spanish, with
the caption, the explanation, the kept constant and the describer's
titles at three stages for four kinds of error: 158 lines, identical; no
key's English is shared with another key, and no Spanish rendering is
changed by a receiver that translates again. No file under app/,
scripts/, demo/ or examples/ names a removed constant but the suite's
own list. 24 own mutations (a word of an English and of a Spanish entry;
sentences swapped between the regular and the smart-account view; a hint
replaced by a label; `useI18n()` removed; the kept constant made in
Spanish; a removed constant exported again; the title in the active
language): all caught by named FAIL lines, ten of them by
check-wallet-words alone among the eight suites run. Seven mutations of
the first part, run again because the suite's rule for "the component
that calls `useI18n()`" was rewritten (the nearest function whose name
starts with a capital letter): caught as before.

**A check that said more than it checked.** check-cold-aa had "the
scanner of the smart-account view passes the SW-CU kind"; the scanner of
the signature passes no kind and never did. The CTO read why that is
right: the signature comes back in codes of the default kind
(scripts/testnet/cold-signer.mjs renders every payload with
`splitColdSignQrParts`), so the default is the matching reader. The two
labels now say what they check; no behaviour changed.

**The sites record.** The move changed the children of eight recorded
sites and the header of Home's list, which the record holds as an
attribute. The record was brought up to date with the command of
p35-s14c (`--update-record --accept-attribute-changes`: nine differences
printed, nine lines of the record changed).

**Not verified.** Nothing was seen on a device: the off-line signing
views (regular and smart-account) and the Upgrade screen's confirm for
an upgrade and for a revocation, in English and in Spanish, are owed
(C-82). scripts/testnet/cold-signer.mjs was not run against the kept
constant; that it reads the export was confirmed by reading. The Spanish
is the drafts' Spanish as before. docs/TROPIC_SQUARE.md named one
removed constant and now names the entry.

Whole offline runner on the commit's tree: ALL GREEN (engine 1,636; app
16,357 across 89 suites; repository suites 3,656 across 21; 511 s).

### The seventh push of phase 35 (2026-12-27)

Under the Chairperson's answer of 2026-12-27 ("approved to push phase
35"), the CTO pushed `8657107..83e824d` at 15:07 UTC (three commits:
98180cc, de765d6, 83e824d). The checks before the push, all on 83e824d:
the whole offline runner in the main checkout, ALL GREEN (engine 1,636;
app 16,357 across 89 suites; repository suites 3,656 across 21; 119
steps, 2 skipped; 393 s); the secret scan of each of the three commits'
whole trees, clean; the CTO's own search of the 2,385 added lines and
the 110 lines of the three messages for pairing links, session keys, API
keys, uuid-shaped strings, runs of 64 hex characters, long URL paths,
paths under the secrets folder, the user's name and address and the
private matter of H-04: nothing but eight lines with 64 hex characters,
each the hash of a site's children in the record of check-ui-containers
(app/scripts/fixtures/ui-containers-before.json); no commit from before
the rebuild of 2026-12-26 reachable from main. CI on the pushed commit
completed with success (Linux) at 15:21 UTC.

### p35-s10c (2026-12-27): the sentences of nine more modules live only in the string table (stage 3, slice 10, third part; commit 4d0b02b)

One builder on Opus, under .local/p35/BRIEF-st10c.md, on de765d6. The
modules were chosen so that no screen slice 15 touches is changed:
inbox.ts, notifications.ts, price-alerts.ts, records-backup.ts,
imported-keys.ts, custom-networks.ts, activity-sentences.ts, notes.ts
and token-discovery.ts.

**What moved.** 67 exported English constants that repeated an entry of
the string table are removed (inbox.ts 12, notifications.ts 14,
price-alerts.ts 10, records-backup.ts 9, imported-keys.ts 12,
custom-networks.ts 3, activity-sentences.ts 3, notes.ts 1,
token-discovery.ts 3); 55 places in eleven screens and components now
show the entry. Four of the constants were used nowhere
(`PRICE_ALERTS_TITLE`, `ACCOUNTS_PHRASE_ONLY_HINT`,
`ACCOUNTS_WITH_IMPORTED_HINT`, `KEPT_ON_REMOVAL_SENTENCE`). The CTO had
counted 68: `YOUR_SMART_ACCOUNT` of activity-sentences.ts equals an
entry by coincidence only and goes into the engine's activity sentences,
which are not translated, so it stays. No entry changed, none was added.

**Sentences that leave the screen stay English, made from the table.** A
notification handed to the phone, an inbox entry that is stored, an
error's message and a status or note a module hands to a screen were
English constants and are now `translateIn('en', id)`: the four
notification contents, the inbox entries made from them,
`inboxScheduledNote`, `notificationsLimitsNote`, the blocked status of
`describeNotificationsStatus`, the clipboard sentence inside
`importKeySavedMessage`, and the two refusals that became functions,
`priceAlertsDamagedMessage()` and `customNetworksReadOnlyMessage()`. The
one comparison on such a sentence in the app (records-backup.ts, which
recognises the refusal of a damaged price-alert list while restoring)
has both sides from the same function. The Inbox, Settings and Activity
go on translating what they are handed (`localize`), which works because
the English is the entry's own.

**Three places stay English in Spanish, as before, and are listed with
their reasons** in check-wallet-words (`ENGLISH_PLACES`): the alert
title of the account switcher when a new phrase account equals an
imported key, and in Activity the failed-incoming title (translated
where it is shown) and the spoken loading label. The status line of a
blocked permission on the Price alerts screen is also shown as handed
on, in English; Settings translates the same line. These are remnants
for the reviewers of the words (C-95); changing them changes what a user
reads.

**The number in a sentence.** The note on when an alert can fire again
was a template of `PRICE_ALERT_REARM_PERCENT` and `PRICE_OLD_AFTER_MS`;
its entry names "1%" and "10 minutes" in words. check-price-alerts now
holds the entry, in English and in Spanish, to the two numbers of the
code.

**A suite widened, by the CTO's decision.** check-settings-split holds
every part of Settings to the record taken before the split, and two of
the moved places are in the custom-networks section. The builder added a
list of exactly those two places (`STRING_TABLE_MOVES`) and a ninth
rule: a listed place is written back as it was before the other rules
read the tree, and only when its new text is found once, its old text is
in the record, and the entry it asks for is the one check-wallet-words
recorded for the constant, with the same English and the same Spanish.
The alternative was to leave two constants. The CTO read the rule whole
and took it.

**Checks.** check-wallet-words grows from 45 to 81 checks and its record
from 253 to 343 rows for 128 constants; the 253 earlier rows are
unchanged (the CTO compared the two files). New in it: rows for what
leaves the screen, each made with the app in English and in Spanish and
required to be the same English; rows for how the Inbox and Settings
show what they are handed; the list of English places; a rule that a
sentence handed to `Alert.alert` inside a handler needs no re-render;
and hooks that subscribe a component to the language (`useFieldLabels`,
read from its file to call `useI18n()`). check-settings-split 52 to 64,
check-price-alerts 99 to 102; eleven other suites converted to read the
table by key with their counts unchanged. The builder planted 38
mutations in the real files across the converted suites: all caught, one
after it was redone.

**The CTO's review.** The source diff read whole, and the diffs of the
converted suites. Its own comparison, not using the builder's suite:
every changed line of the screens paired with the constant it lost and
the id it gained (55 pairs; three are English before and after, 52 were
translated before and are asked of the table now), each rendered in a
tree before and in the tree after, in English and in Spanish, together
with everything the modules hand on (the two notes for both platforms,
four statuses, four notification contents, three inbox entries with how
the Inbox shows them, the message after an import, the backup hints, the
removal confirmation, the two refusals): 164 lines, identical. No id
shares its English with another id; no receiver that translates again
changes a Spanish rendering. Every component with a new `t()` in its
render calls `useI18n()` or `useFieldLabels()`. No file outside
app/scripts names a removed constant but docs/AGENT_MANDATE_FEATURE.md,
which named three and now names the entries. Its own mutations: 34,
planted in the modules, the screens and the table; 33 caught by named
failures. The one not caught swaps the order of the two notes of
Settings → Notifications (what a reminder is, and what it does not
reveal); the same swap planted in the tree before the slice is caught by
nothing either (check-notifications, check-i18n, check-wallet-words,
check-settings-split and check-ui-containers pass), so the gap is older
than the slice (C-95).

**The sites record.** Five differences, all of children (the screens of
the imported key's reveal, Import key, Inbox, Price alerts and Tokens),
written by `--update-record` without a flag.

**Not verified.** Nothing was seen on a device. Owed there, in English
and in Spanish (C-82): the Inbox, Settings → Notifications, Price
alerts, Settings → Records backup, Import key, the dialogs of Settings →
Accounts, the reveal of an imported key, Settings → Developer → Custom
networks, a failed incoming row and a row without details in Activity,
the note field's privacy line, Tokens → Find, and a reminder made with
the app in Spanish (stored in English, shown in Spanish). That a
notification the system shows carries the recorded words is shown only
off-line. The label "the screen states the reminders status exactly as
Settings does" of check-price-alerts is not true in Spanish and is left
as it is (C-95). The Spanish is the drafts' Spanish as before.

Whole offline runner on the commit's tree: ALL GREEN (engine 1,636; app
16,408 across 89 suites; repository suites 3,656 across 21; 441 s).

### p35-s15 (2026-12-27): one label-and-value row, one network badge and one consent switch row (stage 3, slice 15; commit 06c631c)

One builder on Opus, under .local/p35/BRIEF-st15.md, on de765d6, handing
over two stacked patches (the row and the badge; the consent switch).
The CTO joined both onto the commit of slice 10's third part (4d0b02b)
without a conflict and committed them as one.

**The pieces (app/src/ui).** `DetailRow` draws a label, a value and an
optional second line in a look the caller names, and spreads what the
screen gives for a screen reader on the row, the label, the value and
the second line. `NetworkBadge` draws the test-network or main-network
badge of a look. `ConsentSwitchRow` draws a switch in the app's switch
colours beside the sentence of a string-table entry;
`SimulationOverride` is that row with the entry `send.anyway`. The
shared looks are `detailRowLooks.strong` and `.plain`,
`networkBadgeLooks.banner` and `.compact` and
`consentSwitchLooks.standard`. The pieces only draw: no state, no rule.

**What they replace.** Thirteen row components (a `Row` in ten files, an
`InfoRow` in two, `Field` in the connected-app approval sheet), eight
badge functions and three badges written inline on the sheet, and nine
consent places (Send three, Swap two, Approvals one, off-line signing
one, the sheet two). Each screen keeps its `Row` as a few lines that
hand its sentences and its speech to `DetailRow`. Approvals, Prove
ownership, the NFT detail, the two off-line signing files and the
sheet's `Field` keep a look made of their own stylesheet's entries,
because their values differ from the shared looks; nothing was evened
out. Left: Portfolio's `Row` (an amount and a value side by side,
another piece), the sheet's sign-in and typed-data rows (inline, and one
colours a value), the coin badges of Receive and Home, and every switch
that is not a consent to a risk or whose row is another row (the
acknowledgements of Guardians, Inheritance and Owner rotation draw the
sentence first).

**The override guards a flow that moves funds, and nothing of it
moved.** For each of the nine places the state variable, the condition
under which the row is shown, the condition that holds the button back
and the resets are lines the change does not touch; only the drawing of
the switch and its sentence went into the piece. The builder's table of
the nine places is kept (.local/p35/slices/p35-st15-tables.txt).

**What differs, not on the screen.** One component level more per row.
The shared badge and consent row ask to be drawn again on a change of
language themselves; six of the eight badge functions (Swap, Approvals,
Passkey, Upgrade, Sessions, Recovery) were drawn again only with the
screen around them. `IDENTITY_RISK_SWITCH_LABEL` of walletconnect.ts is
no longer used by a screen (the sheet asks the table for
`wc.identity.approveAnyway`); it stays exported, held equal to the entry
by check-wc and check-i18n, as one more of the constants slice 10 has
left (C-95).

**Checks.** The new suite check-ui-pieces (112 checks) with its helper
ui-pieces-eval.mjs, which takes from a file only the code a component or
an element needs, compiles it and draws what it renders, React Native
replaced by stand-ins and the string table, the type scale, the speech
helpers and the switch colours real. It holds every row component (drawn
for every combination of sample props, in English and in Spanish), every
row place (352: the component, the function it sits in, its attributes
and a hash of its children), every badge place (46) and every consent
place (9) to a record taken from the tree before the pieces existed
(app/scripts/fixtures/ui-pieces-before.json). `--update-record` writes
alone only when children of row places are all that differ; other kinds
need `--accept-attribute-changes`, `--accept-element-changes`,
`--accept-rendering-changes` or `--accept-places-added-or-gone`.
check-sheet-a11y's rule that every switch has a spoken name follows the
switch into the wrappers: a use of a component that names its switch
from its own `accessibilityLabel` is held to the rule. Ten other suites
read what they pinned in a screen from the piece or the look that holds
it now. The record of style literals falls (borderRadius 96 to 88,
fontSize 50 to 49, fontWeight 120 to 108, gap 227 to 219, lineHeight 128
to 124, padding 79 to 75, paddingBottom 14 to 7, paddingHorizontal 58 to
54, paddingVertical 60 to 56). The record of the content containers and
cards was brought up to date by the builder with `--update-record` and
no flag, twice (18 and 7 differences, all of children), and holds on the
joined tree as it is.

**The CTO's review.** Both source diffs and the diffs of the eleven
changed suites read whole, and of the new suite its header and its
record commands; no check was weakened. The stylesheet entries the
screens lost were compared with the shared looks value by value. Its own
evidence, not resting on the builder's record: the record re-made with
`--record` from the tree of 4d0b02b, where no piece exists, with only
the suite and its helper copied in, is the builder's record byte for
byte (13 row components, 352 row places, 46 badge places, 9 consent
places). Its own mutations: 46, planted in the pieces (16), the shared
looks (6), the screens and the sheet (22) and the string table (2), run
against fourteen suites; all caught by named failures, every one by
check-ui-pieces and 23 by a second suite as well. Among them: a switch
that shows the state and sets nothing, a switch that shows the opposite
state, a test network drawn as a main network, the sheet naming a main
network by its chain label, a value no longer hidden from the screen
reader on the sheet, a masked amount no longer spoken as hidden.

**Not verified.** Nothing was seen on a device; owed there, in English
and in Spanish (C-82): Send's review with the override under a failed
simulation, the connected-app sheet's override and its identity
acknowledgement, a Staking review, the off-line signing prepare step, an
Approvals revoke, and a row with a masked amount read by TalkBack. The
suite draws through stand-ins: it shows props, styles and texts, not
pixels, the native switch or what TalkBack says. check-sheet-a11y's rule
for wrappers finds a wrapper by a prop it passes on under the same name;
a wrapper that renames the prop or spreads its props is not seen (the
builder's report). The builder ran `npx tsc` once and npm printed its
update notice; whether a network request was made is not established.

Whole offline runner on the commit's tree: ALL GREEN (engine 1,636; app
16,551 across 90 suites; repository suites 3,656 across 21; 385 s).

### The eighth push of phase 35 (2026-12-27)

Under the Chairperson's answer of 2026-12-27 ("approved to push phase
35"), the CTO pushed `83e824d..6db1b03` at 17:23 UTC (three commits:
4d0b02b, 06c631c, 6db1b03). The checks before the push, all on 6db1b03:
the whole offline runner in the main checkout, ALL GREEN (engine 1,636;
app 16,551 across 90 suites; repository suites 3,656 across 21; 120
steps, 2 skipped; 353 s); the secret scan of each of the three commits'
whole trees, clean; the CTO's own search of the 13,810 added lines and
the 129 lines of the three messages for pairing links, session keys, API
keys, uuid-shaped strings, runs of 64 hex characters, long URL paths,
paths under the secrets folder, the user's name and address and the
private matter of H-04: nothing but 24 lines with 64 hex characters,
each the hash of a site's children in the record of check-ui-containers
(app/scripts/fixtures/ui-containers-before.json); no commit from before
the rebuild of 2026-12-26 reachable from main. CI on the pushed commit
completed with success (Linux) at 17:32 UTC.

### p35-emu4 (2026-12-27): the emulator pass on 8657107, before and after by script, with one send from the smart account

One agent on Opus, under .local/p35/BRIEF-emu4.md, on Expo Go with the
emulator's real wallet. The old code was 980123f (the Metro that pass
p35-emu3 left), the new code 8657107, which adds the seventh batch of
slice 13, slice 9, the first part of slice 10 and slice 14. It does not
hold the later parts of slice 10 or slice 15. The evidence is in
.local/p35/emu4/ (mode 700; 341 captures, masked after the comparisons;
the notes and the Metro log hold no run of 32 hex characters, no uuid
and no unmasked URL path, by the agent's search).

**The app loads.** Metro bundled 2,540 modules (2,532 before) with no
warning of a cycle or a missing export; the five warnings are the
package-exports ones seen before. No red screen, no yellow box; Settings
→ Accounts is pixel for pixel the same.

**Before and after.** The same screens were captured under both codes
and compared by pixels with the best vertical shift. Identical: NFTs,
Swap, Upgrade, Browser, Multisig, Staking, Bridge, Handle (at rest, at
its end and after its scroll to the anchor), Passkey, Tokens, Solana
tokens, Recover, Inbox, Receive, Contacts, Prove ownership, Spending
limits, Cold sign, Guardians, Portfolio, Connections and most of
Settings. Different only by live data: Approvals (block numbers), Price
alerts (a price and two day counts), Insights and Activity (ages, and
which rows had their details loaded). A tap on a switch of Send with the
keyboard open acts at once and the keyboard stays, before and after
alike. Pull to refresh brings every list back on Activity, Approvals and
NFTs.

**The differences the seventh batch of slice 13 meant (its entry's
table), as seen.** Home's chain names at 18 dp: each name line is 65 px
high where it was 61, the Bitcoin, Dogecoin and Solana cards are 4 px
taller each, no name wraps. Home's token badges at 11 dp: 5 to 7 px
wider and 2 px taller, the rows' heights unchanged, "wstETH" whole.
Send's "EXPERIMENTAL" tag beside the switch: 226 px wide where it was
212, its label still on one line. On the review the long tag
("EXPERIMENTAL · ERC-4337 smart account · Kernel v3.3 (ERC-7579)") NOW
WRAPS TO TWO LINES, which the batch's table named as possible, and what
is under it sits about 36 px lower. The success title "Sent to bundler
✓" at 24 dp is one line, 8 px lower than at 26 dp. The typed text of
Settings' fields at 15 dp was not seen: no value shows without focusing
a field, which the pass may not do. The agent's report names slice 15
for these differences; they are the seventh batch's.

**Three places of Settings differ by one pixel at an edge, and the cause
is not established.** The bottom edge of the "Edit the Solana endpoint"
button (one pixel lower), the bottom edge and border of the Mainnet
readiness cards, and the buttons of the Account Abstraction section.
Nothing moves and nothing is visible at normal size. The CTO's reading,
not established: between the two commits the readiness card's and the
sections' styles changed in no value (read in the diff of components.tsx
and settings/styles.ts) but for the typed text of the fields, 14 to 15
dp; a field a fraction of a pixel taller above would put the edges below
it on another pixel. The Account Abstraction section was compared by
script only and not opened.

**The send.** One send of 0.000001 test USDC from Account 1's smart
account to the dev EOA on Ethereum Sepolia, the first on a device since
slices 8 and 9. The review named the network, the whole address, the
amount, the balance, "Already deployed", the worst-case fee and the
EntryPoint deposit covering it. Its first-time note was the form pass
p35-emu2 saw ("The wallet cannot tell whether you have sent to this
address before: ..."), not the one that made pass p35-emu3 withhold its
send (Q-43); no refusal, no other warning, and nothing said an earlier
operation was waiting. The device prompt read "Approve sending 0.000001
USDC from your smart account"; the keyguard was read as not showing
before the emulated finger. Then, word for word as in pass p35-emu2:
"Approved. Preparing your signing key; this can take several seconds.
Nothing has been signed yet.", "Sent to bundler ✓" with the
UserOperation hash and "Bundling… waiting for the UserOperation
receipt.", and between 14 and 30 seconds after the finger "Included
on-chain — succeeded." with the transaction and the explorer link.
Activity's row reads "Sent", "Smart-account operation: sent 0.000001
USDC to 0x16DA…aC5C", "−0.000001 USDC", "smart account", the words of
the row of p35-emu2's send below it; in Spanish "Enviado", "cuenta
inteligente", "Añadir una nota", the description in English (C-97). The
pending card was gone before Activity was opened, so its lines were not
seen.

**The chain, read by the CTO on two public nodes afterwards.** The smart
account's EntryPoint nonce for key 0 is 71 (70 before); it holds
17.134804 test USDC (17.134805 before); its EntryPoint deposit is
0.000470518158688036 test ETH (0.000470521290470942 before, so the fee
was 0.000000003131782906 test ETH). The dev EOA holds 23.122600 test
USDC and 0.031107 test ETH at block 12424653.

**In Spanish (set twice for a few minutes and set back to "System").**
Chain names, badges and the tag are whole. Two lines wrap: "Red
principal · fondos reales" on the Dogecoin card and the label "Enviar
desde la cuenta inteligente" beside the tag on Send; there is no earlier
Spanish capture to say whether they wrapped before.

**Not reached.** Lend (its link shows only on Arbitrum Sepolia, and the
pass may not change the network); the stale-price note of Home (no
prices on a test network); the typed text of Settings; the pending
card's lines; whether an open Activity row changes at once with the
language (the row was rebuilt on the way through Settings); and, of the
first part of slice 10, the replacement review ("Speed up", "Cancel"),
the Solana pending card and the damaged-list line, which were not to be
forced.

**Beyond the brief, as the agent reported.** A reload under the old code
before the first captures, so that Home's heights compare (C-17). For
Cold sign, a switch to the watch-only account and back. In Handle, adb's
typing dropped two letters and the check opened the review of an
available name; nothing was pressed there, the agent went back and typed
again. A press and hold on an Inbox card, released outside: nothing
opened. A second review, never confirmed, to read the balance after the
send. At the end a second Back took Expo Go to its project list; nothing
was cleared, and the project was opened again with the command of
docs/DEMO.md.

**The device as left, checked by the CTO.** Metro serves 8081 from the
worktree wt-app47 at 8657107 (the npm process 37002 and the node process
37027, started at 15:17 UTC with EXPO_NO_METRO_LAZY=1 and --clear); the
old Metro was stopped by the agent after its process ids were checked,
and the CTO removed its worktree wt-app46. Only port 8081 is forwarded,
nothing listens on 8082, the keyguard is not showing, Expo Go is in
front. As the agent left it: the real wallet's Home, Account 1, Ethereum
Sepolia, light mode, the language "System", Hide amounts off, TalkBack
off, no WalletConnect connection added. The development build was not
touched.

### p35-s16 (2026-12-27): one text field (stage 3, slice 16, cut to the text field; commit ba46d3a)

One builder on Opus, under .local/p35/BRIEF-st16.md, on 06c631c. The
slice is the text field alone: the plan's `Notice` was cut from it
before the brief was written (C-80). The CTO applied the builder's patch
to 7985905, which differs from its base only in records, and committed
it as it was.

**The piece (app/src/ui/TextField.tsx).** It draws a label and, right
after it, React Native's TextInput, as a fragment with no view of its
own, so the gap of the view around them stands between them as before.
The label spreads the `.label` of the field label it is given (the
nativeID the input is labelled by) and shows the children in the muted
colour with the look's label style. The input spreads the field's
`.input`, then every prop the screen gives, and takes the look's input
style, the theme's text and control-border colours and the look's fill.
A look is a label style, an input style and a fill (`card`, `background`
or none). The piece holds no state, adds no prop the screen does not
give and reads nothing typed; its type does not accept a style or any of
the accessibility props a field label gives.

**What it replaces.** The app has 88 TextInput elements in 34 files. 72
of them, in 24 files, were a label spreading a field's `.label` and
right after it an input spreading the same field's `.input`, and are now
a `TextField`: Sessions ten, Multisig nine, the DCA form six, Accounts,
Cold sign, Guardians and Inheritance four each, the payment request,
Recover account, Solana tokens, Spending limits and Tokens three each,
Contacts (the screen), Handle, the Solana token send and Swap two each,
and one each in Activity, Bridge, the inline contact form, Lend, Price
alerts, the recovery paste box, Staking and the note field. There are 25
looks in 17 files: the four confirm screens share `confirmFieldLook`
(app/src/ui/text-field-looks.ts), the guardian, inheritance, multisig
and recovery screens share `recoveryFieldLook` and
`recoveryCardFieldLook` (RecoveryViews.tsx), and each other file names
entries of its own stylesheet in a constant written after it. Nothing
was evened out: fifteen looks fill with the card colour, six with the
background colour and four with none, as the inputs did.

**The sixteen inputs left as they were.** Five take a secret: the
passphrase of the lock screen (LockGate), the private key of Import key,
the recovery phrase of Import a wallet, the backup words of the app PIN
and a provider's API key in the network endpoints. The WalletConnect
pairing link of Connections is treated the same way, because the link
carries the pairing's key (the builder's reading under the brief's "if
unsure, leave it"). The account name of Import key is left so that a
flow which handles a key keeps its own inputs throughout. Four are in
the settings folder, which the brief left out (two of the network
endpoints, the custom-network field, the smart-account field). Five are
not this block: in Send (two) and in Contacts (one) the input sits in a
row with buttons and its label is drawn before the row, and in Prove
ownership (two) the label carries an accessibilityLabel of its own.

**Checks.** The new suite check-ui-fields (102 checks) reads every
TextInput and every TextField of the app (88 places) and holds each to a
record taken from the tree before the piece existed
(app/scripts/fixtures/ui-fields-before.json): the function the place
sits in, every prop that reaches the native input and every prop of its
label as source text, a hash of the label's children, and what the place
draws in English and in Spanish, with the state and handlers around it
drawn as stand-ins that show which name each prop reads. The piece is
held to rules of its own with planted mutants: one per prop a screen
passes today (the prop dropped on its way), one per prop that changes
what the keyboard, the autofill service or the clipboard does (a default
added), and one per part of the drawing; its source is held to holding
no state and reading nothing typed. `--update-record` writes alone only
when the children of a label are all that differ; other kinds need
`--accept-attribute-changes`, `--accept-element-changes`,
`--accept-rendering-changes` or `--accept-places-added-or-gone`. The
helper ui-pieces-eval.mjs gained a fragment, the stand-ins and a closure
that respects scopes; check-ui-pieces passes on it with its own record
unchanged. Seven other suites read a `TextField` as the caption and the
input it draws: check-devmode (485 to 488 checks: every text field is
named through a field label and given no accessibilityLabel of its own,
the captions, the placeholders), check-type-scale (150 to 161: a look
handed to the piece is read as given to the input's and the label's
style, as long as the piece's own source gives them there and nowhere
else), check-i18n (490 to 491), check-notes (262 to 263: the sweep of
scroll views that hold a text field), check-price-alerts (102 to 105),
check-multisig (453 to 455) and check-bridge. The record of the content
containers and cards was brought up to date by the builder with
`--update-record` and no flag (28 sites, children only). The record of
style literals is unchanged.

**The CTO's review.** The piece, the looks and the diffs of the seven
changed suites and of the suite registry read whole; of the helper the
lines it lost, and of the new suite its header and its record commands.
No check was weakened: where check-multisig and check-price-alerts held
the order "caption, then input" in a screen, they now hold it in the
piece. Its own evidence, not resting on the builder's suite or helper:
(1) a script of the CTO's (kept as .local/p35/slices/st16-own.mjs)
pairs, file by file and in source order, every TextInput of 06c631c with
the element at its place now and compares as source text the props in
their order, the field both halves are spread from, the label's
children, the label's and the input's styles against the look named, and
the fill: 73 pairs in the files that changed, 72 converted with no
difference and one input (Contacts) unchanged; the stylesheet names that
differ are import aliases of the same stylesheet, read at the imports;
(2) no `TextField` is given a ref, a key, a nativeID or one of the three
props a field label gives its input (accessibilityLabel,
accessibilityLabelledBy, accessibilityHint), which its type refuses too,
so the order in which the piece spreads the field's props and the
screen's cannot matter; (3) the record re-made with `--record` from the
tree of 06c631c, where no piece exists, with only the suite and its
helper copied in, is the builder's record byte for byte (88 places in 34
files); (4) the sixteen inputs left are in files the change does not
touch, but for the one in Contacts, which the comparison shows
unchanged; (5) the list of all 72 converted fields with their labels and
values, read: addresses, amounts, names, notes, weights, thresholds,
hashes and pasted records, approvals and signatures, and no phrase,
private key, PIN or passphrase. Its own mutations, 44, planted one at a
time in the real files and run against nine suites (kept as
.local/p35/slices/mut16.mjs with its output): twenty of the piece (no
prop of the screen reaching the input; a default added for spelling
correction, for capitals, for hiding what is typed; a second reader of
what is typed; six props swallowed on their way; the label or the input
without its half of the field; the colours, the fill, the border; the
label's text; the order of label and input), eight of the looks,
fourteen of the screens (a keyboard, a spelling or a clipboard setting
dropped or added, another look, another field, another caption, a value
or a handler of another field, the note field no longer saving when
left) and one each of the Spanish table and of a handler's body. All 44
are caught by named FAIL lines: 43 by check-ui-fields, thirteen of those
by a second suite as well. The one check-ui-fields does not catch, the
screen's props spread before the field's, is the same program for every
caller the type allows (see (2)); check-type-scale and
check-price-alerts catch it because they pin that source.

**Not verified.** Nothing was seen on a device; owed there (C-82): the
forms of Sessions, Multisig's create form and its three paste boxes, the
add forms of Tokens and Solana tokens, the price field of Price alerts,
the signature box of Cold sign, the note sheet of Activity, the amount
field of Bridge and the cards of Guardians, each against the old code,
with TalkBack on one field and with typing and a paste into an address
field. The suite draws through stand-ins: it shows props, styles and
texts, not pixels, the native input, the keyboard or what TalkBack says.
That the pairing link carries a key is the builder's reading and was not
checked against the WalletConnect specification; the input is left alone
either way.

The secret scan of the staged change is clean (39 files), and the CTO's
searches of the added lines find nothing but 111 hashes of children in
two records (83 of labels in the record of check-ui-fields, 28 of sites
in the record of check-ui-containers; corrected on 2026-12-27: this
entry first said "in the record"). The whole offline runner, alone, on
the tree of the commit: all green (engine 1,636; app 16,674 across 91
suites; repository suites 3,656 across 21; 121 steps and 2 skipped; 303
s), the counts of the builder's own run.

### The ninth push of phase 35 (2026-12-27)

Under the Chairperson's answer of 2026-12-27 ("approved to push phase
35"), the CTO pushed `6db1b03..07d8888` at 18:47 UTC (three commits:
7985905, ba46d3a, 07d8888). The checks before the push, all on 07d8888:
the whole offline runner in the main checkout, ALL GREEN (engine 1,636;
app 16,674 across 91 suites; repository suites 3,656 across 21; 121
steps, 2 skipped; 330 s); the secret scan of each of the three commits'
whole trees, clean; the CTO's own search of the 9,187 added lines and
the 116 lines of the three messages for pairing links, session keys, API
keys, uuid-shaped strings, runs of 64 hex characters, long URL paths,
paths under the secrets folder, the user's name and address and the
private matter of H-04: nothing but 111 lines with 64 hex characters,
each the hash of children in a record: 83 of labels in the record of
check-ui-fields (app/scripts/fixtures/ui-fields-before.json) and 28 of
sites in the record of check-ui-containers; no commit from before the
rebuild of 2026-12-26 reachable from main. CI on the pushed commit
completed with success (Linux), seen at 18:58 UTC.

### p35-s20 (2026-12-27): the WalletConnect provider hands what it draws to a host component (stage 3, slice 20; commit 12ec0b9)

One builder on Opus, under .local/p35/BRIEF-st20.md, on 07d8888, side by
side with the builder of slice 19. The CTO committed its patch as it
was.

**What moved.** WalletConnectProvider
(app/src/wallet/WalletConnectContext.tsx) answers a connected app's
requests and until now also drew, around every screen: a view that fills
the window, the screens in a view that is hidden from a screen reader
while a sheet shows, the floating "Connected apps" notice, and the sent
view or the approval sheet for the head of the queue. The drawing is now
`WcSheetHost` (app/src/components/WcSheetHost.tsx). The provider still
decides and computes everything in its own render: it builds one value,
either the sent view's result with its Done handler or the twelve props
of the approval sheet, and hands it to the host with the flag that a
sheet shows, the notice and the count of screens that show the notice
inline. The host calls no hook, holds no state and reads no context; it
places what it is given in the same views, in the same order, with the
same keys. `ConnectedAppsNotice` moved unchanged, with its stylesheet
entries, to app/src/components/ConnectedAppsNotice.tsx; the in-app
browser imports it from there. WcApprovalSheet.tsx is not changed.

**What did not move.** The queue, the handlers, the device prompt, the
spending gate, the endpoint check, the refusals and their order. The
provider still imports from component files three things that draw
nothing (`useAppLock` of LockGate.tsx, `txApprovalAllowed` and five
types of WcApprovalSheet.tsx, `spendingGateForQuote` of
SpendingPolicyViews.tsx), and app/src/wallet/connectivity.ts still draws
the offline banner itself; the brief left these to phase 36. So the
architect's sentence "after this the wallet folder imports no screen
component" holds only in this sense: the provider imports nothing to
draw with but its host. The new rule lists what the wallet folder takes
from react-native, the component, screen and ui folders and the theme,
name by name with a reason (thirteen entries, 23 names, in eight files,
among them five files that load react-native lazily); a name that is not
listed fails check-wc-host.

**What differs, not on the screen.** One component level more between
the context's provider and the outer view, the same in every state, so
nothing is mounted again. The sheet's props reach it through a spread
object, its key written before the spread.

**Checks.** The new suite check-wc-host (133 checks) draws the provider
under Node with the helper of slices 15 and 16, extended: React's hooks
are stand-ins (each useState takes its value from the state being drawn,
by the name it is declared under; each useCallback records its calls and
runs nothing; effects are recorded and not run), every wallet module the
provider imports is a stand-in that records its calls, and the sheet and
the sent view are stand-in elements. For 21 states it holds three
readings to a record taken from the tree before the host existed
(app/scripts/fixtures/wc-host-before.json): the tree of elements with
every prop and key and every slot, what each function handed to an
element calls, and the calls made while the provider is drawn, in order.
The states: no request; a proposal, and one being approved; a request of
a regular account with another request busy and an earlier answer
running; a request of a smart account whose owner is the active,
upgraded account, and one whose owner is another account; a request of
the in-app browser; the sent view with a request behind it, and alone;
the notice floating, claimed inline, dismissed, newer than the one
dismissed, and held back by a proposal; the app locked; no wallet ready;
the wallet wiped while a sent view is held; a watch-only account; an
account with an imported key; and the notice component floating and
inline. `--update-record` needs `--accept-drawing-changes`,
`--accept-handler-changes`, `--accept-render-call-changes` or
`--accept-states-added-or-gone` for each kind that differs. The
builder's 25 mutants of the host and the provider and eleven of a copy
of the helper are caught. source-query.mjs gains `importRuleRows` (every
import, re-export, `import()` and `require()` of a folder against a list
of named exceptions), with ten checks in check-source-query (324 to
334). Five suites that pinned the provider's JSX read the provider's
value and the host: check-aa, check-wc, check-key-import, check-browser
and check-sheet-a11y (99 to 103); the builder ran each mutation those
pins caught on the base and on the new tree, and each is caught on both
(.local/p35/slices/p35-st20-pin-mutants.txt and -base.txt). The records
of check-ui-containers, check-ui-pieces and check-ui-fields do not
differ.

**Two entries added to a list that was to shrink.** The notice's texts
"Connected apps" and "Dismiss" are written in English in the source and
were never in the string table; the coverage scan (check-i18n-coverage)
reads app/src/components and not app/src/wallet, so it saw them for the
first time when the notice moved. They are now two entries of the scan's
allow-list with the reason its file keeps "for any text found later".
Nothing changes for a user: they were English in every language and
still are. Their translation is new visible text and is listed with the
English remnants of slice 10 (C-95).

**The CTO's review.** The source diff and the diffs of the five
converted suites read whole; of the new suite its header; of the helper
the lines it lost. Its own evidence, not resting on the builder's suite
or helper: (1) a script of the CTO's (kept as
.local/p35/slices/st20-own.mjs) compares the provider's source of
07d8888 with the new one: from its imports to the place where it builds
what is drawn, 52,446 characters, identical; the twelve props of the
sheet equal to the JSX attributes of before in name, order and source
text, the key being the item's key in both; the sent view, the view of
the screens and the floating notice with the same props; the notice's
function and each stylesheet entry identical; (2) the record re-made
with `--record` from a clean tree of 07d8888, with only the suite and
the helper copied in, is the builder's record byte for byte (21 states);
(3) the reason given to the two allow-list entries is one the list's own
file defines for this case. (4) Its own mutations, planted in the files
by a script (kept as .local/p35/slices/mut20.mjs) with six suites run on
each: 41 of 41 are caught by named FAIL lines: thirteen of the host (the
view of the screens may be collapsed, is never hidden, is hidden at the
wrong moment; the notice floats though a screen claims it; a constant
key for every sheet; the sent view without a key; busy and the earlier
answer not passed on), seventeen of the provider (a prop of the sheet
taken from another value, two handlers' arguments changing places,
Reject or Done doing nothing, the smart-account option withheld, a test
network called a main network, nothing or no notice handed to the host),
six of the notice, one of the in-app browser and four of the import rule
(connectivity.ts taking one more name, another wallet module importing a
piece of app/src/ui, the provider importing the sent view or the theme
again). check-wc-host catches 40, 23 of them alone; the one it does not
see, the in-app browser no longer claiming the notice, is the browser
screen's own and is caught by check-browser. The first form of one
mutation changed only a comment and was caught by nothing; aimed at the
code it is caught by two suites. Seen beside it and not traced further:
with lanes.ts importing a piece of app/src/ui, check-aa and
check-key-import stop with an uncaught error and no named line
(check-wc-host names the import); the slice changes neither lanes.ts nor
how those two suites load it.

**Not verified.** Nothing was seen on a device; owed there (C-82): one
connection of an app, one request approved and one rejected; that a form
on the screen behind keeps what was typed while a sheet comes and goes;
with TalkBack, that the screen behind is hidden while a sheet shows; the
notice floating on a screen and inline in the in-app browser; the sent
view before the next request's sheet. The suite draws through stand-ins:
the handlers' bodies are not run by it (they are the same source), and
the tree is drawn with TypeScript's JSX transform, not the one Metro
uses, so how a key written before a spread reaches React on a device is
shown only by the runner's bundle step building. The record holds the 21
states listed and no other combination.

The secret scan of the staged change is clean (16 files). The CTO's
searches of the 11,965 added lines and of the message find nothing: the
addresses in the record are four made-up ones of one repeated byte, and
the URLs are of example hosts. The whole offline runner, alone, on the
tree of the commit: all green (engine 1,636; app 16,821 across 92
suites; repository suites 3,656 across 21; 122 steps and 2 skipped; 445
s), the counts of the builder's own run.

### The tenth push of phase 35 (2026-12-27)

Under the Chairperson's answer of 2026-12-27 ("approved to push phase
35"), the CTO pushed `07d8888..7e0c834` at 20:23 UTC (two commits:
12ec0b9, 7e0c834). The checks before the push, all on 7e0c834: the whole
offline runner in the main checkout, ALL GREEN (engine 1,636; app 16,821
across 92 suites; repository suites 3,656 across 21; 122 steps, 2
skipped; 408 s); the secret scan of each of the two commits' whole
trees, clean (860 files each); the CTO's own search of the 12,178 added
lines and the 93 lines of the two messages for pairing links, session
keys, API keys, uuid-shaped strings, runs of 64 hex characters, long URL
paths, paths under the secrets folder, the user's name and address and
the private matter of H-04: nothing; no commit from before the rebuild
of 2026-12-26 reachable from main. CI on the pushed commit completed
with success (Linux), seen at 20:38 UTC.

### p35-s19 (2026-12-27): the Swap screen's flow kept apart from its layout, and a refreshed quote announced (stage 3, slice 19; commits ea86e5f and 17f8844)

One builder on Opus, under .local/p35/BRIEF-st19.md, on 07d8888, side by
side with the builder of slice 20; three patches (the flow, the
announcement, and, after the CTO's review, more checks). The CTO joined
them onto 12ec0b9 and committed the first and third as one commit and
the second as its own.

**What moved (ea86e5f).** SwapScreen.tsx (1,900 lines) held the views of
a swap and the handlers that quote, approve an allowance and sign and
send the swap from a regular account or as one smart-account operation.
The handlers are now three layers. `app/src/screens/swap/swap-flow.ts`
has the phase type, a table of the phase each outcome leads to
(`SWAP_PHASE_AFTER`) and five steps (`requestQuote`,
`continueFromReview`, `approveAllowance`, `swapFromAccount`,
`swapFromSmartAccount`); a step receives every effect it uses, returns
an outcome and shows nothing, and the file imports types only.
`app/src/screens/swap/useSwapFlow.ts` holds the state that was the
screen's and, in `bindSwapActions`, the real effects and for each
outcome the alert, notice or form error and the phase the old handler
gave it; the three device-prompt texts are its arguments to
`requireLocalAuth`, word for word. The screen keeps the views (1,331
lines) and its export. The views were not split further: each needs
twelve to twenty-five of the screen's values, and decision 5 (Q-02)
would rebuild the confirm layouts.

**What did not move.** The order of the gates of each step, as the CTO
read them in the old handlers and in the new steps side by side: the
approval checks that the endpoint the approval was prepared through is
still the wallet's, then asks the device prompt, then signs; the two
swaps first refresh a quote older than 60 seconds and send nothing, then
check the endpoint, then (smart account only) the bundler's fee floor
and the guard's "final" stage, then the spending limits, then the device
prompt, then (smart account only) the guard's "approved" stage, and sign
last, for the address the transaction was prepared for. The texts, the
alerts' titles, the phases and the order of the state sets are those of
the old handlers.

**What differs, not on the screen.** What an outcome sets is set a few
microtasks later, after the step's promise; sets that had no await
between them are still one group, and the record's render counts are the
same. The review's "Refresh quote" names a handler of the hook instead
of holding it inline (one changed line in the record of
check-ui-containers). The smart-account session and its endpoint are
refs of the hook, set by the screen's effect through `setSmartSession`;
the effect's dependency list gains two stable setters. The builder's
first tree failed the runner at the lint step for passing refs to a
function during render and for a missing dependency; the tree committed
is the repaired one.

**Checks.** The helper `app/scripts/swap-trace.mjs` runs the real screen
under Node: a small stand-in for React (state per hook in call order,
effects after the render, a render on a later task), every other module
a stand-in chosen by its resolved path (an import with no stand-in is
refused), every call of the wallet, the network, the device prompt, the
signature, the alerts and the clock recorded with its arguments, every
state set recorded by its variable's name, and after each step the
headers and buttons of the view and the renders it took. The new suite
check-swap-flow holds 65 scenarios to a record taken from the tree
before the change (`--record` refuses a tree that has swap-flow.ts); it
runs each step with recording fakes (the gates in order, nothing signed
or sent when one refuses, the exact approval amount, the kind 'swap' on
a submission, the arguments of the spending limits); it holds
swap-flow.ts to an import closure of itself alone and to reaching
nothing of React Native, AsyncStorage, the secure store, the key vault
or the device prompt, with a reviewed list of 25 parameters the reach
rule cannot follow; all with planted mutants, a mutant whose anchor is
not found exactly once being a failure. Table A of the brief (every
`setPhase`, `Alert.alert` and `setNotice` of the old code, 65 rows, each
with its row in the new code) is kept as
.local/p35/slices/p35-st19-table-a.md. Six suites that pinned the old
handlers' text read the three files, each with its old mutation still
caught and new ones: check-swap, check-aa, check-notes, check-lending,
check-lanes and check-tokens; check-lending's count of guarded prompts
now also reads the .ts files under src/screens. The three prompt texts
moved in the coverage scan's allow-list with their file.

**The CTO's review, and what it sent back.** The source read whole
against the old handlers; the diffs of the six converted suites read
whole; of the new suite and the helper their headers and the lines of
the third patch's helper change. Its own evidence: (1) the record
re-made with `--record` from a clean tree of 07d8888 with only the suite
and the helper copied in: the builder's record byte for byte, twice (59
scenarios, then 65); (2) fifty mutations of its own (kept as
.local/p35/slices/mut19.mjs), planted in the files with seven suites run
on each. On the builder's first tree 43 were caught by behaviour and
SEVEN SHOWED GAPS IN THE CHECKS, all of one kind, an argument a step
passes on that the checks never told apart from another: the address a
transaction was prepared for could be replaced by the owner of the
moment at the signature of each of the three steps and at the spending
limits (two of these four showed a failure only because the change broke
the anchor of one of the suite's own mutants); the spending limits of
the smart-account swap could be told the node's endpoint for the
session's; the refusal "the network changed while this screen was open"
could be removed; and the clearing of the smart-account session could be
removed. The code in these places was moved as it was, and the CTO's
search of the suites of 07d8888 for the four places finds no check of
them before the slice either. The builder closed them with a third patch
that touches no file under app/src: fakes whose prepared-for address and
session endpoint differ from the owner and the node's, twelve rows and
eighteen mutants for them, and six more scenarios in the record (the
network changed at three places where a transaction is prepared and at
the allowance poll; the active account going away while a smart-account
quote is on the review or the confirm, which is how the session can be
cleared and which also reaches the two "session expired" paths no
scenario reached before). The CTO's comparison of the two records: the
59 scenarios of the first are in the second unchanged and in order. Run
again on the joined tree, with four suites, the fifty mutations are all
caught by a line that states behaviour
(.local/p35/slices/mut19c-out.txt).

**The announcement (17f8844, finding ACC-5 of the review of
accessibility).** The notice that a quote older than 60 seconds was
refreshed and nothing was sent was a plain line of text: a person using
a screen reader heard nothing, and a second press confirmed numbers that
had not been read. On the review, the confirm and the smart-account
confirm the notice is now drawn by `<WarningBox announce>`: one
accessible element, a polite live region on Android, and the screen
reader's focus moved onto it after layout and a short delay (read in
app/src/ui/WarningBox.tsx). The notice that the quote was refreshed
after an approval uses the same slot and is announced as well. The flow
does not change: the record passes as it is. THIS CHANGES WHAT IS SEEN:
a warning box in place of a line in the accent colour. It is a proposal
of the reviewing team, made under the Chairperson's standing answer of
2026-12-26 and reported to them. The old line's style entry stays in the
stylesheet, unread, because the record of the type scale lists it. Four
rows of check-swap-flow draw the three views with a notice, with four
mutants; the record of check-ui-containers changes at the three places.
The builder looked at the Bridge screen and changed nothing: its 60
seconds are a timeout of the quote request whose refusal is already
announced, and its own notice after an approval is a plain text that is
not announced.

**Not verified.** Nothing was seen or heard on a device. A code comment
of 2026-09-28 in app/src/wallet/swap.ts says the quote service lists
main networks only, and pass p35-emu3 saw only the view that asks for a
key: on Ethereum Sepolia the review, the approval and the confirm
probably cannot be reached, which no request was made to confirm, so the
record is the evidence for them. The helper assumes that React Native
renders a set made after an await on a later task; the render counts in
the record rest on that. Not held by behaviour: the branch of the hook
for no configured endpoint; whether the app ever shows the Swap screen
while no account is active (the two new smart-account scenarios assume
only what the context's type allows). On a device only: whether TalkBack
says the notice twice, whether focus lands before a quick second press,
VoiceOver on iOS, the Spanish reading.

The secret scan of each staged change is clean (16 and 4 files). The
CTO's searches of the 7,528 added lines of the three patches and of the
two messages find only made-up or public values: transaction hashes of
one repeated byte, four hashes of children in the record of
check-ui-containers, URLs of example hosts, and seven addresses used as
fixtures (among them the test USDC contract and the two example
addresses of EIP-55), none of them an account of the project. The whole
offline runner, alone, on the code of each commit over 12ec0b9: all
green (the first: engine 1,636; app 17,013 across 93 suites; repository
suites 3,656 across 21; 123 steps and 2 skipped; 380 s; the second: app
17,021; 372 s). The two commits were made on 7e0c834, whose tree differs
from that of 12ec0b9 only in the four files of the records batch before
this one; the tree of each commit is therefore the tree that was run
plus those four files, and the runner on the whole of it is the one of
this records batch.

### The eleventh push of phase 35 (2026-12-27)

Under the Chairperson's answer of 2026-12-27 ("approved to push phase
35"), the CTO pushed `7e0c834..7040fd0` at 21:38 UTC (three commits:
ea86e5f, 17f8844, 7040fd0). The checks before the push, all on 7040fd0:
the whole offline runner in the main checkout, ALL GREEN (engine 1,636;
app 17,021 across 93 suites; repository suites 3,656 across 21; 123
steps, 2 skipped; 414 s); the secret scan of each of the three commits'
whole trees, clean (865 files each); the CTO's own search of the 7,736
added lines and the 117 lines of the three messages for pairing links,
session keys, API keys, uuid-shaped strings, runs of 64 hex characters,
long URL paths, paths under the secrets folder, the user's name and
address and the private matter of H-04: nothing but 22 lines with 64 hex
characters (transaction hashes of one repeated byte in the record of
check-swap-flow and its suite, and three hashes of children in the
record of check-ui-containers) and one URL of an example host that ends
in such a hash; no commit from before the rebuild of 2026-12-26
reachable from main. CI on the pushed commit completed with success
(Linux), seen at 21:50 UTC.

### p35-emu5 (2026-12-27 and 28): the emulator pass on 07d8888, before and after by script; nothing signed

One agent on Opus, under .local/p35/BRIEF-emu5.md, on Expo Go with the
emulator's real wallet, from about 18:50 UTC on 2026-12-27 to 03:00 UTC
on 2026-12-28. The old code was 8657107 (the Metro that pass p35-emu4
left), the new code 07d8888, which adds the second and third parts of
slice 10, slice 15 and slice 16. It does not hold slices 19 and 20. The
pass signed nothing, sent nothing, stored nothing and made no
WalletConnect connection. The evidence is in .local/p35/emu5/ (mode 700;
630 captures, masked after the comparisons, with the route, the
keyboards and the spoken text beside them).

**The app loads.** Metro bundled 2,549 modules (2,540 before) with the
package-exports warnings seen before and no error. The intent that
reopens the project did not reload a running Expo Go onto the new Metro,
so the agent force-stopped Expo Go and opened it again, as docs/DEMO.md
allows; the app started locked and was unlocked with the emulated
finger. No red screen, no yellow box. Home shows the same balances, and
Settings → Accounts the same accounts in the same order with Account 1
active.

**Before and after: 313 pairs, no difference a user would see.** The
same screens were captured under both codes at the same positions and
compared by pixels from 136 px down. 150 pairs are identical. The others
differ by the text cursor and its handle, the keyboard's row of
suggestions, live data (fees, gas prices, a bridge quote, the price of
ETH, the ages of Activity's rows), a scroll that came to rest 21 px
elsewhere (compared again at that offset; the whole scroll range is
equal), or, in five captures, the one-pixel edge of a badge or a chip
(below).

- Text fields (slice 16), 207 pairs over 61 fields: the forms of
  Sessions (grant, subscription, recurring, DCA), Multisig (create and
  the record's paste box), Tokens, Solana tokens, Price alerts,
  Guardians, Inheritance, Recover, the Bitcoin payment request of
  Receive, Bridge, Staking, Handle, Contacts and the rename field,
  Spending limits, Settings → Accounts (the new account's name and the
  watch form), Activity's note sheet and Cold sign. Each field at rest,
  focused, typed into and cleared. For all 61 the input type, the
  keyboard's options and the placeholder are the same before and after;
  three fields hold a fee the app fills in from the network, which
  differs by nature.
- Rows, badges and switches (slice 15), 46 pairs: the review of a send
  from the regular and from the smart account and with "Hide amounts"
  on, the reviews of Staking and Bridge, the Handle check, Cold sign for
  the smart account, Approvals, the NFT detail, Passkey, Upgrade at
  rest, the recovery overviews and Prove ownership. 29 identical, 17
  different by a fee, a gas price or a quote only.
- Sentences (slice 10), 26 pairs in English and 34 in Spanish: the
  Inbox, Notifications, Price alerts, the records backup section, Custom
  networks, Activity, Find my tokens, and in Spanish also Upgrade and
  Cold sign. 22 and 27 identical; the others live data or an edge. No
  sentence differs in either language; the words that stay English with
  the app in Spanish are the same words before and after.

**With TalkBack, on the new code.** Read from what TalkBack spoke, by
the method of p35-emu1. A field's label is one stop and the field the
next, and the field is spoken with its label: "Ethereum address", then
"… Edit box for Ethereum address"; "Amount (test ETH)", then "Amount,
for example 0.0002. Edit box for Amount (test ETH)"; "Paste the multisig
record", then "Record text. Edit box for Paste the multisig record". On
the review of a send every label and every value is a stop of its own,
the badge is spoken "Ethereum Sepolia TESTNET — test funds only", and
with "Hide amounts" on the preview is spoken "You send (amount hidden)
USDC". The dumps of the accessibility tree of the three fields and of
the review, taken under both codes, agree node for node in class, text,
description, state and bounds but for the fee; the old code was
therefore not served again to be heard.

**Findings, none caused by the new code.**

1. With "Hide amounts" on, a send's review hides the amount only in its
   preview line: the Amount row ("0.000001 USDC") and both balance rows
   are shown and spoken as they are, under the old code and the new
   alike. For the reviewers (C-103).
2. One-pixel edges again: the lower outline of the "smart account"
   badges in one capture of Activity, and the lower edge of the asset
   chips in four captures of Cold sign in Spanish, whose bounds differ
   by one pixel between the two dumps. A second capture of that Spanish
   screen under the new code is identical to the old one, pixel for
   pixel. The same kind as C-99, still unexplained.
3. Once, the review's note on the recipient said "Token transfers could
   not be searched: the endpoint refused the search."; two reviews
   minutes later searched as usual. The endpoint's answer of the moment.

**What the agent did beyond the brief, as it reported.** It answered the
app's own lock with the emulated finger twice (after a reopening of Expo
Go under the old code, when its script lost its way in Spanish and
pressed Back out of the project; and after the reload), each time after
reading that the keyguard was not showing; the brief's "no device prompt
answered with the finger" was meant for approvals, and the rules for the
emulator allow this unlock. For Cold sign it made the watched address
the active account and Account 1 again afterwards, in both languages. It
began the captures of the fields three times, because the emulator was
slow with its window behind another and because the Escape key did not
close the number keyboard; the first two sets were deleted. Two captures
written to the repository's root by mistake were moved into the evidence
folder.

**Checked by the CTO.** At the device at 03:01 UTC: the emulator up, the
keyguard not showing, Expo Go in front, TalkBack off, the input method
Google's, only port 8081 reversed, Metro's two processes running from
wt-app48 at 07d8888 and the two of wt-app47 gone, nothing on port 8082,
the busy file removed, the main checkout clean. On two public nodes at
block 12427256: the smart account's nonce 71, its deposit and its test
USDC, and the development account's test USDC, all as before the pass.
By a script of the CTO's own over the kept captures: 313 pairs, 150
identical from 136 px down, and the differences of the fields that are
smallest are a column five pixels wide and 54 high, the cursor. The kept
text files hold no run of 32 hex characters, no uuid, no pairing link
and one URL, whose path is masked. Not checked by the CTO: each of the
163 differing pairs one by one; the spoken text beyond the file of the
review with amounts hidden.

**Not reached, and why.** Lend (on Arbitrum Sepolia only; the network
was not changed); the stale-price note (no prices on a test network);
the confirm of Upgrade and a revocation in Approvals (they build on the
network and no earlier pass recorded the step; no approval exists); a
row of Activity opened (it opens the block explorer in the browser); the
Solana token send; Swap beyond its "Open Settings" view (no key for
quotes); the manual symbol fields of Tokens; the approval and
signing-request boxes of a multisig; the Handle's second field; the
fields of the endpoint, indexer and API-key sections of Settings (never
focused, by the rules); TalkBack in Spanish and on the smart account's
review.

### p35-emu6 (2026-12-28): the closing emulator pass on 7040fd0: a connected app, one payment, and Swap's first view (slices 19 and 20)

One agent on Opus, under .local/p35/BRIEF-emu6.md, on Expo Go with the
emulator's real wallet, from 03:04 to 03:35 UTC, on the model of pass
p32-7h and with its helper scripts. The old code was 07d8888 (the Metro
that pass p35-emu5 left), the new code 7040fd0, whose app and packages
folders are those of 17f8844: it adds slice 20 and slice 19. The
connected app was the demonstration's agent Scout
(demo/agent-purchase/run.mjs, the scripted brain, Path 1, no settlement,
no model, no key of the project, a public node). The emulator was fast
throughout (a capture with its dump took about four seconds). The
evidence is in .local/p35/emu6/ (mode 700; the consoles, the captures
and dumps of both codes, the chain readings, the spoken text, the helper
scripts); the raw consoles, the files that held a pairing link,
WalletConnect's state folder and the node file were deleted with their
folder at the end.

**What was approved, signed, rejected and paid.** The finger answered:
the app's own lock once, after the reload; two connections to Scout as
the smart account (one under each code); one purchase approval ("Sign
typed data"); one payment. Rejected: the purchase card under the old
code (Run A) and under the new (Run B), and the second payment of the
trial. The keyguard was read as not showing before each.

**The one payment.** Run C (`--wallet-trial payment-again`, on the
connection Run B had kept) paid 0.25 test USDC from Account 1's smart
account to the development account: transaction
0x371229c431589e421339de7f57c2572ca43625c5906fc01ff7e36ae4fccf8c04,
block 12427366, status success, a bundle transaction to the EntryPoint
with one Transfer of 250000 base units of the test USDC. The fee,
0.000000048879065136 test ETH, came from the account's EntryPoint
deposit. Afterwards the smart account holds 16.884804 test USDC, its
deposit is 0.000470469279622900 test ETH and its nonce for key 0 is 72;
the development account holds 23.372600 test USDC. The run ended with
"The wallet trial payment-again went as it should: the wallet answered
the altered request with the app's answer to "Reject" ("User
rejected."). The altered payment was not sent. The purchase itself was
paid once, as usual." and exit code 0, and the connection was ended.

**Slice 20, seen, with no difference from the old code but live data.**

- The "Connection request" sheet, at its top and at its end after "Smart
  account" was chosen ("Will connect: Smart account 0xD31c… (owner:
  Account 1 (0x772e…F44F))"): identical under both codes, by pixels and
  by the whole dumps.
- The "Sign typed data" sheet with the purchase card, seven pages under
  both codes, with the rows "Signing smart account" and "Owner (signs)":
  the dumps agree node for node but for the line that holds the expiry
  and the digest; the pixels differ besides only where the scroll
  indicator was caught at another moment of its fade.
- The payment's sheet, "Batch request (1 call)", with the line "This
  payment matches the purchase you approved on this connection: 0.25
  USDC to 0x16DA2CAeaDa26516F919C6872F6C38AB378CaC5C. Item, as the
  request names it: Squeaky Bone" under the account rows, and after it
  the sent view: "Batch sent to the bundler", "Sent for Scout (personal
  agent, demonstration).", then "Included on-chain — succeeded."
- The sent view before the next request's sheet: the trial's second
  request was sent at 03:25:14, while the sent view showed; the sent
  view stayed alone until "Done" was tapped at 03:25:31, and the second
  sheet showed at 03:25:37.
- The second sheet, with its warning in the amber box, "A payment with
  these terms was already sent on this connection for the purchase you
  approved (0.25 USDC to 0x16DA2CAeaDa26516F919C6872F6C38AB378CaC5C).
  Approving this one pays a second time. Item, as the request names it:
  Squeaky Bone": the approving button disabled under "Scroll to the end
  of this request to approve it." on pages one to five and enabled on
  the sixth, the end. Rejected.
- A form on the screen behind: the amount and the label typed into the
  payment request of Receive (Bitcoin; Ethereum's has no label) before
  Run C were still there after three sheets and the sent view had come
  and gone over them.
- The notice "Scout (personal agent, demonstration) disconnected.":
  floating over Connected apps, Home, the list of Apps and the form, and
  inside the layout below the bar when a listed site is open, where it
  was dismissed. On the list of Apps identical under both codes by
  pixels and dump; in the site's view the dumps are identical and the
  pixels differ only inside the web page.
- With TalkBack, by the method of p35-emu1, on the purchase card's sheet
  under the new code: the first stop is "New request: Sign typed data.
  Warning: UNVERIFIED — the dApp's origin could not be confirmed. Its
  name and URL are what the dApp says about itself.", each row of the
  card is a stop with its label ("Company (as the request names it):
  Shiba Supply Co."), each warning begins "Warning: ", and the footer
  speaks "Sign. Button" and "Reject. Button". Forward through every stop
  and past the footer, and backward from the first, focus stayed in the
  sheet (55 steps forward, 40 back); it never landed on anything of the
  Connected apps screen behind. The one stop outside the sheet is Expo
  Go's own floating "Tools" button.

**Slice 19, as far as the device shows it.** Swap opens from Home on its
"Open Settings" view, because the real wallet stores no key for quotes;
that view is identical under both codes (pixels and dump). Nothing else
of Swap was reached.

**The app loads.** Metro bundled 2,553 modules (2,549 under the old
code) with the five package-exports warnings seen before. No red screen,
no yellow box; Home pixel for pixel as at the start; the same accounts
in the same order with Account 1 active; no connection listed.

**Observations, none a difference between the codes (C-103).**

1. After the sheets had come and gone the form's label field kept its
   text but no longer held the focus it had before. Not compared with
   the old code.
2. At the end Home was 136 px short again, after the keyboard had been
   used on Receive's form: another path to C-17.
3. The dump of the accessibility tree taken while a sheet shows lists
   the nodes of the screen behind it, under the old code and the new
   alike, although TalkBack reaches none of them. A dump therefore
   cannot show that the screen behind is hidden; only the spoken stops
   can.
4. The first capture of Connected apps after the cold start showed
   "Connecting to the WalletConnect relay…" for a moment. Not compared
   with the old code.
5. Seen by the CTO in the capture: the floating notice lies over the top
   of the screen behind it and covered part of a button of the Receive
   form. It floats at the same place under the old code.
6. The demonstration's `--dry-run` names the account given with
   `--account` only together with `--payer regular`; otherwise it says
   "from the smart account".

**Not seen, and the agent's own mistakes.** With TalkBack the approving
button was heard only enabled: the agent had scrolled the card to its
end before turning TalkBack on, so the disabled state was not heard. The
pages of the connection sheet were not counted. The agent listed
WalletConnect's state folder once (the command showed only the folder's
own entry and its parent's, no file name). The notice arrived before the
capture of the form, so one capture holds both. Beyond the brief it made
a dry run of Run C and compiled the masking helper.

**Checked by the CTO.** At the device at 03:35 UTC: the emulator up, the
keyguard not showing, Expo Go in front, TalkBack off, the input method
Google's, only port 8081 reversed, one Metro process running from
wt-app49 at 7040fd0 and those of wt-app48 gone, nothing on port 8082, no
run still going, the busy file and the pass's scratch folder removed,
the main checkout clean. On two public nodes: the receipt (block,
status, the one Transfer of the token with its sender, payee and amount;
its other log is the fee paid by the EntryPoint), and at block 12427413
the nonce 72, the deposit and both balances as reported. In the kept
files: no pairing link (the pattern is found only in the source of four
helper scripts), no uuid, no URL path, and no run of 32 or more hex
characters but public addresses, the Transfer event's topic and the
transaction hash. The CTO looked at the captures of the second sheet and
of the form with the notice, and read the closing lines of Run C's
console. Not checked by the CTO: the other captures and dumps one by
one; the spoken text beyond what the report quotes.

## Phase 35 closing status (2026-12-28)

Phase 35 opened on 2026-12-26 and is closed on 2026-12-28 by the CTO: of
the architect's twenty slices nineteen are done and the twentieth waits
for a decision, the six emulator passes have seen what a device can show
under the rules for the real wallet, and the Chairperson's message of
2026-12-27 asked for the next iteration to be prepared "for when phase
35 is completed and pushed". It is closed with open items, as the phases
before it were; each stands in docs/OPEN_ITEMS.md under the id given
here, and nothing is restated. The cleanup is not finished: a second
iteration follows as phase 36 (the paragraph "Phase 36" below). The
plan's sixteen items in four stages, the six defects it named, and what
became of each:

Stage 1, the ground:

1. The census checked. PARTLY: the architect confirmed the census's main
   findings in the code (p35-0), and each slice confirmed the counts it
   acted on, several of which were wrong (the constants of slice 10,
   C-95; the uses the `Notice` piece was planned for, C-80). The
   reports' lists of "suspected, not confirmed" were not worked through
   as lists (C-104).
2. The checks made ready for change. DONE: one shared harness (p35-1,
   5207f80); questions about the source by its structure and across
   files and through a React context (p35-2, 2f25d9e; p35-3, 5452b9d;
   p35-3b, 770c876; p35-s4, fe18288); the byte-for-byte pin of the
   English replaced by one snapshot with an update command (p35-s1,
   7cf300e); the checks of Home, Send and Settings asking about parts,
   with their wiring pins marked (p35-s18, 5876c07; p35-s17). Left: the
   suites not on the harness (C-65); the limits that the CTO's mutations
   showed (C-79); the marks of Settings' checks classified by count
   (C-93).
3. The runner and the secret scan. DONE (p35-tool; cba2bae, a74a7ae,
   21d1c39): the scan reads through one process, the runner runs steps
   side by side and one suite by name under the offline guard. C-75 is
   closed by it. Left: what the guard does not cover (C-81); checks that
   fail once under load (C-84).
4. The small guards. PARTLY: the offline guard hides the secrets folder
   from every way of reading a file (p35-tool, a74a7ae). NOT DONE, and
   without a row until now (C-104): the engine's tests type-checked and
   the engine linted, the compiler option, and one convention for the
   live scripts.
5. The records and the documents. DONE for the records (p35-rec: this
   register, docs/DEVICE_STATE.md, AGENTS.md cut back to rules,
   decisions, holds and the current phase) and for decision D3, the
   privacy notice and the documents that described the app of phases 2
   and 3 (p35-D3, 84b1a2c; p35-docs, 5a214e6). NOT DONE:
   docs/MAINNET_READINESS.md, docs/AUDIT_SCOPE.md and the feature table,
   which phase 34 handed over (C-49, C-50, C-51). Left besides: C-68,
   C-69, C-76, C-85.

Stage 2, the review of the user experience:

6. The flows, on the emulator. DONE (p35-0b); C-64 is closed.
7. The words. DONE (p35-0).
8. The look. DONE (p35-0).
9. Access. DONE (p35-0).
10. The architect's plan. DONE (p35-0b): twenty slices for stages 3 and
    4, ten decisions for the Chairperson (Q-02) and a list for a further
    phase. Its evaluation of the adapter layer of decision D3 did not
    argue for building it now; the layer stays later, new work, and
    docs/ARCHITECTURE.md says so.

Stage 3, the structural repairs, carried out as the architect's slices
(C-80 lists every commit and is closed with this status; what each slice
leaves has a row of its own):

11. The engine's transport. DONE (slice 2, p35-s2, c99896a). Left: the
    Bitcoin and Solana halves.
12. One reader for "was this included?". DONE for a transaction (slice
    5, p35-s5, 52437ba) and for a smart-account operation (slice 6,
    p35-s6a and p35-s6b), which removes the cause of the statuses that
    stayed "waiting". Left: the places the readers do not cover, by the
    CTO's narrow decisions (C-86, C-89; the product questions Q-26 to
    Q-31).
13. The lane guard in the one function every operation is sent through.
    DONE (slices 7 and 8; p35-s7, 2bd16fe; p35-s8, 2793bf0). C-74 is
    closed by it, with this status: the guardian recovery's submission
    has the guard. That is a change in a flow that handles keys, made as
    a repair and reported (C-92).
14. One home for the words. PARTLY (slice 1; slice 10 in three parts,
    p35-s10a, p35-s10b, p35-s10c): a wallet module hands on a key and
    the string table holds the sentence, for the modules done. Left: 287
    constants by a direct count of phase 36's architect, 291 by the
    CTO's subtraction, the difference not explained (C-95); the engine's
    sentences; the device prompts, which are slice 11 and wait for the
    reading of a rule (Q-45).
15. Shared sizes and components. DONE as far as the reviewers' values
    are settled (slices 3 and 13 to 16): the type scale names the font
    sizes of 72 files; `Screen`, `Card`, the label-and-value row, the
    network badge, the consent switch row and the text field are pieces
    of app/src/ui, each held to a record of what the places drew before.
    Left: C-83, C-90, C-96, C-98, C-100; the `Notice` piece, cut from
    slice 16 until a second tone exists.
16. The largest files split. PARTLY: the smart-account module is a
    family of seven files (slice 9), Settings is section components
    (slice 17), the WalletConnect provider draws through a host (slice
    20) and Swap's flow is apart from its views (slice 19). Left: the
    send path in aa.ts (C-94), what the wallet folder still takes that
    draws (C-101), Swap's views (C-102); the wallet provider, the
    approval sheet and six flows are not started.

Stage 4, the changes to the user experience. Of the ten decisions the
Chairperson approved two on 2026-12-27 and both are built (slice 12,
p35-s12: a device check before the final "Wipe wallet", and a
test-network banner that names its scope; C-91). The others are not
answered (Q-02). Of the reviewers' small proposals that need no
decision, a few were made in passing (the notice of a refreshed quote is
announced, with slice 19; part of the rule that no text is under 12
points, with slice 13); the rest is not started and goes to phase 36.

The six defects the census found that are not debt. ALL REPAIRED: the
two unnamed switches (p35-2; not heard with TalkBack, C-66); the session
revocation's deadline (p35-def, 15f5cbe; C-70 closed); the account list
that could be written over (p35-def-b, 32ebe4f; C-71 closed), with a way
out in Settings that no device has shown (C-82); the nine labels that
stayed English (p35-def, f75c7fa; C-72 closed, C-78); the privacy notice
(p35-docs); the hand-written base64 (p35-def, eba6d83; C-73 closed).

What a user sees differently after this phase, each made under the
standing answer of 2026-12-26 on the reviewers' proposals or as a
repair, and reported to the Chairperson: the device check before the
wipe and the banner (approved first, Q-02); font sizes moved to the type
scale by one or two points in many places, with the tables in the
entries of slice 13; the notice of a refreshed swap quote as a warning
box that is announced; the guardian recovery's submission refused while
another operation of the account is unconfirmed (C-92); a notice and
"Reset account list" when the stored account list cannot be read; spoken
names for two switches and nine labels in the app's language.

The rules of the phase, as kept. No feature was added. Every slice meant
to leave behaviour as it is ran the whole offline runner on its tree and
was tried with mutations of the CTO's own, and the gaps those found were
closed before the commit or are recorded (C-79). The key vault was not
restructured and no dependency was upgraded. The demonstration and the
prototypes stay. Two incidents: the one recorded as "The stash incident
of 2026-12-27, and the rule that follows from it" (no agent uses `git
stash`; Q-13); and, recorded here, that on 2026-12-27 the CTO reset the
uncommitted working tree of a finished review before looking at what it
held. It held the working copy of a records batch that was already on
main (83e824d), so nothing was lost; since then a tree is looked at
before it is reset.

On the emulator. Six passes (p35-emu1 to p35-emu6), all in Expo Go on
the real wallet but for the wipe, which was tried to completion on the
development build's throwaway wallet (p35-emu2); that wallet's phrase
appeared in an agent's output and its address is never funded again
(docs/THREAT_MODEL.md, F-116). The passes compared captures of the old
and the new code by script and found no difference a slice did not mean,
but live data and one-pixel edges that are not explained (C-99, C-103).
They made two sends of 0.000001 test USDC and one payment of 0.25 test
USDC from Account 1's smart account, all to the development account.
What no device has shown is one row (C-82); what the passes found
besides is C-97 and C-103, and one wording question (Q-43).

Pushing. The Chairperson approved the pushing of this phase on
2026-12-27 (Q-01, H-05). Eleven pushes are recorded in the entries, each
with its checks, the last up to 7040fd0 with CI succeeding. The records
of the two last emulator passes and this closing status are pushed after
it; that push is recorded where the next phase's record begins. No
answer names phase 36: its commits stay local until the Chairperson says
otherwise.

Counts at the close: engine 1,636; app 17,021 across 93 suites;
repository suites 3,656 across 21 (at phase 34's first push: 1,566;
14,364 across 75; 3,466 across 19). The phase's last code commit is
17f8844; the commits after it change documents only. Sixty-eight commits
carry the phase's name up to 7040fd0.

What the phase delivered, in one paragraph: the causes of the defects
carried since phase 33 are removed (one transport that keeps a node's
error, one reader for inclusion, the lane guard in one function); the
checks can ask about structure and behaviour, so that a file can be
split without rewriting them, and the largest module, Settings, the
WalletConnect provider and Swap are split behind records of what they
did before; the font sizes of 72 files have names, and screens draw
their content, cards, rows, badges, consent switches and text fields
through shared pieces; the wallet modules done hand on keys and the
string table holds the sentences; one register holds everything that is
open; and two of the Chairperson's decisions on the user experience are
built and seen.

Phase 36. The Chairperson's message of 2026-12-26 allows a further
iteration of the cleanup to begin without a further word, and the
message of 2026-12-27 asked for it to be prepared. An architect on Opus
has written its plan on 7040fd0, kept with the CTO until the phase's
record opens: twenty-five slices in four stages (the checks; the words;
the structure; the reviewers' small proposals), estimated by judgement
at 304 to 440 builder hours. Three things in it are the Chairperson's to
decide and are put with this closing: where the mandate feature goes
(Q-44), whether the key vault's two tables of prompt sentences may read
the string table (Q-45), and a confirmation before a send to a known
burn address (Q-46).

Questions the phase put to the Chairperson that are not answered: the
later half of decision 2 and decisions 3 to 10 of the user experience,
with the five status words (Q-02); the wording of one risk note (Q-43);
Q-44 to Q-46. Older ones stand (part 2 of the register), among them the
lane guard's product questions (Q-26 to Q-31), the audit (Q-09) and the
old stash (Q-13).

## The phase 35 running status, moved verbatim from AGENTS.md at the close

PHASE 35 IS OPEN since 2026-12-26: the cleanup of the technical debt
alone (docs/phases/phase-35.md). Its rules: no new feature; a change
meant to leave behaviour as it is shows it by the runner before and
after and by mutations; the key vault is not restructured; no dependency
upgrade; nothing cited as evidence is removed. Done: stage 1, four
defect repairs, the four reviews and THE ARCHITECT'S PLAN OF TWENTY
SLICES (p35-0b), of which slices 1 to 9, 12, 14 to 20, 13 (but for files
that wait for the look's reviewers, C-90) and three parts of 10 are done
(last code commit 17f8844). Slices 14 to 16, 19, 20: screens draw
through pieces of app/src/ui, WalletConnect through a host, Swap's flow
is apart from its views; records hold each (C-96, C-98, C-100 to C-102).
Slice 10: a wallet module hands on a string id, no second English; 291
such constants remain (C-95). Of the ten decisions, 1 and 2a are built;
the others wait (Q-02). Left: 11, which waits (C-80). SEEN ON THE
EMULATOR (p35-emu1 to p35-emu6): every slice a device runs, two
smart-account sends, a payment through a connected app; NOT SEEN: what
C-82 lists; one-pixel edges unexplained (C-99). No agent uses `git
stash`. For new code: docs/CONTRIBUTING.md. Counts: engine 1,636; app
17,021 across 93 suites; repo suites 3,656 across 21. Open items: the
rows of docs/OPEN_ITEMS.md whose "Since" is 35.

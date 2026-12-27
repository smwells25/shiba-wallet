# Phase 35: a cleanup of the technical debt, with a review of the user experience

PHASE 35 IS OPEN since 2026-12-26 ("The opening", after the plan, gives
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

### p35-def (2026-12-26): three early defect repairs (commits 15f5cbe, f75c7fa, eba6d83); the fourth is being finished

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

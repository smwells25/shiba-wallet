# Contributing

This repository is public. Two rules matter more than any other:

1. **No secret is ever committed.** API keys, project ids for paid
   services, recovery phrases and private keys live only in the git-ignored
   `.dev-wallet/` directory or in the app's runtime settings. A pre-commit
   hook and a CI step enforce this (see below).
2. **Everything stays green.** `npm test` must pass before a change is
   committed; CI runs the same command on every push and pull request.

## Toolchain

Node.js 24 (the team uses 24.21.0 via nvm). If your shell still resolves an
older Node first, put Node 24 on PATH before running anything:

```sh
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
```

The engine packages are npm workspaces at the repository root. The Expo app
in `app/` is deliberately not a workspace member and has its own lockfile;
it consumes the engine through `file:` dependencies (see `app/README.md`).
Install both trees:

```sh
npm ci                 # repository root: engine packages and their tools
(cd app && npm ci)     # the app's own dependency tree
```

`npm ci` in `app/` works before the engine is built: the `file:`
dependencies are installed as symbolic links (`app/node_modules/@shiba-wallet/core
-> ../../../packages/core`), and the test runner builds the engine before
any app step uses it. CI installs both trees with `--ignore-scripts`, and
the full test run passes that way from a fresh checkout.

## One-time setup: the pre-commit secret scan

Enable the committed hooks once per clone:

```sh
git config core.hooksPath scripts/githooks
# or: npm run hooks:install
```

From then on every `git commit` runs `scripts/githooks/secret-scan.mjs`
over the staged version of each added or modified file and refuses the
commit when it finds:

| Rule | What it matches |
|---|---|
| `alchemy-key` | An Alchemy-style key in a URL path: `/v2/<key>` or `/nft/v3/<key>` (20 or more key characters) |
| `zerodev-project` | A UUID inside an `rpc.zerodev.app` URL, or assigned to `ZERODEV_PROJECT_ID` |
| `nownodes-key` | A key assigned to `NOWNODES_KEY`, sent as an `api-key` value, or a UUID on a line that mentions NOWNodes |
| `mnemonic` | A run of words from the BIP-39 English wordlist, in any letter case, that holds a phrase with a valid checksum (named as such), or that is 12 or more words long and holds 12 words in a row of which at least 9 are different (a phrase with a typo, or part of one; program text that repeats the same few list words is not reported) |
| `private-key` | `0x` plus 64 hex digits shortly after a word such as key, priv or secret |
| `dev-wallet` | Any value stored in your local `.dev-wallet/` (also the main checkout's when you commit from a linked worktree), or a staged file inside `.dev-wallet/` |

The scanner never prints a value it found, only a shortened form, so its
output is safe to paste into an issue or a CI log.

Accepted values are listed, each with its reason, at the top of
`scripts/githooks/secret-scan.mjs`:

- `REOWN_PROJECT_ID`: the WalletConnect / Reown project id is a public client
  identifier that the app ships on purpose.
- BIP-39 phrases whose entropy is a single repeated byte, such as
  `abandon … about`. These are the published BIP-39 test vectors the tests
  use; they can never protect funds.
- Two synthetic private keys used by offline engine tests.

If the hook flags a value that is genuinely public, add it to that allow
list with a reason in the same commit, so a reviewer sees it. Do not use
`git commit --no-verify` to get around a finding; CI scans the whole tree
again and will fail.

To scan the whole committed tree yourself:

```sh
npm run secret-scan    # node scripts/githooks/secret-scan.mjs --tree HEAD
```

The hook needs `node` (version 14 or later works) and the root
`node_modules` (it reads the BIP-39 wordlist from `@scure/bip39`). If either
is missing it refuses the commit instead of skipping the scan.

## Running the tests

| Command | What it runs |
|---|---|
| `npm test` | Everything, offline: engine build and vitest (five packages), every offline app suite, the repository suites (listed in `REPO_SCRIPTS` in `scripts/ci/suites.mjs` and run from the repository root), `expo lint` with zero warnings allowed, `tsc --noEmit` over the src and test folders of each engine package (its `tsconfig.test.json`) and over the app, and `expo export --platform android` as a bundle smoke test. This is what CI runs. |
| `npm run test:live` | The same plus the live suites and live sections (read-only requests to public endpoints, and to keyed endpoints when `.dev-wallet/env` provides the keys). Developer machines only. |
| `npm run test:engine` | Engine build and vitest only. |
| `npm run test:app` | Engine build and the app script suites only. |
| `npm run lint` | Engine build and `expo lint`. |
| `npm run typecheck` | Engine build, then `tsc --noEmit` over the src and test folders of each engine package (`packages/<pkg>/tsconfig.test.json`, which extends the package's own `tsconfig.json` and emits nothing), then the app's `tsc --noEmit`. Vitest does not check types, so this is the only step that compiles the engine's tests. A test that passes an explicit `undefined` for an optional property on purpose (the app compiles without `exactOptionalPropertyTypes`, so such a value can reach the engine) keeps the value and carries a `@ts-expect-error` comment that names the error code and the reason; a suppression that is no longer needed fails the step. |
| `npm run bundle` | Engine build and the Android bundle export. |

All of these call `scripts/ci/run.mjs`; pass extra options after `--`, for
example `npm test -- --skip-bundle --verbose`. Options:

- `--mode offline|live` (default offline)
- `--only engine,app,repo,lint,typecheck,bundle` (the engine build always
  runs first)
- `--suite <name>` to run a single suite: `npm test -- --suite check-wc`
  builds the engine and runs just that suite, under the same offline
  guard as a whole run. It can be repeated, and `check-` and `.mjs` may
  be left out. In the main checkout this is the way to run one suite.
- `--jobs <n>` to run up to n steps side by side (default 1). The
  printed result, the totals and the exit code are the same as with one
  job; the steps listed in `RUN_ALONE` in `scripts/ci/suites.mjs` run
  afterwards by themselves. Four jobs were measured on one developer
  machine only (about five minutes against about eight).
- `--skip-bundle`, or `SHIBA_CI_SKIP_BUNDLE=1`, to leave out the export
- `--verbose` to stream every step's output
- `--logs-dir <dir>` to keep each step's full output somewhere specific
  (by default a new directory under the system temp directory, printed at
  the start and end of the run)

The runner prints one line per step with its pass and fail counts and
duration, then a summary. A step fails when its process exits non-zero, when
it prints a summary with a non-zero failure count, when an app suite that
should print `N passed, M failed` prints no such line, or when it exceeds its
timeout (its whole process group is then killed, so the runner never hangs;
`SHIBA_CI_TIMEOUT_SCALE=2` doubles every timeout on a slow machine).

### Offline mode

In offline mode the engine tests and app suites run with
`scripts/ci/offline-guard.mjs` preloaded. It refuses every network
connection except loopback, and it makes the `.dev-wallet/` directory look
absent to every function of `node:fs` that takes a path: reading,
listing, stat, streams, links, watching, copying, and also writing and
removing, in worker threads too. It does not cover a program other than
Node that a suite starts, or a Node child started with `NODE_OPTIONS`
removed; the header of the guard lists what is left. A suite that only reads `.dev-wallet/env` to decide whether to run
its live section (check-doge, check-indexer) therefore behaves on a
developer machine exactly as it does in CI. The runner reports how many
network attempts and `.dev-wallet` reads it blocked for each step, and a
step that attempted any network connection fails, even if the suite itself
tolerated the refusal.

### The count of style literals

`check-source-query` pins, per property, how many size literals (font
size, line height, weight, padding, margin, gap, radius) the app's styles
write outside `app/src/ui` and `app/src/theme-tokens.ts`, and how many
colour literals outside `app/src/theme-palette.ts`
(`app/scripts/fixtures/style-literals-baseline.json`). A change that adds
one fails the suite: use a token, or, where a literal is right, raise the
baseline in the same change with
`node scripts/check-source-query.mjs --lower-style-baseline --allow-rise`
in `app/` and say why in the commit. A change that removes literals
fails too until the baseline is lowered with the same command without
`--allow-rise`, so that every fall is recorded.

### Screens and cards

A screen draws its scrolling content with `Screen` (`app/src/ui/Screen.tsx`)
and a card with `Card` (`app/src/ui/Card.tsx`). Each takes a `layout`: an
object that names the padding, gap and, for a card, the radius. `Screen`
renders the app's ScrollView and `Card` a View; both pass every other prop on,
and a style the screen gives as well comes after the layout's, so it wins.
Where the element is not a ScrollView or a plain View (a FlatList's content
container, a Pressable card, a style handed to another component), use the
functions the pieces are made of, `screenContentStyle(layout)` and
`cardStyle(layout)`. Do not write a `content`, `list` or `card` entry into a
screen's stylesheet: `check-ui-containers` allows only the four that are left.

Write a layout's value as a token of `app/src/theme-tokens.ts` only where the
number equals the token (`layout.gutterForm` for 24, `layout.gutterList` or
`space.lg` for 16, `layout.bottomInset` for 48, `radius.lg` for 12); a value
that is no token's stays a number until the reviewers of the look settle it. A
number added to a layout is counted as a style literal (above), as it was in a
stylesheet.

`check-ui-containers` holds the content containers and cards of the screens to
a record of the same sites as last reviewed
(`app/scripts/fixtures/ui-containers-before.json`): the element, its function,
its attributes and children, and the values its style resolves to. A change to
a site (most often an edit inside a card or inside a screen's content, which
changes the site's children) makes that suite fail and name the site.

To accept a change, run `node scripts/check-ui-containers.mjs --update-record`
in `app/`. It prints every difference from the record, one line per site and
per kind of difference, and writes the record only when the children of sites
are all that differ. Any other kind of difference is written only with the
flag that names it: `--accept-style-changes` (a style value),
`--accept-attribute-changes` (an attribute or spread, for example
`keyboardShouldPersistTaps`), `--accept-element-changes` (the kind of element
or the function it sits in) or `--accept-sites-added-or-gone` (a new screen or
card, or one removed). Content handed to an element as a property counts as an
attribute: an edit inside Home's list header changes the FlatList's
`ListHeaderComponent` and needs `--accept-attribute-changes`. An attribute
longer than 160 characters is printed as the length and hash of each side and
the stretch that differs, with 40 characters of context. A misspelt flag is
refused and nothing is written.

Give only the flags for the changes you meant to make, and put the printed
lines in the commit message or the review, since they are what the review
reads. A site that cannot be read through `Screen` or `Card` is never written;
fix the piece instead.

### Rows, network badges and consent switches

A label above a value is drawn with `DetailRow` (`app/src/ui/DetailRow.tsx`),
the badge that says whether the network is a test network or a main network
with `NetworkBadge` (`app/src/ui/NetworkBadge.tsx`), and a switch beside the
sentence in which the user consents to go on against the wallet's advice with
`ConsentSwitchRow` (`app/src/ui/ConsentSwitchRow.tsx`), or with
`SimulationOverride` where the consent is "Send anyway" under a failed
simulation. Do not write another local `Row`, badge or switch row into a
screen.

Each piece takes a `look`, an object of styles. Use a shared look where the
screen's row is one of them (`detailRowLooks.strong` and `.plain`,
`networkBadgeLooks.banner` and `.compact`, `consentSwitchLooks.standard`, each
in a file beside its piece); a screen whose row differs keeps a look made of
its own stylesheet's entries, as Approvals does. The pieces only draw. What a
screen reader is told is the screen's to give (`rowSpoken`, `labelSpoken`,
`valueSpoken`, `subSpoken`, the switch's `accessibilityLabel`, `textSpoken`),
and the state of a consent, when its row is shown and what its switch holds
back stay in the screen. A row whose look draws the label in capitals gives
`labelSpoken` with the label in its own case (`check-devmode` holds that), and
every use of a consent row names its switch (`check-sheet-a11y`).

`check-ui-pieces` holds every row component, every place that uses one, every
badge and every consent switch to a record of what those places drew before
the pieces existed and as last reviewed
(`app/scripts/fixtures/ui-pieces-before.json`), in English and in Spanish. To
accept a change, run `node scripts/check-ui-pieces.mjs --update-record` in
`app/`. It prints every difference and writes the record only when the
children of row places are all that differ; any other kind needs the flag that
names it: `--accept-attribute-changes` (an attribute or spread of a row
place), `--accept-element-changes` (the component a row place uses, or the
function a place sits in), `--accept-rendering-changes` (what a row component,
a badge or a consent place draws) or `--accept-places-added-or-gone`. A place
that cannot be drawn is never written. As with the record of the containers,
give only the flags for the changes you meant and put the printed lines in the
commit message or the review.

### Text fields

A text input with its label right above it is drawn with `TextField`
(`app/src/ui/TextField.tsx`). Give it a `field` from `useFieldLabels()`, the
`theme`, a `look` and the label as its children; every other prop goes to the
native input as you write it. The piece draws the label (spreading the field's
`.label`, in the muted colour) and then the input (spreading the field's
`.input`), as a fragment, so the gap of the view around them stands between
them. It holds no state and adds no prop of its own: the value, the handler,
the keyboard, autofill, spelling and clipboard settings are the screen's, and
a field for an address or a pasted record still says `autoCapitalize="none"`
and `autoCorrect={false}` itself. It takes no `style` and no accessibility
label; the look and the field give those.

A look is a label style, an input style and a fill (`'card'`, `'background'`
or `null`), typed `TextFieldLook`. Use a shared look where the screen shares
the stylesheet (`confirmFieldLook` in `app/src/ui/text-field-looks.ts`,
`recoveryFieldLook` and `recoveryCardFieldLook` in `RecoveryViews.tsx`);
otherwise declare a constant after the screen's stylesheet that names its
entries, as Swap does. Type the constant `TextFieldLook`, or
`check-type-scale` cannot follow its font sizes to the input.

An input into which a recovery phrase, a private key, a PIN, a passphrase or
an API key is typed keeps its own `TextInput`, written out in its screen, so
that everything that reaches it can be read in one place. So does an input
that is not this block (one that sits in a row with buttons, or whose label is
spoken differently from how it reads).

`check-ui-fields` holds every text input and every text field of the app to a
record of what it gave its input and its label before the piece existed and as
last reviewed (`app/scripts/fixtures/ui-fields-before.json`), in English and
in Spanish. To accept a change, run `node scripts/check-ui-fields.mjs
--update-record` in `app/`. It prints every difference and writes the record
only when the children of a label are all that differ; any other kind needs
the flag that names it: `--accept-attribute-changes` (a prop that reaches the
input, or a prop of the label), `--accept-element-changes` (the function a
place sits in), `--accept-rendering-changes` (what a place draws) or
`--accept-places-added-or-gone`. Give only the flags for the changes you meant
and put the printed lines in the commit message or the review.

### Font sizes and the type scale

The type scale is `typeScale` in `app/src/theme-tokens.ts` (eleven
steps, from `display` to `tag`). The files whose font sizes have been
named by it are listed, place by place, in
`app/scripts/fixtures/type-scale.json`, and `check-type-scale` holds
them to it:

- In a listed ("finished") file a font size is written as
  `typeScale.<step>.fontSize`, never as a number, in a stylesheet or on
  an element. A weight is the step's own
  (`typeScale.<step>.fontWeight`) or stays written, as the list says.
- A new place in a finished file is added to the list by hand, with
  its step, the size and weight before and now, and the style's other
  properties; the suite names the place until the list has it.
- A stylesheet style of a finished file that sets no font size (a card,
  a row, a gap) is held, as source text, to
  `app/scripts/fixtures/type-scale-styles.json`. A change to such a
  style is made in the record too, in the same commit, so that the
  commit shows it; until then the suite names the style and prints its
  properties as the record would hold them. Inline styles, styles a
  function builds and the values of the tokens a style names are not
  held by it.
- A size may differ from what it was only by a row of the look
  review's table, kept as `TABLE_ROWS` in the suite: the place names
  its row, starts from a size the row moves, lands on the row's step
  and moves by at most 2 dp. Two rows may move a size that was already
  a step's: card titles (15 to 16) and text fields (14 or 16 to 15).
  The rows today: section titles (17 to `title3`), success titles (22
  or 26 to `title1`), card titles, text fields, tags (10 or 11 to
  `tag`), and three rows that each name the one place they may move
  (`only`), which the suite refuses for any other: Home's chain name
  (17 to `title3`), Home's stale-price note (10 to `caption`) and
  Activity's modal title (17 to `title3`, a departure from the table).
- A size that was no step's goes to a nearest step. A row may waive
  that with `nearest: false`, and only for a place its `only` list
  names; today that is the stale-price note, which the look review's
  table puts at 12 although 11 is nearer.
- A style of a finished file that is given to a text field
  (`TextInput`) is drawn at the `body` step. A style handed to a
  component of the app is followed one level: when that component
  draws a text field, the suite reports the place.
- A size that is no step's and that no row covers stays a number, and
  its file stays out of the list, until the reviewers of the look
  decide it.
- The stylesheet of Settings (`app/src/screens/settings/styles.ts`) is
  also held to the record of the screen before it was split:
  `check-settings-split` reads a step there as the number or weight
  the list records as `before` for the place. A style added to that
  stylesheet with a font size goes into the list in the same change.

Naming a file's sizes lowers the count of style literals, so the
baseline of the section above is lowered in the same change.

### The app's strings and their English snapshot

Every sentence the app shows is an entry of `app/src/i18n/en.ts`, with its
Spanish draft in `app/src/i18n/es.ts`. `check-i18n` checks them. Four rules
follow from it:

- A new string id is added to a named group in `app/scripts/check-i18n.mjs`
  (one of the lists of later entries, or a prefix group). An id in no group
  fails the suite.
- The English text of every entry is pinned byte for byte by a snapshot,
  `app/scripts/fixtures/i18n-english-snapshot.json`: one array of
  `{ "id", "en" }` objects, sorted by id. Moving a line inside `en.ts`
  changes nothing. Rewording one fails the suite, which names each id that
  differs. Keep the array form: an object keyed by id lets the pre-commit
  secret scan see runs of BIP-39 words across entries (the comment above
  the snapshot code in `check-i18n.mjs` explains why).
- Sentences that functions build from entries (for example a fee line with
  an amount and a symbol in it) have recorded calls in the golden files,
  `app/scripts/fixtures/i18n-*-golden.json`: each call's function, its
  arguments and the English it returned. `check-i18n` replays every call
  and requires that English, so it checks how a sentence is put together,
  not only the entries' text.
- After a deliberate rewording, run
  `node scripts/check-i18n.mjs --update-english-snapshot` in `app/`. It
  rewrites the snapshot files, re-records every golden call whose English
  changed (only that call's recorded output, in the file's own formatting),
  and prints each changed sentence and each re-recorded call with its old
  and new text. That output, and the fixtures' diff, belong in the review
  of the change. A change it prints that you did not intend is a bug in the
  function that builds the sentence, not something to record. A file with
  nothing changed is not written. A few sentences are also pinned word for
  word inside `check-i18n.mjs` itself (the check's name says "exact"); if
  one of those was reworded, that check still fails after the command and
  its pin is edited by hand.

A removable module's ids (see `scripts/ci/check-removable-modules.mjs`) are
not in the general snapshot. They live in the module's own snapshot file,
inside one of its places; the file is named in the module's registration,
between its markers in `check-i18n.mjs`. The same update command writes it.

A wallet module does not keep a second copy of a sentence. It hands on the
entry's id with its parameters (the type `Wording` of
`app/src/wallet/broadcast-outcome.ts`), a screen shows it with `t(id,
params)`, and what has to stay English whatever the app's language (an error's
message, a sentence kept in a record or sent to another program) is made with
`translateIn('en', id, params)` at the place that needs it. A component that
calls `t()` calls `useI18n()` itself: unlike the `<T>` element, `t()` does not
render again when the language changes. `check-wallet-words` holds the
sentences moved this way to a record of what the code rendered before the
move, in English and in Spanish and at every place a screen shows them
(`app/scripts/fixtures/wallet-words-before.json`). Its `--record` runs only on
code that still has the constants, so extend its rows and take the record
before removing a constant, and take it again from the changed tree only after
a deliberate rewording, which the review then names.

### What a wallet module may draw

A wallet module (`app/src/wallet`) draws nothing itself. A provider that has
something to show, as the WalletConnect provider has its approval sheet,
computes every value in its own render and hands it to a host component in
`app/src/components`; the host calls no hook, holds no state and reads no
context, and only places what it is given (`WcSheetHost.tsx` is the one host
so far). The handlers, the device prompt and every check before a signature
stay in the provider.

What the wallet folder still takes from react-native, from the component,
screen and ui folders and from the theme is listed name by name, each with its
reason, in `WALLET_DRAWING_IMPORTS` in `app/scripts/check-wc-host.mjs`. A name
that is not on the list fails that suite, and so does an entry that is no
longer taken, so the list is cut when an import goes and is never grown to
make the suite pass: a new entry needs a reason a reviewer accepts.

The same suite draws the WalletConnect provider under Node, through stand-ins,
in each state that decides what it shows, and holds three readings to a record
(`app/scripts/fixtures/wc-host-before.json`): the tree of elements with every
prop and key, what each function handed to an element calls, and the calls
made while the provider is drawn. A deliberate change is accepted with `node
scripts/check-wc-host.mjs --update-record` and the flag that names the kind of
change (`--accept-drawing-changes`, `--accept-handler-changes`,
`--accept-render-call-changes`, `--accept-states-added-or-gone`); the command
prints every difference first. A new state the provider can be in gets a state
in the suite. The suite runs no handler's body and shows no pixel: a change to
how a request is answered is shown by the suites that read the handlers
(check-wc, check-aa, check-key-import, check-browser) and on a device.

### A screen that signs or sends: the flow apart from the layout

A screen that signs or sends keeps its flow apart from its layout, as the Swap
screen does in `app/src/screens/swap/`. The steps that have an effect live in
a plain TypeScript module, `<name>-flow.ts`, which imports types only,
receives every effect it uses as an argument (the endpoint check, the spending
limits, the device prompt, the signature, the send, the wait, the clock),
returns an outcome and shows nothing; the table of the phase each outcome
leads to lives beside the steps. A hook, `use<Name>Flow.ts`, holds the flow's
state, supplies the real effects and gives each outcome the phase, alert or
notice the screen shows; the words of a device prompt stay in the hook as the
argument of `requireLocalAuth`, so that the scan of the string table still
finds them. The screen file keeps the views. A ref that a step reads lives in
the hook and is handed to the step as a function that reads it; it is never
read or handed on while the screen renders.

Before a screen is moved to this shape, what it does is recorded from the tree
before the move, scenario by scenario, and the new code is held to that
record. `app/scripts/flow-trace.mjs` runs a screen under Node from a table of
its files and its stand-ins and records every call and every state set in
order; `swap-trace.mjs`, the Swap screen's table, and `check-swap-flow.mjs`
show how. The record is not brought up to date from a later tree: a change of
what the screen does is a change of the record, made and reviewed on its own.
Then each step is run with recording fakes and planted mutants: its gates in
their order, the signature last, nothing signed or sent when a gate refuses.
In the fakes, two arguments that may differ in the app are given different
values (the address a transaction was prepared for and the owner of the
moment; the endpoint of a smart-account session and the node's), or a step
that passes the wrong one goes unseen. `recordArguments()` of `flow-trace.mjs`
makes fakes that record every argument a step passes, and its rule
`confusableProblems()` holds a table's world to different values for the
roles it declares. The import closure and a reach rule
hold the flow module to loading nothing of React Native, storage or the key
vault.

### Checks of Home, Send and Settings, and rebuilding a screen

The checks that read the Home, Send and Settings screens ask their
questions through `app/scripts/screen-parts.mjs`, so that they keep
holding when a screen is split into several files. Settings is split:
its route file is an index of rows, each row opens a sub-screen, and the
sub-screens draw section components written in `app/src/screens/settings/`;
a check that needs its text reads
`readScreen(appSource, 'Settings', 'ScrollView')`, which includes the
sub-screens, never a route file by its path. That reading has each
section's JSX where the screen draws it. A check of Settings whose name
begins with "wiring:" pins how the present screen is put together and
may be dropped on purpose by a rebuild; every other check is a rule to
keep. A sweep that lists the files of `app/src/screens` or
`app/src/components` reads their subfolders too. The helper treats these
files as one screen's parts:

- the route file, `app/src/screens/<Name>Screen.tsx`, which must exist;
- its views file, `app/src/screens/<Name>Views.tsx`, when there is one;
- every `.ts` and `.tsx` file under `app/src/screens/<name>/`, the screen's
  name with its first letter in lower case (`send/`, `home/`).

Code placed anywhere else is not seen. A rebuild that moves a screen's code
somewhere else has to extend this rule in `screenParts`, the one place that
defines it. Until it does, the checks that need the moved code fail; a part
the helper cannot find never makes a check pass. The checks ask about
structure, not text: which calls are made and with what arguments, which
elements are drawn with which attributes, and which conditions they sit
under (`callSites`, `elementsIn`, `guardsOf` and the rest, listed at the
top of the file). A check written this way protects something the user
relies on, such as a warning that must be shown, a device check that must
come before every signature, or an amount that Hide amounts must mask.

A check whose name starts with `wiring:`, with the comment
`// wiring pin (<Screen>.tsx): a rebuild of the screen may drop or move this on purpose.`
above it, is different. It pins how the screen happens to be written today:
a line of text, a link, the order of two calls that nothing depends on. It
protects nothing that another layer does not already protect (for example,
the route gate refuses every signing route for a watch-only account, so a
link that Home hides is wiring). Someone rebuilding the screen may change or
remove such a check together with the code it pins, and should say so in the
commit. A check without the mark is a safety check: rewrite it over the new
parts, so that it still fails for the mutation it was written against, and
do not remove it.

Each safety check comes with one or more mutants: a copy of the app's
sources with the protected thing removed or changed, which the check must
fail on. Mutants are built with `mutantCaught(q, edits, isCaught)` (and
`mutantTree`). Most edits are derived from the node the check itself
located (`{ node, to, what }`), so they follow the screen through a
rewrite. Some are literal edits (`[file, from, to]`) that insert code or
change a place the check does not locate. When a literal anchor is no
longer in the file, or a derived node can no longer be found, the suite
does not stop: it reports one failed check whose detail begins
`mutant could not be built:` and names the file or what was looked for.
The check above that line is the one that protects; the mutant only proves
that it still can. Re-anchor the mutant on the new code (or derive it from
a node the check locates), and run the suite again to see that the check
still fails on it. Do not delete the mutant to make the suite pass.

A screen may become an index of sub-screens. A sub-screen is a route of
its own that `App.tsx` registers as `<Stack.Screen name="…"
component={…} />`, with the component imported from a file of the
screen's folder other than the route file. `subScreens(q, name)` lists
them, and `subScreensReached(q, name)` tells which of them can be opened
from the screen; it follows only `navigate('Route')` and `push('Route')`
calls that name the route as a string, so an index driven by data is not
followed. `composedText` and `readScreen` write out the element each
sub-screen returns after the route's own, so a check that reads a
screen's text reads its sub-screens too. Settings is the only
screen with sub-screens today: eleven, one for each row of its index.

check-settings-split asks its rules over "places": the route's scroll
and the element each sub-screen returns. Every child the scroll drew
before the split must be drawn exactly once by the places together; each
component by one element that is a plain child of one place; and each
must be handed the props it was handed before, each from the same
sources, against `app/scripts/fixtures/settings-sections-before.json`.
That record is made with `node scripts/check-settings-split.mjs
--record-sections <the app folder>`, which refuses a tree whose Settings
already has a sub-screen. The suite also asks these rules of a made-up
index that it builds in memory, which must pass, and of variants of it
that must fail.

A check that reads a screen and that someone has judged NOT to be
wiring, where a reader might think otherwise, carries the comment `//
Not a wiring pin (decided for an index of Settings): <the reason>`. It
stays a safety check.

A module whose code was split into other files that it exports again
needs its mutants written with `writeModuleCopies` of
`app/scripts/harness.mjs`. The smart-account module is one:
`app/src/wallet/aa.ts` with `aa-submit.ts`, `aa-config.ts`,
`aa-client.ts`, `aa-wording.ts`, `aa-display.ts` and `aa-cold.ts`.
`writeModuleCopies` copies the module together with the modules it
re-exports values from, looks for each anchor in all of them, and points
every copy's import of another copied module (a bare `import './x.ts'`
included) at that module's copy, so a mutant is a separate instance of
the whole family. A copy of the first file alone would share the other
files' state with the real module, and a mutation of the moved code
would not be found. A check that reads the text of such a module reads
its re-exported files too (`valueReexportSpecifiers`), and a check that
needs one function reads it where it is defined
(`findExported` of `app/scripts/source-query.mjs`). A mutant that
cannot be built is reported as a failed check, and the suite goes on to
its summary.

Within the smart-account family no file imports `aa.ts`. Each file
loads at run time only the files that come before it in the order
`check-aa-split` states (`aa-submit`, `aa-config`, `aa-client`,
`aa-wording`, `aa-display`, `aa-cold`, then `aa.ts`), and takes a type
from a later one in a whole `import type` statement. New smart-account
code goes into the file of its subject, `aa.ts` exports its name, and
the rest of the app goes on importing from `aa.ts` alone;
`check-aa-split` names what it finds otherwise.

### A store that keeps a record in the device's storage

A module that keeps a versioned record (an object with a `version`
field, written as JSON under one storage key) does not read or write the
envelope by hand. It declares an `EnvelopeFormat` (the spelling of the
version field, the version, and its own cleaning function) and uses
`readEnvelope` or `parseEnvelope` and `encodeEnvelope` of
`app/src/wallet/stored-envelope.ts`. What the store does with each
outcome (absent, read, or unreadable with a reason) stays the store's
own decision, and a record that cannot be read is never written over
without a reason written beside the code.

`app/scripts/check-store-envelope.mjs` holds every such store to a
record of what it read and wrote before it used the helper
(`app/scripts/fixtures/store-envelope-before.json`). A new store is
added to the table in `app/scripts/store-envelope-trace.mjs`; a store
moved onto the helper later has its scenarios recorded from the tree
before it moves (`node scripts/check-store-envelope.mjs --record
--stores <name>`, in a worktree). The key vault (`storage.ts`) and the
app lock (`pin.ts`) do not use the helper.

### Adding an app suite

Every `.mjs` file in `app/scripts/` must be listed in `scripts/ci/suites.mjs`
with its kind (`offline`, `flag-live`, `env-live`, `live` or `helper`); the
runner refuses to start otherwise, so a new suite cannot silently miss CI. A
new suite should end with the line `N passed, M failed` (optionally prefixed
with its name) and exit non-zero when anything failed, and any live section
should run only behind `--live`.

`check-tokens.mjs` is classified `flag-live`: its offline checks (the ABI decoder and the token store) run in every mode, and `--live` adds the eth_call reads of USDC against the default mainnet RPC, so `npm test` covers it offline and `npm run test:live` covers the live section.
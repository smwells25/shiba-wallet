# A mandate feature in the app: design, and a recommendation on building it on test networks

Phase 34, item 8 (register row C-60 in `docs/OPEN_ITEMS.md`). Written on
2026-12-26 for the Chairperson's decision Q-42, "whether a mandate feature
is built on test networks in a later phase". This is a document only: no
code was written, no prototype was run, nothing was read from any network
and no emulator was used for it. Every statement of fact below cites the
file and line of this repository, or the entry of a phase record, where it
was checked. What could not be checked is marked **NOT VERIFIED**, with the
way to check it. Line numbers are those of the repository on 2026-12-26;
the names beside them find the place after the lines have moved.

It builds on `docs/AGENT_MANDATE.md` (the design and recommendation of
phase 33, called "the design document" below) and on the record of the
prototype that ran on Ethereum Sepolia (`docs/phases/phase-34.md`, entries
p34-4, p34-16a, p34-16b, p34-16c and p34-7a, and the section "A build of
our own of the five contracts"). The prototype is in
`scripts/prototypes/agent-mandate/`; the feature would not reuse it as it
is, but its encodings are the reference for the engine code described
here.

A feature in the app that grants, shows or ends a mandate is NOT approved
(`docs/OPEN_ITEMS.md`, H-12). Nothing here changes that.

---

## Part A. For the Chairperson

### What the feature would be

A **mandate** is a budget that the user gives an AI agent once, for
example "up to 5 USDC a day, 8 in all, only to this shop, until Friday".
Inside that budget the agent pays by itself, without the phone asking
each time. The limits are checked by contracts on the network, not by
this app, so they hold whatever the agent or the shop does once the
mandate is signed.

The money for a mandate sits in a **mandate account**: a separate smart
account of the user's, made for that one mandate, holding that one
budget and nothing else. The user's ordinary accounts are never exposed
to the agent. The agent makes its own key; the wallet never hands any of
its own keys to anyone.

The app would gain three things: a screen to **grant** a mandate (choose
the agent, the shop, the amounts and the end date, then approve four
steps), a screen to **show** each mandate (what was paid, what is left,
what the agent can still pay right now), and a way to **end** a mandate at
any time and take back what is left.

### What has been established

- On Ethereum Sepolia, a public test network, the whole idea ran for
  real on 2026-12-26 with throwaway accounts: an agent paid a shop four
  times by itself, and every limit held. Payments over the period's
  amount, over the total, to another address, of another kind, and
  after the end date were all refused by the network
  (`docs/phases/phase-34.md`, entry p34-16b).
- The user can end a mandate in two ways, and both stopped a payment
  that fitted every limit. A wallet restored from its recovery phrase,
  holding no copy of the mandate, could still end it
  (`docs/phases/phase-34.md`, entry p34-7a).
- The contracts deployed on the network are the published source code:
  the project compiled that source itself and got the same bytes, apart
  from values fixed at deployment such as a contract's own address
  (`docs/phases/phase-34.md`, "A build of our own of the five
  contracts").
- The app already refuses, on every connection to a website or app,
  the kind of signature that would turn such a contract into a power
  over the user's ordinary account (`docs/AGENT_MANDATE.md`, section 8).

### What has not been established

- **No audit covers the deployed version.** The two published audits
  name earlier versions of the code (`docs/AGENT_MANDATE.md`, section
  9, point 1). This matters before real money, not on a test network,
  where every smart-account feature of this wallet already runs without
  an audit of the deployed version (`app/src/config/readiness.ts`, the
  rows `session-keys`, `passkeys`, `guardians` and others).
- **An ending is not instant.** If the agent pays at the same moment the
  user ends a mandate, the payment can go through first. On the test
  network the ending happened to come first both times it was tried, but
  the design assumes the opposite. What is at risk is bounded by the
  mandate's own limits, and the screen says how much.
- **The wallet cannot find an unused mandate after a restore** without a
  copy kept somewhere. The design keeps that copy in the wallet's
  existing encrypted records backup (section 4).
- **A mandate account made from a recovery phrase has never been run**;
  the prototype used throwaway keys.
- **One finding on third-party code is kept in the project's private
  findings file** (`docs/THREAT_MODEL.md`, row F-118) and is the CTO's to
  weigh (section 15).

### What it would cost

About 126 to 176 hours of a builder's time, in twelve slices, as an
estimate and not a measurement (section 14). Test coins on Ethereum
Sepolia only, of the order of 0.01 test ETH and 2 test USDC, sent back
afterwards under the standing rule. Every step on the emulator would use
the development build's throwaway wallet; nothing would be installed on
any account of the emulator's real wallet.

### The recommendation

**A conditional go for building the feature on Ethereum Sepolia only, in
a later phase; a no-go for any main network.** The conditions to be met
before the first slice:

1. The CTO's weighing of the finding kept in the private findings file
   (`docs/THREAT_MODEL.md`, row F-118) is recorded there and does not
   stop the go.
2. The Chairperson decides that the design document's condition "only
   with the first two points of section 9 closed" (`docs/AGENT_MANDATE.md`,
   section 12) applies to main networks, since its first point, the
   audit, is still open; otherwise the answer is no-go until an audit.
3. Two design decisions are recorded as amendments to the architecture
   decisions: how a mandate account's address is derived from the
   recovery phrase (section 3.2), and that the mandate's record goes into
   the records backup (section 4).
4. The hold H-12 is replaced by an approval that names test networks
   only and verification with throwaway wallets only.

How sure the author is: moderately. The on-chain behaviour is well
evidenced for one test network; the app-side design is new and unbuilt,
and the hours are estimates. What would change the recommendation is set
out in section 16.

### What the Chairperson is asked to decide

Q-42: whether the feature is built on Ethereum Sepolia in a later phase,
with the four conditions above, or not built.

---

## Part B. The design

## 1. Words used here

- **Mandate.** A budget an agent may spend without asking, enforced on
  the network. In the contracts it is one **delegation**: a signed
  message from the mandate account naming the agent's address and
  carrying four **conditions** (called caveats by the contracts), each
  checked by a small contract called an **enforcer**
  (`docs/AGENT_MANDATE.md`, section 3).
- **DelegationManager.** MetaMask's contract that checks a delegation and
  its conditions and then has the mandate account make the payment
  (`docs/AGENT_MANDATE.md`, section 3).
- **Executor.** A module that an ERC-7579 smart account lets start
  actions from the account (Kernel's module type 2). The DelegationManager
  is installed on the mandate account as an executor
  (`scripts/prototypes/agent-mandate/mandate-lib.mjs` lines 273 to 286).
- **Owner.** The user's regular account (the phrase-derived address at
  `m/44'/60'/0'/0/N`), whose key controls the mandate account, as it
  controls the user's main smart account (`docs/ARCHITECTURE.md`,
  decision D8).
- **Main account.** The user's ordinary Kernel v3.3 smart account at
  salt N (decision D8), and the regular account itself when it is
  upgraded with EIP-7702.
- **Ending.** The owner's transaction that stops a mandate. In this
  design it is always the uninstall of the executor from the mandate
  account (section 7).
- **Redemption.** The agent's own transaction to the DelegationManager
  that makes one payment under the mandate.
- **The record.** What the wallet stores about one mandate on the phone
  (section 12).

## 2. What the design rests on

| Fact | Evidence | How strong |
|---|---|---|
| The four conditions (amount per period, total, payee, end time) held for every attempt to exceed them that was sent | `docs/phases/phase-34.md`, p34-16b, table (rows `refuse-period`, `refuse-total`, `refuse-payee`, `refuse-approve`, `refuse-batch`, `refuse-value`, `refuse-eth`, `refuse-other-redeemer`, `refuse-expired`) | Real transactions on Ethereum Sepolia, read on two nodes |
| The owner can deploy the mandate account, install and uninstall the executor, disable and enable a delegation and withdraw, each by an ordinary transaction, with no bundler | `scripts/prototypes/agent-mandate/README.md` lines 121 to 150 (by reading Kernel's source); p34-16b table rows `deploy`, `install`, `disable`, `enable`, `uninstall`, `withdraw` | Real transactions |
| An ending by uninstall stops a payment that fits every limit; so does a disable | p34-16b rows `refuse-disabled` and `refuse-uninstalled` | Real transactions |
| Installing the executor again makes an old delegation live again; an enable call from the account undoes a disable | p34-16b, "What the run shows" | Real transactions |
| A restored wallet holding only the owner's key and the account's index can end a mandate it no longer holds, by uninstall, and can disable a used one found in the logs | p34-7a, "The restored wallet" and "A mandate the chain never saw" | Real transactions |
| A mandate signed and never used leaves nothing on the chain and is live until the executor is uninstalled | p34-7a, "A mandate the chain never saw" | Real transactions and simulation |
| An ending placed before a payment in the same block stops the payment | p34-7a, "Race 1" and "Race 2" | Seen twice for real; the other order only in simulation |
| What was spent can be read back from the enforcers' storage | p34-16b, "Where things stand afterwards" | Real reads after every step |
| The deployed DelegationManager and four enforcers are the published source at commit `2125bb6` | `docs/phases/phase-34.md`, "A build of our own of the five contracts" | A compilation of the project's own |
| Public Ethereum Sepolia nodes keep about 10,000 blocks of logs, which makes a recovery from logs incomplete about a day and a half after a mandate's last event | p34-7a, "A finding for the design (item 8)"; the same two endpoints are the app's defaults (`app/src/config/evm-chain.ts` lines 190 to 202) | Observed on 2026-12-26 |
| A dApp cannot have this wallet sign typed data that contains the framework's `Delegation` type, on any connection | `app/src/wallet/walletconnect.ts` lines 1490 to 1545 (`DELEGATION_FRAMEWORK_TYPE`, `accountGrantInTypedData`); `docs/ARCHITECTURE.md`, note under D6 dated 2026-12-26 | Offline checks; not seen on a device (`docs/OPEN_ITEMS.md`, C-45) |

## 3. The shape in the app

### 3.1 One mandate per mandate account, never used again

The design document allowed several delegations per mandate account.
This design keeps exactly **one mandate per mandate account**, and a
mandate account is **never given the executor a second time**. Reasons,
each from the prototype's record:

- Uninstalling the executor ends every delegation of the account at once
  and needs no copy of any of them (p34-7a, `end-uninstall`). With one
  mandate per account, "end this mandate" and "uninstall" are the same
  act and cannot end a second mandate by surprise.
- Installing the executor again revives every delegation the account
  ever signed (p34-16b, `reinstall`; p34-7a, "State afterwards": "the
  executor must never be installed on that account again before that
  mandate's end time"). A mandate account that is never reinstalled
  cannot be revived.
- The enable call that undoes a disable (rule 6 of the design document)
  does nothing while the executor is not installed (p34-16b,
  `refuse-uninstalled` after `enable`).

A new mandate always gets a new mandate account. The cost is one account
deployment per mandate (767,082 gas on Ethereum Sepolia, p34-16b row
`deploy`).

### 3.2 How a mandate account's address is derived

The main account of phrase account N is the Kernel v3.3 account with
owner = account N's address and CREATE2 salt N (`docs/ARCHITECTURE.md`,
decisions D4 and D8; `app/src/wallet/account-ids.ts` lines 132 to 144,
`smartAccountSaltFor`; `createAaClient` in
`app/src/wallet/aa-client.ts`, where the salt is taken). The
engine computes the address from the owner and a 256-bit index
(`packages/chains-evm/src/kernel-account.ts` lines 323 to 337,
`predictKernelAddress`, which hashes the init data with
`toWord(options.index ?? 0n)`).

Proposal: mandate account m of phrase account N has owner = account N's
address and index `MANDATE_SALT_BASE + m`, with
`MANDATE_SALT_BASE = 2^255` and m = 0, 1, 2, … in the order the mandates
are made. Properties:

- It can never equal the main account: phrase-account salts are below
  2^31 (`smartAccountSaltFor` refuses anything at or above
  `IMPORTED_ACCOUNT_ID_BASE`, `account-ids.ts` lines 140 to 142), and an
  imported key's account uses salt 0 (line 139).
- One recovery phrase recovers every mandate account: a restored wallet
  recomputes the addresses for m = 0, 1, 2, … and asks the network
  whether each has code (section 8).
- It is a change to decisions D4 and D8, which say the salt is the
  account index. It needs a recorded amendment (condition 3 of Part A).

**NOT VERIFIED:** that `KernelFactory.createAccount` accepts an index at
or above 2^255 and deploys to the address `predictKernelAddress` gives.
The prototype used indexes 0, 1 and 2 only (p34-16b, "The parties";
p34-7a, "THE LIVE PASS"). To verify: a keyless `eth_call` of
`createAccount(initData, bytes32(2^255))` on Ethereum Sepolia, compared
with the engine's prediction; this is the first check of slice 1
(section 14).

The mandate account is not an account in the wallet's account list, is
never the active account, and is never offered as a sender anywhere but
on the mandate's own screens. Imported-key, watch-only and
multi-signature accounts cannot own one in the first build: an imported
key's accounts are not recoverable from the phrase (decision D9), and the
other two cannot sign alone (`account-ids.ts`, header).

### 3.3 How the wallet sends a mandate's transactions

Every transaction the owner sends for a mandate is an **ordinary
transaction from the regular account**, through the app's existing
send path (`app/src/wallet/send.ts` line 1003, `prepareEvmSend`, which
checks the endpoint's chain, the balance, the nonce and the fees, and
simulates the call; the precedent is the direct revocation of a session,
`app/src/wallet/sessions.ts` lines 2366 to 2428). No step uses a bundler
or a paymaster. Reasons:

- Every owner step was proven this way for real (section 2).
- The ending must not depend on a bundler: a bundler that is down,
  full or slow would delay the one step that limits a loss.
- The mandate account then needs no ETH of its own: its only asset is
  the mandate's token, which is what rule 3 asks.
- The development build's throwaway wallet has no bundler
  (`docs/DEVICE_STATE.md`, "The development build and its throwaway
  wallet"), so the whole feature can be seen on the emulator without
  one.

The cost is that the regular account pays the fees in ETH. On Ethereum
Sepolia on 2026-12-26 the owner's setup (deploy, install, fund) used
1,058,472 gas and the ending 41,895 (p34-16b table, rows `deploy`,
`fund-usdc`, `install` and `uninstall`), at an effective price near
0.1 gwei a gas (p34-16b, "What it cost").

### 3.4 The network and the token

Ethereum Sepolia only, and Circle's test USDC only, at
`0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`
(`app/src/wallet/tokens.ts` line 303). These are the only network and
token on which the contracts were read, matched to source and run
(section 2). Another network or token is a later decision with its own
reading.

## 4. Where the signed delegation is kept

### 4.1 What has to be kept, and why

The ending needs nothing kept: the uninstall names only the account and
the module (`mandate-lib.mjs` lines 288 to 291), and a restored wallet
ended a mandate that way (p34-7a, `end-uninstall` from the fresh
folder). What a kept copy is needed for:

- **Showing a mandate.** The amount spent is stored by the enforcers
  under the delegation's hash (`mandate-lib.mjs` lines 564 to 572), and
  the hash is computed from the delegation's terms (delegate,
  delegator, authority, conditions, salt), not from its signature
  (`mandate-lib.mjs` lines 365 to 400). So the wallet needs the
  **terms** back to show a mandate and to disable it by hash.
- **Giving the agent its copy again.** Only this needs the signature.
- **Knowing that an unused mandate exists at all.** Nothing on the chain
  records it (p34-7a).

### 4.2 The options

| Where | After a restore from the recovery phrase | Requirement 1 (the user's keys never leave the phone) | What can leak or be lost |
|---|---|---|---|
| **Only on the phone** (an AsyncStorage record, like the session list, `app/src/wallet/store-keys.ts` line 134) | Lost. The wallet must fall back on the network's logs, which find only a used mandate and only within the endpoints' history, or end every mandate account it cannot account for | Not concerned: a delegation is a signed message, not a key; nothing of a key is in it | Lost with the phone, a wipe or a restore. On the phone, anyone who can read the app's ordinary storage reads the terms, the agent and the payee; they cannot use the delegation, because only the named agent can redeem it (p34-16b, `refuse-other-redeemer`) |
| **In the records backup** (the existing encrypted file, `app/src/wallet/records-backup.ts` lines 1 to 30) | Comes back when the user restores the file, which the recovery phrase alone opens (`records-backup.ts` lines 41 to 51), provided the file was made after the mandate was granted | Not concerned. The file holds no key by construction: the module refuses at load time any record kind stored under a secret key (`records-backup.ts` lines 15 to 17) | Nothing without the recovery phrase: the file is AES-256-GCM encrypted under a key derived from the seed (`records-backup.ts` lines 41 to 51). A backup made before the grant does not hold the mandate. The user must make the file and keep it somewhere |
| **With the agent** | The agent always holds a copy, because it needs one to pay. A restored wallet can ask for it; whatever the agent hands back can be checked, because the wallet recomputes the hash and the account and asks the account whether the signature is its own (`isValidSignature`, as the prototype did before recording a mandate, p34-16a, "What the CTO changed", item 2) | Not concerned | Nothing new leaks: the agent already has it. Depends on the agent's cooperation; a hostile or vanished agent gives nothing back |
| **On the chain** | The DelegationManager publishes the whole delegation in its logs at every redemption, disable and enable (`scripts/prototypes/agent-mandate/README.md` lines 503 to 514). The wallet could publish an unused one by a disable followed by an enable (two transactions, 187,736 and 117,656 gas, p34-16b table) | Not concerned | The terms, the agent and the payee become public at once (they become public anyway at the first payment). Reading them back needs log history, which the public endpoints keep for about a day and a half (p34-7a). The enable call is the one that rule 6 keeps away from dApps. A contract of this project's own that stored it is ruled out: the plan writes no contract (`docs/phases/phase-34.md`, "What the plan does not do") |
| **A hosted store** | Would come back from the service | Not concerned in itself, but a service would see every mandate's terms | Forbidden by the limits of phase 31, which still hold: no hosted component (`AGENTS.md`, "Holds that constrain action") |
| **Rebuilt from the phrase** | Not possible: the terms are the user's choices, and the exact start and end times are set to the second at signing | — | — |

### 4.3 Recommendation

1. **The record on the phone** is the working copy (section 12).
2. **The records backup** is the restore path. The mandate record
   becomes the backup's tenth record kind. Right after a grant, the
   hand-over screen says that existing backups do not hold this mandate
   and offers "Export records backup" (section 5.4).
3. **The agent's copy** is a checked fallback: a restored wallet can
   import a delegation the agent hands back, and keeps it only if the
   recomputed address, owner and hash match a mandate account of this
   phrase and the account accepts the signature.
4. **The network's logs** are a read-only fallback for a used mandate,
   with the incompleteness said on screen.
5. **The floor, whatever else is lost:** a restored wallet that finds a
   mandate account with the executor installed and no verified record
   treats it as a mandate that may be live, says so, and offers to end
   it (section 8).

### 4.4 What a restored wallet can and cannot do under this recommendation

It **can**, from the recovery phrase alone: find every mandate account
(section 8); read whether its executor is installed, its owner and its
balance; end it by uninstall (shown for real from a wallet that held only
the owner's key and the account index, p34-7a, `end-uninstall`, block
12419078); and move what is left back (p34-7a, `withdraw` from the fresh
folder, block 12419081).

With the records backup restored, or the agent's copy imported, it can
also show the mandate in full, read what was spent, and disable it by its
hash.

It **cannot**, without the backup or the agent's copy: show the terms of
a mandate; tell an unused mandate from no mandate (p34-7a); or show the
history of payments older than the endpoints keep (about a day and a
half on the app's default Ethereum Sepolia endpoints, p34-7a). It
therefore never says "no mandate" about a mandate account whose executor
is installed.

## 5. Granting a mandate

Where it sits: a new section in Settings, below "Session keys"
(`app/src/screens/SettingsScreen.tsx` lines 2690 to 2706 show that
section's form), opening a new screen. (*Note added on 2026-12-29:* the
file and lines cited are those of the screen as it was when this was
written. Since phase 36 Settings is an index of sub-screens, and the
"Session keys" section, `app/src/screens/settings/SessionKeysSection.tsx`,
is drawn on Settings → Smart account,
`app/src/screens/settings/SettingsSmartAccountScreen.tsx`; the new
section goes below it there.) The user-facing name ("Budgets for
an agent" is used below) is the reviewing team's to choose; the
feature's internal name stays "mandate". "Spending limits" is already
the name of an app-enforced feature (`app/src/i18n/en.ts` line 967) and
must not be reused.

The order of the steps: **create the mandate account, install the
executor, sign the mandate, move the money, hand the mandate to the
agent.** The money moves last but one, so that a user who stops part way
has nothing at risk; the agent receives the mandate only after
everything else is done.

Before the form opens, the readiness gate and the network check run
(section 11). If either refuses, the screen shows the gate card with the
row's reason and nothing else.

### 5.1 The form

| Field | What the user gives | Checked against | When the check cannot be made |
|---|---|---|---|
| Agent's address | Pasted, typed or scanned; the agent gives it | A valid address (`validateRecipient`, `send.ts` line 243); not the zero address; not the DelegationManager's "any delegate" value (`mandate-lib.mjs` line 101); not any address of this wallet: the first 50 phrase accounts' regular addresses and smart accounts, imported keys, multi-signature accounts (`ownWalletAddresses`, `app/src/wallet/risk.ts` line 550, extended), every session key address in the session list, and every mandate account (section 9, rule 4) | The form says "This wallet could not check that the address is not one of its own" and does not continue |
| Shop (payee) | Pasted, typed, scanned or chosen from contacts | A valid address; not the agent's address without a warning ("The agent would be paying itself"); not a mandate account; not the token contract | As above |
| Amount per period | A number of USDC | Above zero; at most the total; six decimals at most | — |
| Period | Presets (one hour, one day, one week) | Fixed list | — |
| Total | A number of USDC | Above zero; at least the amount per period | — |
| End | Presets (one day, one week, thirty days) or a date | Later than now plus ten minutes; at most thirty days ahead (the precedent is the thirty-day limit on a dApp's session grant, `docs/ARCHITECTURE.md`, note under D6; the number is a judgement) | — |

The agent's address is never generated by the wallet: the form has no
"make a key" button, and the module has no function that makes one
(section 9, rule 4).

### 5.2 The review

Each line, what it is read from, and what the wallet does when that
source cannot be read. "Constant" means a fixed sentence or value of the
app. Every sentence goes through the string table, in English and
Spanish (`app/src/i18n/en.ts`, `es.ts`).

| # | The line as the user sees it (English draft) | Read from | If it cannot be read |
|---|---|---|---|
| 1 | "Give an agent a budget?" | Constant | — |
| 2 | "Network: Ethereum Sepolia (a test network; this budget is in test USDC)" | The active network profile's label (`app/src/config/evm-chain.ts`) | The gate (section 11) has already refused |
| 3 | "Paid from a new account of yours, made only for this budget: 0x… It is separate from your main account and will hold 8 USDC and nothing else." | Computed: `predictKernelAddress(owner, MANDATE_SALT_BASE + m)`; m is the first index whose account has no code (section 8) | "The wallet could not check which budget accounts already exist." No approve button: guessing m could reuse an account |
| 4 | "Owner: Account 1 (0x…), your regular account. It signs every step and pays their network fees." | The active account (WalletContext) | — |
| 5 | "Agent: 0x… This address was given to you by the agent. The wallet cannot check who made its key; it checked that the key is not one of this wallet's." | The form (user input) and the check of 5.1 | — |
| 6 | "Agent's address: an ordinary address" or "Agent's address: a contract" | `eth_getCode` of the agent's address | "Not read." The review continues: the kind of address does not change the limits |
| 7 | "Pays only: 0x… (contact name, if any)" followed by the risk card the wallet shows for any recipient | The form; `app/src/wallet/risk.ts` (`tokenTransferTarget`, line 461) and contacts | The risk card's existing "could not check" line |
| 8 | "Token: USDC (test), contract 0x1c7D…7238" | Constant (`tokens.ts` line 303) and the token's `decimals()` | "Not read." No approve button: amounts would be wrong if decimals differed |
| 9 | "At most 5 USDC in each period of 1 day. A period's amount can be spent all at once." | The form | — |
| 10 | "At most 8 USDC in all." | The form | — |
| 11 | "Periods are counted from the moment you sign. Ends on 2027-01-02 at 17:00 (UTC 16:00), when the agent can no longer pay." | The form; the exact start is the latest block's time read when signing, and the screen after signing shows the final times (the precedent is the recurring payment's "The schedule starts when you tap…", `en.ts` line 3521) | — |
| 12 | "The agent pays its own network fees. It cannot touch this account's ETH or any other token." | Constant (p34-16b rows `refuse-value` and `refuse-eth`; `docs/AGENT_MANDATE.md`, section 3) | — |
| 13 | "Four steps, each confirmed by you: create the budget account (fee about F1), let it accept the budget (fee shown before that step), sign the budget (no fee), move 8 USDC into it (fee shown before that step)." | F1 from `prepareEvmSend` for the deploy call | "Fee not known." No approve button |
| 14 | "Your regular account holds X ETH for fees; the four steps need about Y." | Balance read; Y from the figures of p34-16b scaled by the quoted fee (an estimate, said as such) | "Not read." No approve button |
| 15 | "8 USDC will come from: Account 1 (holds Z USDC) / Account 1's smart account (holds Z USDC)" | Token balance reads; the user chooses | "Not read" for that source; it cannot be chosen |
| 16 | Heading "What this budget does not limit" and the lines of section 5.3 | Constant | — |
| 17 | "Test networks only. The contracts that check this budget have no audit of the deployed version." | The readiness row's reason (section 11) | — |
| 18 | Button "Start" | — | Disabled whenever a line above says it is disabled |

### 5.3 What the grant does not limit, as the user reads it

The recorded decision is that the wallet says on screen what a grant does
not limit (`AGENTS.md`, "Requirement 1 and session keys"). The lines,
drafted from `docs/AGENT_MANDATE.md` section 5:

1. **"Whether the shop delivers.** The network checks where the money
   goes, not what was bought."
2. **"How fast the budget is used.** The agent can spend a whole period's
   amount in one payment, at the very start of every period, without
   asking you. A shop that misleads the agent can be paid up to the
   limits, sooner and more often than you meant."
3. **"Who acts for the agent.** The agent can pass this budget on to
   someone else. The same limits apply to everything paid through it."
   (observed in simulation only, `docs/AGENT_MANDATE.md`, section 5)
4. **"The time an ending takes.** When you end the budget, the agent can
   still pay until your ending is included in a block: up to what is left
   of the current period, and a whole period more if a new period begins
   first."
5. **"One outside key can pause it.** The owner of the contract that
   checks every budget (MetaMask's DelegationManager) can stop all
   payments with one key. That key cannot move your money, and you can
   still end the budget while payments are paused." (`docs/AGENT_MANDATE.md`,
   section 5; threat-model row F-119)
6. **"USDC's issuer.** Circle can pause USDC, block addresses and change
   the token, for this budget as for every USDC payment you make."
7. **"This app's spending limits.** The agent's payments are not counted
   by the spending limits you set in this app, which apply only to what
   this phone signs." (`en.ts` line 967 states that those limits are
   "Enforced by this app only")

Line 4 is the race of section 7; line 7 is new to this design.

### 5.4 The four steps and the hand-over

Each step has its own confirm, with its fee quoted at that moment, and
its own device prompt (the approval gate, `docs/AUDIT_SCOPE.md` section
3.2, "Signing and the approval gate"). The record (section 12) is written
before the first step and updated after each one, so that a stopped
setup can be resumed or abandoned.

| Step | Transaction | Checked before it is offered | Checked after |
|---|---|---|---|
| 1. Create | `KernelFactory.createAccount(initData(owner), index)` from the owner (`mandate-lib.mjs` lines 263 to 271) | The account has no code; the predicted address equals the record's | Receipt status 1; the account has code; its owner, read from the ECDSA validator, is the owner (`ecdsaValidatorStorage`, `mandate-lib.mjs` line 576) |
| 2. Accept | `installModule(2, DelegationManager, …)` on the mandate account, from the owner (`mandate-lib.mjs` lines 273 to 286) | Rule 1 and the never-again rule (section 9) | Receipt status 1; `isModuleInstalled(2, DelegationManager, "")` is true (`mandate-lib.mjs` lines 293 to 296) |
| 3. Sign | No transaction. The owner key signs Kernel's ERC-1271 wrapper of the delegation's EIP-712 digest (`mandate-lib.mjs` lines 407 to 425) | Rule 2: the delegation is built from the template only | The account's own `isValidSignature` accepts the signature; the DelegationManager's `getDelegationHash` equals the wallet's hash; the delegation decodes and encodes back to the same bytes |
| 4. Fund | A transfer of exactly the total to the mandate account, from the source the user chose | Rule 3 | Receipt status 1; the mandate account's balance equals the total |
| Hand-over | Nothing sent | — | — |

The hand-over screen:

| Line | Read from | If it cannot be read |
|---|---|---|
| "The budget is ready. Give this to the agent; with it, only the agent's address can pay, within the limits." | Constant | — |
| The signed delegation, as text to copy, a file to share and a QR code; its hash, shortened | The record | The record is unreadable: "The budget's record could not be read on this phone. End the budget." with the End button |
| "Your records backups made before now do not include this budget. Without a new one, a wallet restored from your recovery phrase can still end this budget but cannot show it." Button "Export records backup" | Constant; the existing export (the string table's entry `recordsBackup.export`, app/src/i18n/en.ts) | — |

If the user stops after step 2 or 3, the screen offers "Abandon": the
uninstall of section 7 if the executor was installed, then nothing else;
the account is never used again. If the user stops after step 1, the
account is left with no executor and no money; it is marked used.

## 6. Showing a mandate

### 6.1 The list

One card per mandate of the active account, on Ethereum Sepolia only,
with its status line (line 1 below), the shop, "Paid S of T USDC" and the
end date. Mandate accounts found after a restore with no record are
listed separately (section 8).

### 6.2 The mandate's screen

All network reads are made at one block (the latest when the screen
opens, then on refresh), so the lines agree with each other.

| # | Line (English draft) | Read from | If it cannot be read |
|---|---|---|---|
| 1 | Status: "Live", "Live, payments paused by the contract's owner", "Spent in full", "Ended by its end date", "Ending sent, not in effect yet", "Ended on …", or "Status unknown: <reason>" | `isModuleInstalled` on the mandate account; `paused()` on the DelegationManager; `disabledDelegations(hash)` (`mandate-lib.mjs` line 573); the block's time against the record's end; line 4 against the total; the record's state | "Status unknown: the network endpoint did not answer." The End button stays available |
| 2 | "Agent: 0x…" | The record's delegation; the record is accepted only if its recomputed hash and address match (section 12) | The record is refused; the card of section 8 for an unknown mandate account is shown instead |
| 3 | "Pays only: 0x… (contact name)" | The record's terms | As line 2 |
| 4 | "Paid so far: 3.20 of 8 USDC" | `spentMap(DelegationManager, hash)` on the total enforcer (`mandate-lib.mjs` line 564) | "Paid so far: not read" |
| 5 | "This period: 1.20 of 5 USDC paid. The next period begins at …" | `periodicAllowances(DelegationManager, hash)` on the period enforcer (`mandate-lib.mjs` lines 567 and 590 to 594) and the record's start and period | "This period: not read." Before the first payment the struct is expected to be zero and the line is computed from the terms (**NOT VERIFIED**, section 15, item 7) |
| 6 | "The agent can pay now: up to X USDC" | Computed: the least of line 7, the total less line 4, and the period's amount less what line 5 shows paid; zero once ended, paused or past the end. The enforcer's own `getAvailableAmount` is not used for this line, because it does not know the end time (p34-7a, "A finding for the design") | "Up to Y USDC, everything left in the budget account" when only line 7 was read; "up to T USDC, the whole budget" when nothing was read (the total is always an upper bound, because the total enforcer holds it) |
| 7 | "In the budget account: 4.80 USDC" | The token's `balanceOf(mandate account)` | "Not read" |
| 8 | "Ends on …" | The record's end | — |
| 9 | "Payments" list: date, amount, shop | The DelegationManager's `RedeemedDelegation` logs with this account as root delegator, and the token's transfer in the same transaction, from the record's deploy block | When the endpoint refuses old blocks: "This list may be incomplete: this network endpoint keeps only recent history. The totals above come from the contracts and are complete." |
| 10 | "Redeemed by another address" on a payment | The log's redeemer differs from the agent (the agent passed the budget on) | — |
| 11 | "Budget account: 0x…" | The record, recomputed from the owner and m | — |
| 12 | Collapsed "What this budget does not limit" | Constant (section 5.3) | — |
| 13 | Buttons: "End this budget", "Show the agent's copy again", and when ended "Move the rest back" | The record's state and line 1 | "End this budget" is always shown while the executor may be installed |

## 7. Ending a mandate, and the race

### 7.1 The ending

The ending is always the uninstall of the executor from the mandate
account, by an ordinary transaction from the owner
(`uninstallModule(2, DelegationManager, "")`, `mandate-lib.mjs` lines 288
to 291). It is not a disable, because:

- it needs no copy of the delegation, so a restored wallet can always do
  it (p34-7a);
- it ends every delegation of the account, including one the wallet does
  not know about (p34-7a, `refuse-second`);
- the enable call that undoes a disable has no effect without the
  executor (section 3.1), and the wallet never installs it again.

The ending is offered in every state in which the executor may be
installed, including "Status unknown", and it is never gated by the
readiness row (section 11).

### 7.2 The confirm

| Line (English draft) | Read from | If it cannot be read |
|---|---|---|
| "End this budget?" | Constant | — |
| "Ending removes the budget account's permission for the contract that pays the agent. It cannot be undone; this budget account will not be used again." | Constant | — |
| "Until your ending is included in a block, the agent can still pay: up to X now, up to Y if the ending is still waiting at <next period start>, and never more than Z." | X as line 6 of section 6.2; Y = X plus one period's amount, capped by Z; Z = the least of the account's balance and the total less what was spent | As line 6: the bound falls back to the balance, then to the total |
| "Network fee: about F ETH, paid by Account 1." | `prepareEvmSend` quote | No "End now" button, and "The fee could not be estimated; try again" |
| "Your regular account has an earlier transaction waiting (0x…). Your ending will be included only after it." with "Speed it up" | The phone's pending records and the node's pending nonce (`app/src/wallet/pending-transactions.ts`; `prepareEvmReplacement`, `send.ts` line 2239) | — |
| Button "End now" | — | — |

When "End now" is pressed, before signing, the wallet stores in the
record the amount spent and the balance as read at that moment
(`spentAtPress`, `balanceAtPress`).

The ending's gas limit is tested by simulating the transaction with
exactly that limit before it is signed, and raised until the simulation
succeeds, as the prototype does since its first live run
(`docs/phases/phase-34.md`, entry p34-16c; the reason is threat-model row
F-121). An ending that runs out of gas would leave the mandate live.

The ending is sent with a priority fee above the network's suggestion.
**NOT VERIFIED:** whether a higher priority fee helps on Ethereum
Sepolia; in the prototype's second race the payment carried ten times
the ending's priority fee and still stood second (p34-7a, "Race 2"), and
why was not examined.

### 7.3 While the ending is pending

The design assumes that a payment can be included before the ending,
whatever the fees (C-60).

| Line | Read from | If it cannot be read |
|---|---|---|
| "Ending sent (0x…). Not in effect yet." | The record | — |
| "Until it is included, the agent can still pay up to X; up to Y if it is still waiting at <time>; never more than Z." | As in 7.2, read again on every refresh | As in 7.2 |
| "Paid since you pressed End: P USDC" | `spentMap` now, less `spentAtPress` | "Not read" |
| Button "Speed up" | The app's replacement path | — |

### 7.4 How the wallet knows the ending took effect

1. The ending's receipt has status 1.
2. At the receipt's block, `isModuleInstalled(2, DelegationManager, "")`
   on the mandate account is false. The read is made at that block, as
   the session code reads a state at an operation's inclusion block
   (`app/src/wallet/recovery.ts` line 1502, `readAtInclusionBlock`; it takes
   the block from the receipt's `blockNumber`, lines 1466 to 1474, so a
   transaction's receipt serves as well as an operation's).
3. The amount spent is read at the same block.

Only then does the screen say:

| Line | Read from |
|---|---|
| "Ended in block B, at <time>. The agent can no longer pay." | Steps 1 and 2 |
| "Paid in all: S USDC, of which P after you pressed End." | Step 3 and `spentAtPress` |
| "Left in the budget account: L USDC." with "Move L USDC back to Account 1" | `balanceOf`, read just before the button is offered |

If the receipt has status 0, or the read in step 2 shows the executor
still installed, the screen says "The ending did not take effect. The
budget is still live." and offers "End now" again. If the ending's
transaction is no longer known to the node and was not included, the
record keeps the state "ending" and offers "End now" again, as the direct
revocation of a session may be sent again when the node no longer knows
the earlier one (`sessions.ts` lines 2326 to 2343). While the node still
lists the earlier ending as waiting, a second one is not offered; "Speed
up" is.

### 7.5 Moving the rest back

Only after the ending took effect. The amount is the balance read at
that moment, never the amount shown earlier: a payment that came before
the ending would otherwise make a withdrawal of the earlier amount fail
and leave money in the account. The transaction is the account's
`execute` with one token transfer to the owner, from the owner
(`mandate-lib.mjs` lines 298 to 301; p34-16b row `withdraw`).

## 8. After a restore

On opening the mandates screen in a restored wallet, for each phrase
account in the list and on Ethereum Sepolia only, the wallet computes the
mandate accounts for m = 0, 1, 2, … and asks `eth_getCode` for each,
stopping after three addresses in a row without code (a gap rule; three
is a judgement: a mandate account is taken only by a deploy the wallet
saw included, so gaps should not occur). For each account found it reads
the owner, `isModuleInstalled` and the balance, and matches it against
the records restored from a records backup.

| Case | What the screen says | Offers |
|---|---|---|
| A verified record (from the backup or an import) | The mandate's screen of section 6.2 | As there |
| Executor installed, no record | "A budget account of yours that can still pay out. This wallet no longer holds the budget's terms, so it cannot show what the agent may pay. It may hold a budget that was never used, which cannot be found on the network. Up to L USDC (everything in the account) can still be paid out." | "End it" (uninstall); "Import the budget from the agent"; "Look in the network's history" |
| Executor not installed, money left | "A budget account of yours that can no longer pay out. It holds L USDC." | "Move it back" |
| Executor not installed, nothing left | Listed as used, collapsed | — |
| Owner read differs from the phrase account | "This account's owner is not your account. Nothing is offered." | — |
| A read failed | "Could not be read: <reason>" | "Try again"; "End it" is still offered if the account has code |

"Look in the network's history" runs the log recovery the prototype
built (`scripts/prototypes/agent-mandate/recover-mandate.mjs`; README
lines 493 to 600), and always shows its sentence that "nothing found"
does not mean "no budget exists". It can find a used mandate only while
the endpoint still serves its logs.

## 9. The six rules of the design document, in code

Module and function names are **proposals**; nothing of them exists yet.
Proposed new files: `packages/chains-evm/src/delegation-manager.ts` in
the engine (the encodings, the pinned addresses, the readers, ported from
`mandate-lib.mjs`), `app/src/wallet/mandates.ts` (records, flows,
guards), `app/src/screens/MandatesScreen.tsx`, and the check suite
`app/scripts/check-mandates.mjs`. The checks follow the form of the
existing suites (`app/scripts/harness.mjs`, `source-query.mjs`; the
nearest model is `app/scripts/check-direct-revoke.mjs`): a behaviour
check with fake transports, and for every guard a planted mutation that
removes it and must make the suite fail.

### Rule 1. The executor is never installed on the main account

**Where.** `prepareMandateInstall(record, checks)` in `mandates.ts` is the
only caller of the engine's `installExecutorCalldata`. It refuses unless
the target account equals `predictKernelAddress(owner, MANDATE_SALT_BASE + m)`
recomputed from the record; the index is at or above `MANDATE_SALT_BASE`;
the target is none of the wallet's own addresses (the main accounts at
salt N, the regular accounts, which become smart accounts with EIP-7702);
the target's code is not an EIP-7702 designator; the record's state is
"created" (section 12), set only by a deploy this wallet saw included,
from an account that had no code before; and the chain shows the
executor not installed. The last two make the **never-again rule**:
after an uninstall, or after a restore (where no record is in the
"created" state), no install is ever offered on that account.

In addition, the smart-account send path refuses any call to an account's
own `installModule` that names the DelegationManager, whoever builds it
(a guard in `prepareAaCalls`, `app/src/wallet/aa.ts`), and the dApp
guards of rule 6 refuse it from a dApp.

**Check.** The install offered for a mandate account; refused, with its
sentence and before any request, for the main account, for the regular
account, for an index below the base, for a record in any state but
"created", for an account that the chain shows already has the executor,
and after a restore. The planted mutations: remove the address
comparison; remove the state check; remove the `aa.ts` guard. Each must
fail the suite.

**If bypassed.** Every delegation the owner ever signed for that account
becomes a power over it. In simulation a delegation without conditions
moved 90 of 100 test USDC from an account once the executor was installed
(`docs/AGENT_MANDATE.md`, section 7, rule 1); on the main account that
could be everything it holds.

### Rule 2. A delegation is signed only from the wallet's own template, never for a dApp

**Where.** Two places.

- For dApps, it is built: `parseWcRequest` refuses typed data containing
  the `Delegation` type hash on every connection, WalletConnect and the
  in-app browser (`app/src/wallet/walletconnect.ts` lines 1490 to 1545;
  checks in `check-wc.mjs` and `check-browser.mjs`, `docs/phases/phase-34.md`
  entry p34-14).
- For the feature: `signMandate(terms, signer)` in `mandates.ts` is the
  only function that signs for the DelegationManager's domain. It takes
  the form's validated terms, never a delegation, and builds the
  delegation with the engine's template (the prototype's `buildMandate`,
  `mandate-lib.mjs` lines 348 to 363: exactly four conditions at the
  pinned enforcers, the root authority, the delegate named and never the
  "any delegate" value, the mandate account as delegator). Before the
  signature is stored, the delegation is decoded back and compared with
  the template, the account's `isValidSignature` accepts it, and the
  DelegationManager's `getDelegationHash` equals the wallet's hash.

**Check.** Behaviour: the signed delegation has the four conditions, in
order, with the form's values, and nothing else; a stored delegation that
differs from the template in any field is refused on load. Source: with
`source-query.mjs`, no module but `mandates.ts` reaches the digest
function, and `mandates.ts`'s signing function takes no delegation
argument. The planted mutations: allow the "any delegate" value; drop the
end-time condition; let a fifth condition through; let a second module
reach the digest function. Each must fail the suite.

**If bypassed.** A delegation with weaker or no conditions; on a mandate
account the loss is bounded by what the account holds (rule 3). Through a
dApp, a signature that becomes a power on the day the executor is
installed (`docs/AGENT_MANDATE.md`, section 8).

### Rule 3. The mandate account holds the total and no more

**Where.** `prepareMandateFunding(record)` in `mandates.ts` sends exactly
the total, once, in the record state "signed", and refuses in any other
state. Every send path of the wallet (the Send screen through
`validateRecipient` or its callers, the token send, the smart-account
send, and the WalletConnect and in-app browser parsers for a transfer or
an approval) refuses a recipient or spender that is one of the wallet's
mandate accounts, with a sentence that points to the mandate's screen.
The wallet never builds an allowance from another account to a mandate
account.

**Check.** The funding amount equals the total; a second funding is
refused; a send, a token transfer, an approval and a dApp request naming
a mandate account are refused; an ordinary recipient is not. The planted
mutations: fund twice; remove the recipient guard from one path at a
time. Each must fail the suite.

**If bypassed.** More money in the mandate account than its total. The
total enforcer still caps what the agent can pay at the total; this rule
is the second line of defence if a contract misbehaves
(`docs/AGENT_MANDATE.md`, section 7, rule 3). Money that others send to
the account is outside the wallet's control; the screen shows it in the
balance.

### Rule 4. The agent makes its own key

**Where.** `validateMandateAgent(address, ownAddresses)` in `mandates.ts`,
called by the form and again before signing. It refuses an address of
this wallet (section 5.1). `mandates.ts` imports no key-making function
and no key vault: a source check asserts that it does not reach
`newSessionKey`, `generateSessionPrivateKey` or any `SessionKeyVault`
(`app/src/wallet/sessions.ts` lines 161 to 165 and 885).

**Check.** Refusals for each kind of own address; acceptance of a fresh
address; the source check above. The planted mutations: remove the
session-key addresses from the list; let `mandates.ts` import the
key-making function. Each must fail the suite.

**If bypassed.** A key the wallet made would act for the agent, against
the Chairperson's reading of requirement 1 (`AGENTS.md`, "Requirement 1
and session keys"). What the wallet cannot check is who made the agent's
key; the review says so (section 5.2, line 5). An address the user
derived from the same phrase in another wallet, beyond the first 50
accounts, is not recognised.

### Rule 5. An onward delegation to an x402 facilitator carries a limit of one use

**Where.** Nowhere in the wallet, and this is stated rather than
hidden. The onward delegation is made by the agent, not by the wallet,
and the wallet cannot see it before it is used. The first build does not
support x402's ERC-7710 method. Line 3 of section 5.3 says that the agent
can pass the budget on and that the same limits apply.

**Check.** That the review and the mandate's screen carry line 3 in both
languages (the string table); that a payment by another redeemer is
marked on the history (section 6.2, line 10).

**If bypassed.** In simulation a facilitator redeemed a "1 USDC" onward
delegation three times; the money still went only to the shop and only
within the mandate's total (`docs/AGENT_MANDATE.md`, section 7, rule 5).

### Rule 6. A mandate account is never connected to a dApp, and a dApp's call to the DelegationManager is refused

**Where.** A mandate account is not an account of the list (section
3.2), so no WalletConnect session or in-app browser connection can be
made with it. `touchesOwnAccount` (`walletconnect.ts` lines 1317 to 1327)
gains the DelegationManager's address in its list of refused targets
(`OWN_ACCOUNT_MODULES`), so `parseWcRequest` and `parseSendCalls` refuse
any dApp call to it from any account, and a call whose target is a
mandate account.

**Check.** In `check-wc.mjs`, `check-wc-5792.mjs` and `check-browser.mjs`:
`eth_sendTransaction` and `wallet_sendCalls` naming the DelegationManager,
with `enableDelegation`, `disableDelegation`, `redeemDelegations` or any
other data, are refused; a call to a mandate account is refused. The
planted mutation: remove the DelegationManager from the list. It must
fail the suite.

**If bypassed.** A call from an account to `enableDelegation` undoes a
disable (p34-16b, step `enable`). Under this design the ending is an
uninstall, which the enable call cannot undo while the executor stays
uninstalled (section 3.1).

## 10. Further guards this design adds

- **The ending's gas limit** is tested by simulation at the exact limit
  (section 7.2).
- **The deployed code is checked before every grant**: the code hashes of
  the DelegationManager, the four enforcers, the Kernel factory, the
  implementation and the ECDSA validator are compared with pinned values
  (section 11).
- **The owner on chain** is read before every owner transaction and must
  be the record's owner, as the direct revocation of a session does
  (`sessions.ts` lines 2299 to 2309).
- **A paused DelegationManager** does not block the ending (simulated,
  `docs/AGENT_MANDATE.md`, section 5) and is shown (section 6.2, line 1).
- **The duress wallet** sees only its own mandate records, because the
  record is stored under a key of scope "wallet" through the storage seam
  (`store-keys.ts` lines 10 to 16).

## 11. The readiness row and "test networks only"

### 11.1 The row

A new row in `FEATURE_READINESS` (`app/src/config/readiness.ts` line 194),
appended at the end like the rows since phase 18:

```ts
{
  id: 'agent-mandate',
  title: 'Budgets for an agent (mandates)',
  status: 'testnet-only',
  reason:
    'A budget lets a key that an agent made pay from a separate smart account of yours, within limits that ' +
    'MetaMask’s delegation contracts check on the network. The published audits of those contracts name ' +
    'earlier versions, not the one deployed, one key held by their owner can pause every payment, and ' +
    'budgets have run only on Ethereum Sepolia. This wallet offers budgets only on Ethereum Sepolia.',
  evidence: ['C1', 'W9', 'F-119', 'F-121'],
  enforced: true,
},
```

The wording is a draft for the string table (`app/src/i18n/readiness-text.ts`,
with English and Spanish entries). `scripts/check-readiness.mjs` requires
every evidence id to exist in `docs/THREAT_MODEL.md` (`readiness.ts` lines
67 and 68); F-119 and F-121 exist today. The CTO would add a threat row
for the feature, and amend C1, whose list of modules the wallet installs
does not name the DelegationManager (`docs/THREAT_MODEL.md` line 514).

### 11.2 How it is enforced

1. **The row.** `assertFeatureAllowed('agent-mandate', chain)`
   (`readiness.ts` lines 738 to 741) is called at the start of every
   function that starts or configures a mandate: opening the form,
   preparing each of the four steps, and importing a delegation. It
   throws before any network request. The screen uses `readinessGate`
   (lines 747 to 753) to show the card.
2. **The network.** `isTestNetwork` counts every built-in test profile and
   a test network the user added (lines 679 to 681), but the contracts
   were read on Ethereum Sepolia only. A second gate,
   `MANDATE_VERIFIED_NETWORKS` in `app/src/config/evm-chain.ts`, modelled
   on `MULTISIG_VERIFIED_NETWORKS` (lines 1211 to 1275), holds for
   `eip155:11155111` only the code hashes of the five contracts and of
   the Kernel factory, implementation and ECDSA validator. Before a
   grant, the wallet reads each code and compares its keccak-256; any
   difference, or a network not in the table, refuses the grant. The
   values must be read again at build time from the evidence of the
   phase 34 reading (`.local/p34/p34-4/`, outside the repository) and
   from the chain (**NOT VERIFIED** here: this document does not hold
   them).
3. **What is not gated.** The ending, the withdrawal, the reads and the
   search after a restore, on any network, as for every undo path of the
   wallet ("Undo paths … are deliberately NOT gated, so anything set up
   earlier can always be taken down", `readiness.ts` lines 52 to 56).

**Check.** In `check-readiness.mjs` and `check-mandates.mjs`: every entry
point throws `FeatureNotAllowedError` on Ethereum mainnet, on Base
Sepolia and on a test network the user added, before any request (a
transport that fails the check if called); the ending does not throw on
any of them. The planted mutations: remove the gate from one entry
point at a time; add a second network to the table without its hashes.
Each must fail the suite.

## 12. The record

Stored as one list under a new storage-seam key, for example
`shiba-wallet.mandates.v1` of scope "wallet" (declared in
`app/src/wallet/store-keys.ts` beside the session list, line 134). It
holds no key: the owner's key stays in the vault, and the agent's key is
never on the phone.

| Field | Content |
|---|---|
| `version` | 1 |
| `chain` | `eip155:11155111` |
| `ownerIndex`, `owner` | The phrase account N and its address |
| `index` | m, and the account's CREATE2 index `MANDATE_SALT_BASE + m` |
| `account` | The mandate account's address |
| `terms` | Agent, payee, token, amount per period, period in seconds, start, total, end |
| `delegation` | The signed delegation as encoded for the DelegationManager (`mandate-lib.mjs` lines 441 to 450), present from step 3 |
| `hash` | The delegation's hash |
| `state` | `created`, `accepted`, `signed`, `funded` (live), `ending`, `ended`, `withdrawn`, `abandoned` |
| `txs` | The hashes of the deploy, install, funding, ending and withdrawal |
| `spentAtPress`, `balanceAtPress` | Read when "End now" was pressed |
| `endedBlock`, `spentAtEnd` | Read when the ending took effect |
| `createdAt` | The time the form was confirmed |

**The strict reader**, used on load and on import from a backup or from
the agent: the account must equal the address recomputed from the owner
and the index; the hash must equal the hash recomputed from the terms;
the delegation's fields must equal the template built from the terms; an
unknown state or version refuses the record. A record restored from a
backup never brings back the "created" state as such, so it never allows
an install (rule 1).

**In the records backup** it is the tenth record kind, restored through
the backup's merge rule (a record already on the phone is never
overwritten, `records-backup.ts` lines 61 to 70). The backup's sentences
change: the string table's entry `recordsBackup.what` names budgets for
an agent, and `recordsBackup.notIncluded` is unchanged except that it no
longer applies to them. `check-records-backup.mjs` pins these
sentences and would be extended.

## 13. What it adds to the audit scope

Written in the form of `docs/AUDIT_SCOPE.md`, for the CTO to merge;
that file is not edited here.

**To section 3.1 (engine packages).** `packages/chains-evm/src/delegation-manager.ts`:
the delegation's encoding and EIP-712 hashing, the four conditions'
terms, Kernel's ERC-1271 wrapper for the owner's signature, the
redemption, install, uninstall and withdrawal calls, the readers of the
enforcers' storage and of the DelegationManager's logs, and the pinned
addresses and code hashes.

**To section 3.2 (the app).**

- **Agent mandates.** `app/src/wallet/mandates.ts` (`signMandate`, the
  only signer for the DelegationManager's domain; `prepareMandateInstall`,
  rule 1 and the never-again rule; `prepareMandateFunding`, rule 3;
  `validateMandateAgent`, rule 4; the ending and its confirmation at the
  inclusion block; the search for mandate accounts after a restore; the
  strict reader of the record) and `app/src/screens/MandatesScreen.tsx`
  where it decides the order of operations.
- **Changes to existing modules.** `walletconnect.ts`
  (`OWN_ACCOUNT_MODULES` gains the DelegationManager; mandate accounts as
  refused recipients), the send paths and `aa.ts` (the refusals of rules 1
  and 3), `records-backup.ts` (the tenth record kind), `store-keys.ts`
  (the new key), `readiness.ts` and `evm-chain.ts` (the row and
  `MANDATE_VERIFIED_NETWORKS`), `account-ids.ts` or a neighbour (the
  mandate salt range).
- **The question for the auditor.** Can any path install the
  DelegationManager on an account other than a fresh mandate account, or
  install it twice on one account; sign a delegation other than the
  template's; or make the wallet show a bound lower than the chain
  allows?

**To section 3.4 (check suites).** `check-mandates.mjs`, and the new cases
in `check-wc.mjs`, `check-wc-5792.mjs`, `check-browser.mjs`,
`check-readiness.mjs` and `check-records-backup.mjs`.

**To section 4.1 (third-party contracts), a new row.**

| Contract or system | Role in the wallet | Audit status as recorded |
|---|---|---|
| MetaMask's delegation framework, version string 1.3.0, built from commit `2125bb6`: the DelegationManager, ERC20PeriodTransferEnforcer, ERC20TransferAmountEnforcer, AllowedCalldataEnforcer and TimestampEnforcer | Agent mandates (Ethereum Sepolia only): the executor installed on a mandate account, and the four conditions of a mandate | Two Cyfrin reports, of March 2025 at `d522a38` and April 2025 at `cdd39c6`; the deployed source is byte-identical to neither (`docs/phases/phase-34.md`, entry p34-4, "Item 5"). The deployed bytecode was reproduced from the published source by the project's own compilation ("A build of our own of the five contracts", the same file). The owner key can pause every redemption (F-119) |

**To section 5, a new table "5.8 The delegation framework (agent
mandates), Ethereum Sepolia only".** The addresses are those of the
framework's deployment list as the prototype pins them
(`scripts/prototypes/agent-mandate/mandate-lib.mjs` lines 75 to 85):

| Contract | Address | Test networks | Mainnet | Source |
|---|---|---|---|---|
| DelegationManager | `0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3` | Ethereum Sepolia | Read once: same address, same code apart from its immutable values (p34-4, "Item 6") | the framework's `documents/Deployments.md` line 103 |
| ERC20PeriodTransferEnforcer | `0x474e3Ae7E169e940607cC624Da8A15Eb120139aB` | Ethereum Sepolia | Read once, byte-identical | the same list, line 114 |
| ERC20TransferAmountEnforcer | `0xf100b0819427117EcF76Ed94B358B1A5b5C6D2Fc` | Ethereum Sepolia | Read once, byte-identical | line 113 |
| AllowedCalldataEnforcer | `0xc2b0d624c1c4319760C96503BA27C347F3260f55` | Ethereum Sepolia | Read once, byte-identical | line 107 |
| TimestampEnforcer | `0x1046bb45C8d673d4ea75321280DB34899413c069` | Ethereum Sepolia | Read once, byte-identical | line 137 |

`scripts/audit/verify-pins.mjs` would collect the five from the engine's
new pinned table and compare their code hashes. As recorded, Sourcify
holds no match for the enforcers on Sepolia or mainnet, and exact matches
for the same creation code on other chains (`docs/AGENT_MANDATE.md`,
section 9, point 2; `docs/phases/phase-34.md`, entry p34-4, "Item 4");
the script would therefore report them as present and unverified unless
it also pins their code hashes, which this design proposes.

**To section 6 (known findings).** F-119 (the owner's single key can pause
every redemption) and F-121 (a refused redemption can need several times
the gas it uses) as residuals; the race of section 7 as a stated limit:
"an ending is not instant; the bound while it is pending is computed and
shown, and it is assumed that a payment can be included first"; and the
statement that the deployed version is not the audited one.

**To section 7 (questions).** "Do the four enforcers, as deployed, bound
the total, the amount per period, the payee and the end time for every
redemption shape the DelegationManager accepts, including a delegation
passed on by the delegate and several executions in one redemption?"

## 14. What it would cost

The hours are the author's **estimates**, not measurements; the project
records no measured builder hours to calibrate them against. Each slice
is verified as every slice is: the offline runner before and after,
mutations, a commit only after review (`docs/agent-rules/VERIFY_AND_COMMIT.md`).

| # | Slice | Estimate (hours) | Needs |
|---|---|---|---|
| 0 | The decisions of Part A, the ADR amendments, the threat-model row and C1's amendment (documents; the CTO) | 4 to 6 | The Chairperson's answer |
| 1 | Engine: `delegation-manager.ts`, ported from the prototype's library, with its pinned vectors as tests; the keyless check of the large CREATE2 index (section 3.2) and of `periodicAllowances` and `getAvailableAmount` on a fresh hash (section 15, item 7) | 12 to 16 | Read-only calls on Ethereum Sepolia |
| 2 | App: the record, the seam key, the strict reader, the records-backup kind, the readiness row and `MANDATE_VERIFIED_NETWORKS` with its hashes read again | 12 to 16 | Read-only calls |
| 3 | App: the guards of rules 1, 3 and 6 in the existing send, smart-account and dApp paths | 8 to 12 | — |
| 4 | App: the grant flow's logic (form checks, the four steps, the checks after each, abandon) | 16 to 24 | — |
| 5 | App: showing a mandate (the reads at one block, the bounds, the history and its incompleteness) | 10 to 14 | — |
| 6 | App: the ending, its confirmation at the inclusion block, the pending state, speed-up, the withdrawal | 12 to 16 | — |
| 7 | App: the search after a restore and the import of the agent's copy | 10 to 14 | — |
| 8 | Screens: the Settings entry, the form, review, steps, hand-over, list, mandate, ending and restore cards; Spanish strings; screen-reader labels | 20 to 28 | — |
| 9 | An agent stand-in outside the app (a script with its own throwaway key that redeems a mandate it is given), from the prototype | 6 to 8 | A throwaway key, test ETH |
| 10 | Emulator passes (below) | 12 to 16 | The development build, the throwaway wallet, test coins |
| 11 | Documents: the audit scope's additions (section 13), the feature table, the architecture | 4 to 6 | — |
| | **Total** | **126 to 176** | |

**What must be seen on the emulator**, all with the development build's
throwaway wallet (`docs/DEVICE_STATE.md`), never with the real wallet in
Expo Go, on which no module may be installed (H-12):

1. The gate card on a network other than Ethereum Sepolia.
2. The form's refusals (an own address as agent, a bad amount).
3. The review, every line, in English and Spanish, and with TalkBack.
4. The four steps, each with its confirm and device prompt; the
   hand-over; the reminder to export a records backup.
5. Payments by the agent stand-in appearing on the mandate's screen;
   a refused payment over the period's amount.
6. An ending while the stand-in tries to pay; the pending state; the
   confirmation; the withdrawal.
7. A wallet restored from the phrase: the search, the unknown-mandate
   card, the ending from it; then with the records backup restored, the
   full mandate screen.
8. A dApp's request to the DelegationManager refused, in the in-app
   browser (this would also see the refusal of typed data that has not
   been seen on a device, C-45).
9. A send to the mandate account refused.

**What needs a throwaway wallet:** every step from 4 on. The throwaway
regular account holds no test USDC today (`docs/DEVICE_STATE.md`); it
would need about 2 test USDC and 0.005 test ETH, and the agent stand-in
about 0.005 test ETH, from the project's test accounts under the
standing answer on small top-ups, and both sent back afterwards. Step 7
needs the throwaway wallet wiped and restored from its phrase, or a
second throwaway wallet; which of the two is allowed is a question for
the CTO (section 16).

## 15. Not established

Each item says how it would be verified, and whether a go has to close
it first.

| # | What | How to verify | Before the go? |
|---|---|---|---|
| 1 | An audit of the deployed contracts (`docs/AGENT_MANDATE.md`, section 9, point 1) | An engagement that covers the five contracts at `2125bb6` (`docs/OPEN_ITEMS.md`, Q-09) | No for test networks, under condition 2 of Part A; yes for any main network |
| 2 | The finding on third-party code kept in the project's private findings file (`docs/THREAT_MODEL.md`, row F-118) | The CTO's weighing | Yes (condition 1 of Part A) |
| 3 | That `createAccount` accepts an index at or above 2^255 and deploys to the predicted address (section 3.2) | A keyless `eth_call` on Ethereum Sepolia | It is slice 1's first check; if it fails, the salt base is chosen again before anything else |
| 4 | A mandate account owned by a phrase-derived key; the prototype used throwaway keys (`scripts/prototypes/agent-mandate/README.md` lines 32 to 37) | The emulator passes of section 14 | No: the owner's key is an ordinary key either way, but it has not been run |
| 5 | A payment included before an ending on a chain; how builders order the two (p34-7a) | A race in which the stand-in's payment is sent first; nothing can show it for a main network's builders | No: the design assumes it |
| 6 | Why a refused redemption needs several times the gas it uses (F-121; `docs/OPEN_ITEMS.md`, C-47) | Reading Ethereum Sepolia's gas rules; a trace on a node that offers one | No: it costs the agent, not the user; the wallet's own ending is protected by the exact-limit simulation (section 7.2) |
| 7 | What `periodicAllowances` and `getAvailableAmount` return before the first redemption | A keyless `eth_call` with a fresh hash | No; slice 1 |
| 8 | A delegation passed on by the agent; two transfers in one redemption; the DelegationManager's pause (simulated only, `docs/AGENT_MANDATE.md`, sections 5 and 9, point 3) | Live runs with the stand-in | No |
| 9 | Which endpoint keeps the whole history of logs on Ethereum Sepolia | `eth_getLogs` at an old block on each candidate | No: the design does not depend on logs |
| 10 | Whether a higher priority fee helps the ending (section 7.2) | Repeated races with varied fees | No |
| 11 | Whether Kernel v3.3 accepts an uninstall and a withdrawal in one `execute` call | A keyless simulation | No: the design sends them separately, the uninstall first |
| 12 | The code hashes for `MANDATE_VERIFIED_NETWORKS` (section 11.2) | Read from the phase 34 evidence and the chain at build time | No; slice 2 |
| 13 | The contracts on any other test network | A reading like the phase 34 one | No: the feature is Ethereum Sepolia only |
| 14 | That a user restores a records backup made after the grant | Cannot be verified; the screen says what is lost without it (section 5.4) | No |
| 15 | Who would use the feature: no agent that redeems a mandate exists in the project; the demonstration's agent, Scout, pays by asking the wallet (`scripts/prototypes/agent-mandate/README.md` lines 835 to 859, "Not built") | The Chairperson's view of the product | No, but it bears on whether the cost is worth paying (section 16) |

## 16. The recommendation

**Conditional go for building the feature on Ethereum Sepolia only, in a
later phase. No-go for any main network.**

The case for the go. The design document's three open points have moved:
the deployed code is now matched to source by the project's own
compilation, and the design has run for real on a test network with
every bound held and both endings working, including from a restored
wallet (section 2). What remains open, the audit, is the same gap that
every smart-account feature of this wallet carries on test networks
today (`app/src/config/readiness.ts`, the reasons of `session-keys`,
`passkeys`, `guardians` and `multisig`). The design avoids the weak
points the prototype found: it never reinstalls, it ends by uninstall,
it keeps the terms where a restore brings them back, it never claims an
ending is instant, and it does not depend on a bundler.

The conditions, in Part A: the CTO's weighing of the privately kept
finding (F-118);
the Chairperson's decision on the design document's audit condition;
the two architecture amendments; and H-12 replaced by an approval that
names test networks and throwaway wallets.

How sure the author is: moderately. The chain's behaviour is evidenced
for one network and one token, on real transactions read on two nodes.
The app's design has not been built, reviewed by the user-experience
team or seen on a device, and the hours are estimates.

What would change it:

- toward no-go: the CTO's weighing of the privately kept finding; a failed
  check of the CREATE2 index that has no clean alternative; a decision
  that a feature which moves funds needs an audit even on test networks;
  or the judgement that, with no agent in the project that would use it,
  126 to 176 hours are better spent elsewhere;
- toward an unconditional go: none of these is expected to disappear
  before the phase in which the feature would be built.

**Questions this document leaves for the CTO.** Whether the restore pass
may wipe the development build's throwaway wallet, or must use a second
one; whether the user-experience reviewers should see the screens of
sections 5 to 8 before the build; and whether the change to decisions D4
and D8 is the CTO's to record or the Chairperson's.

## 17. Where the evidence is

- The design and its earlier recommendation: `docs/AGENT_MANDATE.md`.
- The prototype, its record and its findings: `docs/phases/phase-34.md`
  (entries p34-4, p34-16a, p34-16b, p34-16c, p34-7a, and "A build of our
  own of the five contracts"); `scripts/prototypes/agent-mandate/`
  (README, `mandate-lib.mjs`, `recover-mandate.mjs`).
- The app as it is: the files and lines cited in each section.
- The register rows: `docs/OPEN_ITEMS.md`, C-45, C-46, C-47, C-60, C-63,
  Q-09, Q-42, H-12.

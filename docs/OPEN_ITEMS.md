# Open items: the one register of what is open

This file is the only list of what the project has left open: the work
carried from one phase to the next, the questions that wait for the
Chairperson, and the Chairperson's holds and standing answers that
constrain what an agent may do. It was made in phase 35 (the cleanup)
from the closing statuses of phases 28 to 33, phase 34's record and
running status, phase 35's record, and the lists that AGENTS.md used to
carry ("Open decisions and holds" and the three "Carried open" lists),
together with the census of the records in phase 35. Where the census
and a phase record differed, the phase record was followed.

## How this register is kept

- An item is added here, with the next free id, when a phase record
  (a closing status, an entry or a pass) leaves something open. Ids are
  never reused or renumbered; C-01 to C-56 are the ids of the phase 35
  census, kept where the item still stands.
- When a record closes an item, its row here is changed: the status
  says "Closed" and names the entry and commit that closed it. A closed
  row stays, so that an id cited in an older record can still be found.
- A phase's closing status cites ids from this register instead of
  restating its open items, and nothing is listed anywhere else.
  AGENTS.md keeps only the holds an agent must not miss and points
  here.
- A question for the Chairperson gets a Q row; when it is answered, the
  row is changed to "Answered" with the date and the place where the
  answer is recorded, and an answer that still constrains work gets an
  H row in part 3.
- Facts that belong to one moment (which Metro serves the emulator,
  what a test account holds) are not kept here; they are in
  docs/DEVICE_STATE.md.
- Nothing that the Chairperson has decided to keep private is written
  here. Some questions have a fuller version, with the CTO's
  recommendations, in the git-ignored sheet .local/p34/OPEN_QUESTIONS.md
  on the development Mac; this register carries only what is already in
  the tracked records.

The column "Needs" says what an item waits for: **D**, a device (the
Android emulator, a development or release build, the iOS Simulator or
a phone); **L**, a live run on a test network without a device; **O**,
outside input or a decision of the Chairperson (with the Q row); **W**,
only work. "Since" is the phase in which the item arose. "Fullest
record" names the file and the heading, entry or pass id where the
item is recorded in most detail; `phase-NN.md` means
docs/phases/phase-NN.md. "Not seen" means not seen on a device.

## Part 1. Work carried open

### Smart-account sends, fees and the lane guard

| Id | Item | Since | Fullest record | Needs | Status |
|---|---|---|---|---|---|
| C-19 | Parallel sends have never been seen with operations really waiting: two to four waiting at once, the refused fifth, Max and the set-aside note beside a waiting operation, the guard's refusal on a screen other than Send, a dropped operation, and EIP-7702 above lane 0. The test bundler includes within seconds, so a slow or scripted bundler is needed. | 29 | phase-29.md, closing status item 2; phase-33.md, closing status item 14 | D, after C-61 (the forwarder's hold-back mode) | Open; not started (phase 33 item 14). Phase 34 item 15 puts it after the cleanup. Feature row 26 is "proven live, partial". |
| C-20 | An old unchecked operation counts as free in the lane guard. | 29 | phase-29.md, closing status, "Findings left open"; phase-33.md, p33-15a ("Proposed and not started") | W | Open. Proposal S5 of the reading p33-15a (C-22) would treat such a record like a dropped one on Send and on revocations. |
| C-21 | Every smart-account path other than Send and the revocation confirm (Swap, Lend, Stake, Bridge, the handle, the USDC-fee path, the passkey path, an ineligible Send) takes a dropped lane-0 operation's place without saying so. | 29 | phase-29.md, p29-J; phase-33.md, p33-15a ("Where the 'takes its place' line exists"); docs/THREAT_MODEL.md, T-100 | O (Q-18), then W | Open. The code is not written before the answer (phase-33.md, closing status item 15). The phase 29 records said "every path other than Send"; p33-15a found the line on the revocation confirm too, and p34-9 ("Found beside it") records the correction. |
| C-22 | The proposals S5, S6 and S7 of the reading p33-15a are not started: S5, an "unchecked-old" record treated like a dropped one on Send and revocations (C-20); S6, stale session, recurring-swap and bridge records settled from the chain's state (part of C-29); S7, the wallet handle's setAddress step, which p33-15c examined and stopped unchanged. (The S numbering is the reading's own, kept in the git-ignored .local/p33/p33-15a-reading.md; the substance of each is in the tracked entries named.) | 33 | phase-33.md, p33-15a ("Proposed and not started"), p33-15c (the wallet handle's setAddress step) | W | Open; phase 34 item 1. |
| C-23 | The lane-guard repairs are on stand-ins only, none seen on a device: "Send again" held to the earlier operation's own nonce on every route (p33-15b, 567b77b; "Send again" has never been offered on the emulator); the transaction lookup after a null receipt (p33-15c, 85c8563); the guard on the session-key paths (p33-15d, bc40ce1; the ten-minute rule holds there too). Today a pin naming another sender is ignored, and a record without a stored nonce gives no pin (Q-29, Q-30). | 33 | phase-33.md, p33-15b, p33-15c, p33-15d | D | Open; phase 34 item 1. |
| C-24 | "Test this session" asks for the device's authentication before the lane guard runs, so on that path the refusal comes after one prompt (still before the session key's own). Refusing earlier needs a change of the screen. | 33 | phase-33.md, p33-15d ("What the guard does not do", item 2) | W | Open. |
| C-74 | The guardian recovery's submission is outside the lane guard (confirmed in the code by the architect). Guardians are not set up on any wallet. | 35 | phase-35.md, p35-0 ("The census's main findings"), and the plan, stage 3 item 13 | W | Open; planned in phase 35, stage 3 item 13 (the guard applied in the one function every operation is sent through). |
| C-25 | The fee margin of phase 29 (a worst-case fee shown with one percent over the bundler's estimate, never signed): the signed limits were decoded against the fee shown for the one recorded case (at or below it); ten operations had no screen figure on record; the cold-signing summary was not checked; no main network. Its review before production is listed in docs/MAINNET_READINESS.md. | 29 | phase-29.md, closing status item 1(a); phase-33.md, p33-12 | O (a main network is outside the limits) and W | Open. |
| C-26 | "Pay the network fee in USDC" on Ethereum Sepolia: the send has completed once (p33-1c, after the repairs p33-13 fe14882, p33-13b 124dd15 and p33-13c 8f8418c), at a base fee near 0.1 gwei; not repeated, and not seen with p33-13c at a base fee near zero, where the refusals of p33-1b arose ("The paymaster approval must be a positive amount" in phase 29). The routing behind the bundler address is an observation. | 29 | phase-33.md, p33-13, p33-13b, p33-13c, p33-1b, p33-1c; phase-29.md, closing status, "Findings left open" | L and D | Open. |
| C-27 | scripts/testnet/token-gas-smoke.mjs still has the old fee formula. | 33 | AGENTS.md before this register ("Documents" bullet); phase-33.md, p33-13 | W | Open. |
| C-57 | The "Approved" stage after the device prompt (472ffb5, at 18 sites) has been seen on Send only, in English and in Spanish; not on the other screens. | 29 | phase-29.md, closing status item 1(b) | D | Open. |
| C-58 | Old pending cards settle when a screen reads the receipt: seen on Ethereum Sepolia; the settle path was not exercised on Arbitrum Sepolia. | 29 | phase-29.md, closing status item 1(d) | D | Open. |
| C-62 | A real passkey on a device: the passkey signer has never been used with a real passkey on a device (delayed in phase 31 as in phase 30). | 30 | phase-30.md, closing status ("Not verified"); phase-31.md, closing status ("Delayed") | D | Open. |

### Broadcasts, receipts and inclusion

| Id | Item | Since | Fullest record | Needs | Status |
|---|---|---|---|---|---|
| C-28 | The rule of p31-10 for an error answer to a broadcast: a null from the one lookup is still believed, so an error answer with a null or failed lookup gives "not sent" also for a transaction that is on the chain. Two real nodes' "nonce too low" for an included transaction was taken rightly (p33-21c). The EIP-7702 set-code and the guardian approveWithSig transactions follow the rule since p33-21a (162ce9d), on stand-in nodes only. | 31 | phase-31.md, p31-10; phase-33.md, p33-21a, p33-21c | W | Open. |
| C-29 | A null receipt still misleads: the wallet handle's setAddress step, session, recurring-swap and bridge records, and a dApp's batch status. A public node answered null for the receipt of transactions about 32,000 blocks old (p33-21c). The inheritance scan and the direct session revocation fall back to the transaction lookup since p33-15c (85c8563; stand-ins only). The architect counts five places that each decide alone what a missing receipt means. | 33 | phase-33.md, p33-15a ("The null receipt"), p33-21c; docs/THREAT_MODEL.md, F-102; phase-35.md, p35-0 | W | Open; planned in phase 35, stage 3 item 12 (one reader for "was this included?"). |
| C-30 | The broadcast repairs are on stand-in nodes only: the rule of p33-21a and the demonstration's settlement submitter, which takes an error answer to its broadcast as unknown since p33-21b (8c51774), whatever the node then says. "Already known", time-outs and null lookups were never produced by a real node. | 31 | phase-33.md, p33-21a, p33-21b, p33-21c; phase-31.md, closing status | L | Open. Phase 31's "takes a node's 'not known' three times as rejected" was repaired by p33-21b. |

### Agent payments and the demonstration

| Id | Item | Since | Fullest record | Needs | Status |
|---|---|---|---|---|---|
| C-31 | The warning forms of the purchase card and of the payment line that no wallet trial reaches are not seen (p32-1e lists them; sixteen others were seen on 2026-12-20, and more in p32-7d and p32-7h); two of them cannot be reached without a change to the app. The forms of p32-1e were not run again in the words of p32-7c. | 31 | phase-32.md, p32-1e and closing status item 1; phase-33.md, closing status item 1 | D (and W for the two) | Open; phase 34 item 1. |
| C-32 | The refusals of p31-2 and p31-2b (what a dApp may ask of the smart account) have offline evidence only. | 31 | phase-31.md, p31-2, p31-2b, closing status item 2 | D | Open. |
| C-33 | A revocation on a free lane, or by the owner's direct transaction (p31-3a, p31-3b), has never been seen; stand-ins only. | 31 | phase-31.md, p31-3a, p31-3b; phase-33.md, closing status item 1 | D | Open. |
| C-34 | The refusals of p32-6c are not seen on a device. | 32 | phase-32.md, p32-6c and closing status item 6 | D | Open. |
| C-35 | The waiting line of p32-7i is not seen: pass p33-1a found that WalletConnect's own queue keeps the case from arising on that route, so it rests on its offline checks and an independent agent's review. | 32 | phase-32.md, p32-7i and closing status item 7; phase-33.md, p33-1a | D (may be unreachable) | Open. |
| C-36 | The smart account in a development build is not validated: a throwaway wallet has no bundler. The forwarding program exists (C-61). | 32 | phase-32.md, closing status item 4; phase-33.md, closing status items 2 and 22 | D, after C-61 | Open; phase 34 item 15, after the cleanup. |
| C-37 | The demonstration and agent payments have run in Expo Go on the Android emulator only. In Expo Go the real wallet's regular account has paid by Path 2 once (p32-3c); in the development build a throwaway regular account paid by Path 2 (p33-22b, p33-22d). Not on iOS, not on a phone, not in a release build; a release build on the emulator was not started (phase 33 item 23). | 31 | phase-31.md, closing status; phase-33.md, closing status items 22 and 23 | D | Open; phase 34 item 1. |
| C-38 | The demonstration shop's waiting path (p33-22c, 28a4856) and the prototype shop's real mode with p33-22e (76b6180) have not met a real node that is behind; the state read pins a block number, not a block hash. | 33 | phase-33.md, p33-22c ("Left open"), p33-22e | L, and O (Q-40, Q-41) | Open. |
| C-39 | Since p32-6g the smart account's connection asks for two methods only; this has not been seen on a device against x402's reference code. (Listed once in a closing status and in no later list; traced here.) | 32 | phase-32.md, closing status item 5 | D | Open. |
| C-40 | Agent failure paths not produced with a real node: a node's own refusal of the settlement, a reverted settlement, a late inclusion. The protocol's validator has no check of the approval exchange. A Reject at the payment and a payment handed in again were not tried with the community agent. (Listed once in a closing status; traced here.) | 32 | phase-32.md, closing status items 2 and 6 | L and W | Open. Phase 31's "a refused, lost or reverted settlement; a rejection by the user" was done in part by p32-1e and p32-1h. |
| C-41 | The model brain was measured against twenty hostile texts written by this project (p32-8b, p32-8d: none followed in 200 runs, 4.73 dollars in all); no text by a practised person, and none improved step by step against the model's answers, has been tried. | 31 | phase-32.md, p32-8d and closing status item 8 | O (Q-25) | Open; no further model run without asking first (H-07). |
| C-59 | What phase 30 did not verify and later phases did not take up: a batch larger than two through a bundler; a bundler other than ZeroDev's and a network other than Ethereum Sepolia; a token under a live mandate; the live-run script's corrected EIP-7708 expectation in live mode (the CTO checked the real receipt by hand); which rule of the Glamsterdam upgrade makes a plain transfer to a new address cost 204,600 gas (also seen in p28-emu5, cause not established). | 30 | phase-30.md, closing status ("Not verified") | L | Open. The rest of that list is overtaken: the app ran in phases 31 and 32; code written by others was used in p32-5 (x402's reference code) and p32-6h (the community agent); a real passkey is C-62. |

### The agent mandate

| Id | Item | Since | Fullest record | Needs | Status |
|---|---|---|---|---|---|
| C-46 | The mandate prototype ran its whole story on Ethereum Sepolia on 2026-12-26 and every bound held (p34-16b: run 1 halted at its first refusal, a gas limit of 1.5 times the simulated use having run out of gas; run 2 went through every step as expected, 0.70 test USDC paid by the agent in four payments, sixteen attempts refused by the chain, both nodes agreeing; the program tests every gas limit by simulation since p34-16c, 2f79e29; scripts/testnet/fund-token.mjs is 26deea9). Its second story ran for real in p34-7a (d56396b): a restored wallet ended a mandate, and an ending raced a payment twice, the ending standing first both times. Not tried: a main network, a bundler, an account derived from a phrase, a payment standing before the ending on a chain. The rest of docs/AGENT_MANDATE.md rests on reading and simulation. | 34 | phase-34.md, p34-16a, p34-16b, p34-16c, p34-7a | L (a main network is outside the limits) | Open. |
| C-47 | A refused redemption can need several times the gas it uses; the cause is not established (docs/AGENT_MANDATE.md, section 9, point 7). | 34 | phase-34.md, p34-7a; docs/AGENT_MANDATE.md, section 9 | W | Open; item 7 of phase 34 was worked through "the gas question apart". |
| C-60 | Phase 34 item 8: a design for a mandate feature, as a document only (screens that grant, show and end a mandate; how the delegation survives a restore; the six rules of the design document's section 7 in code; the readiness row; the audit scope), ending with a go or no-go. It must take up where a delegation is kept, since public nodes keep too little history for a recovery after about a day and a half (docs/AGENT_MANDATE.md, section 9, point 8), and must assume that a payment can win a race against an ending. | 34 | phase-34.md, the plan item 8 | W | Open; still open in phase 34. Q-42 follows it. |
| C-63 | The own build of the five mandate contracts (p34-4b; compiler 0.8.23, sources at their pinned commits, the deployed code was built from the framework's commit 2125bb6, not from b4b8c41, which the design document names, and not from the tag v1.3.0; every file the five contracts compile from is identical at the two commits) was read by the CTO as a report; the CTO did not repeat the build. The compiler's two published hashes come from the same host as the compiler. | 34 | phase-34.md, "The Chairperson's answers of 2026-12-26 (second message), and what followed" (p34-4b); p34-4 | W | Open, low. The evidence is in the git-ignored .local/p34/p34-4-build/. |
| C-45 | The app refuses a MetaMask delegation and a Smart Sessions enable digest on every dApp connection since p34-14 (b300931); not seen on a device, and its two sentences are English only. Neither module is installed anywhere. | 34 | phase-34.md, p34-14 | D and W | Open. |

### Screen readers

| Id | Item | Since | Fullest record | Needs | Status |
|---|---|---|---|---|---|
| C-42 | A hardware keyboard still reaches the screen behind a request sheet. A request cannot be approved that way; a user could type into a field they do not see. No React Native property blocks it; a native change is needed. | 32 | phase-32.md, p32-1l (finding 1); phase-33.md, p33-25b ("Left open by the slice", item 1), p33-25c | O (Q-37), then W (native) | Open. |
| C-43 | A second hold of the approving button after a release was not reached. | 33 | phase-33.md, closing status item 25; p33-25e | D | Open. |
| C-44 | Expo Go's own "Tools" button is a stop for TalkBack. | 33 | phase-33.md, p33-25c | D (a build) | Open. |
| C-66 | The spoken names given to the two consent switches of the dApp approval sheet (p35-2, 2f25d9e) have not been heard with TalkBack. | 35 | phase-35.md, p35-2 | D | Open. |
| C-72 | Nine screen-reader labels on the Bridge, Lend and Staking confirm screens stay English in Spanish (found by the census by reading). | 35 | phase-35.md, "Defects the census found that are not debt" | W | Open; to be confirmed and repaired early in phase 35. |

### Spanish and wording

| Id | Item | Since | Fullest record | Needs | Status |
|---|---|---|---|---|---|
| C-11 | Still English for size: the " (watch-only)" suffix and the multisig shape labels on account names, the Activity row sentences, the titles of network failures, two engine-built Bridge texts (the measured summary and the transfer status lines). Still English by decision: stored, exported and shared texts, device prompts, error messages, the units (Q-21). Every Spanish string is an unreviewed draft (H-02). | 28 | phase-29.md, closing status item 5; phase-33.md, closing status item 18 | W | Open; phase 33 item 18 not started; phase 34 item 1. Phase 35 stage 3 item 14 plans one home for the engine's sentences. |
| C-12 | Spanish small defects: twelve entries quote «Pending on this phone» in English although the card's title is shown in Spanish; "Hoodi o OP Sepolia" wants "u"; "Activa" is reused for a masculine noun; some texts built when a screen loads keep the old language after a switch until a refresh. The six fixes of p29-Q have not been seen on a device. | 29 | phase-29.md, closing status ("Findings left open"), p29-Q | W and D | Open. |
| C-13 | The English grammar defects kept byte-identical during the Spanish sweep, listed in the entries of p29-L, p29-M and p29-P. (Listed once in a closing status; traced here.) | 29 | phase-29.md, p29-L, p29-M, p29-P; closing status | W | Open. |
| C-14 | The Spanish differing-payment warning does not fit the first screen. | 33 | phase-33.md, p33-26a | W | Open. |
| C-15 | The "goes out alongside it" line on a second Review is fixed when the quote is made and stays after the first operation has been included. (Listed once in a closing status; traced here.) | 29 | phase-29.md, closing status ("Findings left open") | W | Open. |
| C-52 | Six pending-card strings show the word "nonce" to users; no record names the six string ids. | 29 | phase-29.md, p29-K | O (Q-20), then W | Open. |
| C-55 | Home offers the Solana token Send links on an account that holds no SOL for the fee, and the Review then refuses. | before 28 | docs/HISTORY-phases-13-27.md, pass p24-solfix2, finding (F) | O (Q-16), then W | Open. |
| C-53 | A screen-reader user cannot reach the selectable Solana mint or the Activity header address to copy them, and on request sheets a label and its value are now one stop, so a value cannot be selected there either. | before 28 | docs/HISTORY-phases-13-27.md, "Pass p24-solhist findings FIXED" (acb84eb); phase-33.md, p33-25b | O (Q-17, Q-34), then W | Open. |
| C-54 | The wording and reach questions of p33-25b, as work: the two spoken sentences and their Spanish drafts, the footer's reason line heard twice, "Warning:" spoken before warnings outside request sheets, reason lines for the identity-lock and quote-not-ready holds, the heading on "Message (exactly what is signed)". | 33 | phase-33.md, p33-25b ("Left open by the slice", "Questions") | O (Q-33, Q-35, Q-36, Q-38, Q-39) | Open; the CTO's answers stand until the Chairperson says otherwise. |

### Layout, keyboard and builds

| Id | Item | Since | Fullest record | Needs | Status |
|---|---|---|---|---|---|
| C-09 | Sixteen iOS forms of the same pattern were not checked for the keyboard and the "Passwords" bar (seven were fixed and seen in the Simulator, p29-B, 5440fd3). | 28 | phase-29.md, p29-B and closing status item 4; phase-33.md, closing status item 16 | D | Open; not started. |
| C-10 | The Android keyboard fix (app/src/components/ScrollView.tsx, 15500d2) has been seen in sixteen forms in Expo Go only; a development or release build may not resize the window for the keyboard at all. | 29 | phase-29.md, closing status item 4; phase-33.md, closing status item 16 | D | Open; not started. |
| C-16 | During the 18 to 20 seconds of the "Approved" line the app does not respond to taps in Expo Go; a release build was not measured. | 29 | phase-29.md, closing status ("Findings left open") | D | Open; phase 33 item 17 not started. |
| C-17 | One path through Apps (Manage connections, focus the pairing field, close the keyboard, back) leaves Home's frame 136 px short until a reload. Expo Go's Home was also 136 px short after the relaunches of p33-22b and p33-22d. | 29 | phase-29.md, closing status; phase-33.md, p33-22b, p33-22d | W | Open; phase 33 item 17 not started. |
| C-18 | Seed import has been seen in the iOS Simulator only (p29-B), not on Android or a real phone. The fixes for a phrase typed with the iOS double-space full stop (9423bc3, 3454db0) are verified offline only. | 29 | phase-29.md, p29-B and closing status item 3 | D | Open; phase 33 item 20 not started. |
| C-08 | The busy lines in the iOS Simulator were not seen: a throwaway wallet there has no bundler endpoint. | 28 | phase-28.md, p28-ios3 and closing status item 6; phase-33.md, closing status item 24 | O (Q-06) and D, after C-61 | Open; phase 33 item 24 not started. |
| C-61 | The local bundler forwarder (scripts/testnet/bundler-forwarder.mjs, p34-15, 3c4abbd; docs/DEVICE_BUILDS.md) has run on stand-ins only. Its first start against the real bundler is the CTO's, under rule 3 of docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md (H-11). Not established: whether a release build, Expo Go or the iOS Simulator allows plain http to a loopback address. | 34 | phase-34.md, p34-15 | L | Open; waits until after the cleanup (phase 34's running status). C-08, C-19 and C-36 wait on it. |

### Lines of phase 28 never seen, and Bitcoin

| Id | Item | Since | Fullest record | Needs | Status |
|---|---|---|---|---|---|
| C-01 | The gas-estimate stand-in (5caf6f6 makes it report when it is used) has never been seen in use on a real send: not in four Lend sends and one USDC-fee send (p28-emu4), nor in more Lend sends (p28-emu5). | 28 | phase-28.md, closing status item 0; p28-emu5 (C) | D | Open; phase 33 item 19 not started. |
| C-02 | The passkey and guardian-recovery pre-prompt lines are not seen on a device; guardians are not set up and setting them up is not approved (H-20). | 28 | phase-28.md, closing status item 1 | D and O | Open. |
| C-03 | The subscription and DCA Start lines and the cold-signing "submit" line (coldSign.prePrompt.submit) are not seen. | 28 | phase-28.md, closing status item 1; p28-emu5 (B) | D | Open. |
| C-04 | The Bridge quote's 60-second sentence is not seen on a device; the Stargate stranded case and its retry were never exercised (the one transfer to an EIP-7702-upgraded account was delivered directly; the confirm's warning was left as it is although conservative for that case, because one run does not establish it for every delegate or amount). | 28 | phase-28.md, closing status items 3 and "Also carried"; p28-emu5 (D) and finding 4 | D | Open. |
| C-05 | The app-wide Ethereum test banner is drawn on the Bitcoin mainnet Send form, followed by a sentence that says which network the send is on and what the banner is about; the phase 28 plan's wording was "no longer shown". Confirmed in the code at the start of this register (app/src/screens/SendScreen.tsx, `bitcoinMainnetSendNoteShown`; the banner is drawn by design while an Ethereum test network is chosen). (Listed once in a closing status; traced here.) | 28 | phase-28.md, closing status item 2 | O (Q-02, the test-network banner), then W | Open; the same banner is the first of the very-significant proposals of p35-0. |
| C-06 | The Bitcoin signet pending card ("Work out the signet address") and its prompt cannot be reached on the emulator's wallet; they show only for a protected wallet whose public cache was written before d3a79be. The question was answered by reading (p29-B), and importPrivateKey derives the signet address since 9423bc3; the card has offline checks only and has not been seen on any device. (Listed once in a closing status; traced here.) | 28 | phase-28.md, p28-emu5 (A); phase-29.md, p29-B | W (accept as offline-only, or a way to reach it) | Open, low. |
| C-07 | No signet transaction has been sent: it needs signet coins at Account 1's signet address. | 28 | phase-28.md, item 2 entry and closing status item 2 | O (Q-05) | Open. |

### Documents and tooling

| Id | Item | Since | Fullest record | Needs | Status |
|---|---|---|---|---|---|
| C-48 | docs/THREAT_MODEL.md's findings register runs to F-121 since p34-9 (with T-100), written from the records; the code was not read again. | 34 | phase-34.md, p34-9 | W | Open. |
| C-49 | docs/MAINNET_READINESS.md is not refreshed for phases 28 to 34. | 33 | phase-34.md, the plan item 10; phase-35.md, the plan stage 1 item 5 | W | Open; phase 34 items 10 and 11 are taken up by phase 35's work on the documents. |
| C-50 | docs/AUDIT_SCOPE.md is not refreshed for phases 28 to 34 (what those phases added to what an auditor would read; its address tables checked again by scripts/audit/verify-pins.mjs). | 33 | phase-34.md, the plan item 10 | W | Open; as C-49. |
| C-51 | The feature table (docs/FEATURE_UNIVERSE.md, section 15) and the leadership page are behind; the tool that updates the page has not connected since 2026-12-25. If it still does not, the text is prepared and the Chairperson is told. | 33 | phase-33.md, closing status item 3; phase-34.md, the plan item 11 | W, and the page's tool | Open; as C-49. |
| C-56 | The pre-commit secret scan refuses harmless lines equal to a structural line of a JSON file in the secrets folder (three false refusals in phase 29). The scan's separate rule on runs of recovery-phrase words was changed in p34-17 (cc6ec52); this rule and the allow list are unchanged. | 29 | phase-29.md, p29-L, p29-N and closing status | O (Q-19) | Open. |
| C-75 | The secret scan of the whole tree takes about 29 s, nearly all of it one process per file (not changed in p34-17). | 34 | phase-34.md, p34-17; phase-35.md, the plan stage 1 item 3 | W | Open; planned in phase 35, stage 1 item 3. |
| C-76 | About 270 citations in the documents, and comments in about 20 files of code, of the form "AGENTS.md, phase N" point at sections that have left AGENTS.md. A paragraph in AGENTS.md ("Older citations") and the headers of the two history files say how such a citation is resolved; the citations themselves are not rewritten (counted by the census of phase 35 with a search, an upper bound). | 35 | phase-35.md, p35-rec | W | Open, low. |

### Phase 35, the cleanup

These are open items that phase 35's own record names. The plan's
stages and items themselves are in docs/phases/phase-35.md and are not
repeated here.

| Id | Item | Since | Fullest record | Needs | Status |
|---|---|---|---|---|---|
| C-64 | The review of the flows on the Android emulator (reviewer A, stage 2 item 6) was not finished when p35-0 was written. | 35 | phase-35.md, p35-0 | D | Open (in progress). |
| C-65 | Twenty-two suites whose check function differs from the shared harness (seven only in the stream a failure goes to), and the stores and loaders that differ in behaviour, were not moved onto app/scripts/harness.mjs (p35-1, 5207f80). | 35 | phase-35.md, p35-1 ("Left") | W | Open. |
| C-67 | Slice p35-3b: three reachability rules that do not hold as written once calls are followed (removing a watch-only account reaches `importedKeyVault.list`; the WalletConnect context reaches `importedKeyVault.read` through `signWith`; the Import key screen reaches AsyncStorage through `importPrivateKey` and `loadAccounts`) are to be stated exactly, their text pins staying until then; a call written through `globalThis` is not seen by the helper (the fourth mutation of the CTO's review); the negative pins of check-recurring (three), check-dca (one), check-inbox (one) and check-key-import (one) are not converted. The CTO read each path: nothing is wrong in the app. | 35 | phase-35.md, p35-3 (5452b9d) | W | Open. |
| C-68 | Left by p35-D3 (84b1a2c): the package descriptions of chains-utxo and chains-solana and two comments in chains-evm still say "adapter"; three statements of docs/ARCHITECTURE.md that the builder doubts ("every cross-layer dependency is an interface", an engine-level feature-flag service, "feature packages depend on core"). | 35 | phase-35.md, p35-D3 | W | Open. |
| C-69 | docs/PRIVACY.md, section 2 (p35-docs, 5a214e6) was checked against the code by reading only: nothing at run time or on the wire was observed, and the sections of the notice after section 2 were not reviewed again. | 35 | phase-35.md, p35-docs | W, and L for the wire | Open. |
| C-70 | The direct revocation of a session may wait up to 30 seconds longer than its caller asks, because a deadline is not passed on (inferred from the code and from a check that takes 31 seconds; confirmed by the architect in the settlement's callers). | 35 | phase-35.md, "Defects the census found that are not debt"; p35-0 | W | Open; to be repaired early in phase 35. |
| C-71 | The account list: a stored record of a newer version is read as "no record", and the next change would then write over it (inferred from the code, not run). | 35 | phase-35.md, "Defects the census found that are not debt"; p35-0 | W | Open; as C-70. |
| C-73 | The WebAuthn challenge is encoded by hand-written base64 although `@scure/base` is already in the dependency tree. | 35 | phase-35.md, "Defects the census found that are not debt"; p35-0 | W | Open; as C-70. |

### Closed items that earlier lists carried

Rows of the census that are closed, and items of the closing statuses
that later entries closed. Kept so that a reader of an older record can
see where each went.

| Item (where it was listed) | Closed by |
|---|---|
| p28-emu5 findings 1, 2, 5, 6 and 7: the fee guard that refused a send after the prompt, the stale last line after an accepted prompt, the revoke confirm's borrowed sentence, old pending cards, the account switcher's hint (phase-28.md, closing status "Also carried") | Phase 29 item 1 (66587b6, 472ffb5 and the slices beside them), seen in p29-emu1. What is left is C-25, C-57 and C-58. |
| The Spanish leftovers of p28-emu4 (phase-28.md, closing status item 5) | Phase 29 item 5, the Spanish sweep. What is left is C-11 and C-12. |
| The iOS keyboard and the "Passwords" bar on Import a private key (phase-28.md, closing status item 6) | p29-B (5440fd3) for seven forms. What is left is C-09. |
| "Pay the network fee in USDC" refused near a gas price of zero (phase-29.md, closing status) | p33-13, p33-13b, p33-13c; completed once in p33-1c. What is left is C-26. |
| The session-key paths not guarded by the lane guard (phase-29.md, closing status item 2) | p33-15d (bc40ce1), on stand-ins. What is left is C-23. |
| "Send again" paying twice through another lane (phase-33.md, p33-15a) | p33-15b (567b77b). What is left is C-23, Q-29 and Q-30. |
| The app in any run; code written by others (phase-30.md, "Not verified") | Phases 31 and 32 (the demonstration; p32-5, p32-6h). What is left is C-59. |
| A refused, lost or reverted settlement and a rejection by the user (phase-31.md, closing status) | p32-1e and p32-1h. What is left is C-40. |
| The settlement submitter taking "not known" three times as rejected (phase-31.md, closing status) | p33-21b (8c51774). What is left is C-30. |
| A policy contract that adds amounts up; a mandate held by the agent in the app (phase-31.md, closing status, "Delayed") | Overtaken by the mandate work (docs/AGENT_MANDATE.md; p34-16a to p34-7a). A feature in the app is not approved (H-12); C-60 and Q-42. |
| The regular account as the payer under x402 (phase-32.md, closing status item 3) | Nothing left (p32-3a to p32-3d, p32-5e). |
| The app's refusal of the two kinds of typed data, approved and not built (phase-33.md, closing status) | p34-14 (b300931). What is left is C-45. |
| The mandate prototype, approved and not started (phase-33.md, closing status item 7) | p34-16a (a1389f7), p34-16b, p34-16c, p34-7a (d56396b). What is left is C-46 and C-47. |
| The same prototype against x402's reference code (phase-33.md, closing status item 8) | Dropped (the Chairperson's answers of 2026-12-26). |
| The deployed mandate contracts matched to source; what the audits cover; the main networks (phase 34 items 4 to 6) | p34-4 and p34-4b. What is left is C-63. |
| One sheet of the open questions (phase 34 item 3) | p34-3. This register now carries the questions that are in the tracked records. |
| The two throwaway key files of the mandate prototype | Deleted on 2026-12-26 after their test coins were sent back (docs/DEVICE_STATE.md). |
| The two unnamed switches of the dApp approval sheet; docs/PRIVACY.md missing the bridging services (phase-35.md, "Defects the census found") | p35-2 (2f25d9e) and p35-docs (5a214e6). What is left is C-66 and C-69. |
| The unrecorded use of the emulator before pass p28-emu2 ("the Chairperson was asked", phase-28.md, p28-emu2) | Answered in substance on 2026-11-30: unexplained device state was probably the Chairperson's own clicks (phase-28.md, p28-emu5, baseline). |

## Part 2. Questions waiting for the Chairperson

"Put" gives the date and the record where the question was first
asked or listed. "Recommendation" is the CTO's, only where a tracked
record holds one; where the record holds a working answer "until the
Chairperson says otherwise", that is given. Where two records disagree
about whether a question was put, the row says how it is read here.

| Id | Question | Put | Recommendation | Blocks |
|---|---|---|---|---|
| Q-01 | May phase 35's verified commits be pushed? | 2026-12-26; phase-34.md, "The first push of phase 34" (last paragraph) | None recorded; phases 32 to 34 were pushed after the pre-push checks of VERIFY_AND_COMMIT.md. | Every push of phase 35, and CI on it. |
| Q-02 | The proposals of the review of the user experience marked "very significant" (p35-0): the test-network banner, which says "not real funds" on a screen that also lists Bitcoin, Dogecoin and Solana on their main networks (confirmed in the code, app/src/i18n/banner.ts); moving the choice of network out of Settings, Developer; renaming the Sessions link and the sections of Settings; Home rebuilt around a few main actions; one margin for every form screen; a rule for how a failed send is shown; Settings regrouped; and a native change so that a hardware keyboard cannot reach the screen behind a request sheet (Q-37). | 2026-12-26; phase-35.md, p35-0 | The reviewers' proposals, in the git-ignored .local/p35/uxd/. | Those changes (phase 35, stage 4); C-05. |
| Q-03 | The Bitcoin protect-only slice: which index, a self-hosted ord server or Xverse's keyed API? | 2026-11-09 (phase 25); docs/BITCOIN_ASSETS.md, section 1, input (a) | A go for the slice, test networks only, conditional on the inputs; no choice between the two indexes is recorded. | The slice; until then the warning sentence on the mainnet send form is the only mitigation (T-97). |
| Q-04 | The same slice: test coins and at least one test inscription and one test Rune held by a wallet address. | 2026-11-09; docs/BITCOIN_ASSETS.md, section 1, input (c) | None recorded. | The slice's live proof. |
| Q-05 | Signet coins at Account 1's signet address (from a faucet). | Phase 28 (plan approved 2026-11-16); phase-28.md, "Item 2 — A BITCOIN SIGNET SWITCH" (d3a79be) | None recorded. | The first signet transaction (C-07). |
| Q-06 | A bundler endpoint for a throwaway wallet in the iOS Simulator. Since then the Chairperson allowed a bundler address in the development build's throwaway wallet (2026-12-25) and the forwarding program (2026-12-26, "yes okay for MVP"); phase 34's opening lists the iOS Simulator among what the forwarder serves, but no record says in so many words that the iOS question is answered, so it stays here. | 2026-11-23, p28-ios3; carried to phase 29 by the Chairperson's choice of 2026-11-30 | None recorded. | C-08. |
| Q-07 | Tropic Square: the fifteen questions of docs/TROPIC_SQUARE.md, section 12.1, and then whether Stage 3 goes ahead (section 10.1 lists the forbidden chip operations). | 2026-11-07 (phase 24 item 5) | The questions carry the design's own proposals; none other recorded. | The hardware-signer demonstration. |
| Q-08 | The release signing key: who makes and holds it (the Chairperson locally, or store-managed signing), and when; it also waits on the other inputs of docs/RELEASE.md, step 1. | 2026-11-07 (phase 24 plan item 2) | The phase 24 plan's wording: the Chairperson generates and holds it. | Any build that may be given to a user. |
| Q-09 | The audit: the firm, the budget, the scope of C1, and the git tag for the audited commit. | 2026-10-19 (phase 22 item 1); docs/AUDIT_SCOPE.md, sections 2.1 and 9 | The document recommends no firm; only scope (b), or vendor reports that name the exact versions, would meet C1 as worded. | Every main-network profile for smart-account features (docs/MAINNET_READINESS.md). |
| Q-10 | Address screening: the nine questions of docs/ADDRESS_SCREENING.md, section 9, the first being whether to ship a list at all (for the Chairperson and counsel). | 2026-11-09 (phase 25 item 5) | The document's: a conditional go for a warn-only, off-by-default slice; no blocking. | Feature 86. |
| Q-11 | The duress wallet: the eight choices of docs/DURESS_WALLET.md, section 8.5. | 2026-10-19 (section 8 written); phase 23 plan | The design's own positions are stated in section 8. | Stage P2, the passphrase decoy. |
| Q-12 | Whether Lend accepts an EIP-7702-upgraded owner (Staking does). | Phase 26 (docs/HISTORY-phases-13-27.md, the Lend entry and "CTO ANSWERS", answer 3); listed in the phase 27 status | Keep refusing until such an owner has run a supply live. | Nothing recorded. |
| Q-13 | May stash@{0} (the stale working tree after phase 23 wave 2) be dropped? | 2026-10-29; docs/HISTORY-phases-13-27.md, "Housekeeping after pass p23-devbuild-recheck" | None; the record says it holds no change that is not already in HEAD in its verified form. | Nothing recorded. |
| Q-14 | Homebrew's rustc, cargo and ruby are on the PATH ahead of rustup in some shells: leave them, `brew unlink rust ruby`, or uninstall? | 2026-10-25 (phase 23 item 3) | None recorded. | Nothing recorded. |
| Q-15 | A glance at the emulator's window under the renderer pinned on 2026-11-07, to confirm it is drawn. On 2026-12-25 the Chairperson brought the window to the front (p32-7h); no record calls that the confirmation. | 2026-11-07; docs/HISTORY-phases-13-27.md, "DECIDED by the Chairperson (2026-11-07)" | The CTO's choice of renderer. | Nothing recorded. |
| Q-16 | Should Home say that a Solana token send needs test SOL when an account holds none? | 2026-11-08, p24-solfix2 finding (F) | None recorded. | C-55. |
| Q-17 | Explicit "Copy" accessibility actions for the Solana mint and the Activity header address. | 2026-11-08 (acb84eb) | None beyond "left as built". | C-53. |
| Q-18 | A notice on every smart-account confirm, not only Send and the revocation confirm, when the operation takes a dropped one's place. The phase 29 record has it as "Open for the CTO's proposal to the Chairperson"; AGENTS.md listed it as put at the phase 29 close (2026-12-19), and the phase 33 closing status lists it among the questions the phase put. Read here as put, from 2026-12-19. | 2026-12-19; phase-29.md, p29-J and the moved running status; phase-33.md, closing status | None recorded. | C-21. |
| Q-19 | Should the pre-commit secret scan stop treating structural lines of the secrets folder's JSON files as secrets? | 2026-12-19; phase-29.md, p29-L, p29-N | None recorded. | Nothing; a refused harmless line is rewritten (C-56). |
| Q-20 | Are the six pending-card strings that say "nonce" reworded? | 2026-12-19; phase-29.md, p29-K | None recorded. | C-52. |
| Q-21 | Does the unit "test ETH" (and "test SOL", "test BTC") stay English inside Spanish text? | 2026-12-19; phase-29.md, p29-emu2 item 23 | None recorded; units are "still English by decision" in the phase 29 closing status. | Nothing recorded. |
| Q-22 | Was the x402 issue submitted? (A status question: the Chairperson was given a link that opens x402's new-issue form with the exact text, to submit from the Chairperson's own account.) | 2026-12-20; phase-31.md, "The Chairperson's answers of 2026-12-20" | None. | Any follow-up to the issue. |
| Q-23 | Was the comment on the Personal Agent Protocol's issue 71 posted, and with which of its three bracketed passages? The decision was answered on 2026-12-25 ("Update draft, I post"); only the status is open. | 2026-12-25; phase-32.md, "The Chairperson's answers of 2026-12-25", item 3, and "After the answers" | None on the passages. | Nothing recorded. |
| Q-24 | Should choosing "Smart account" on a connection request keep asking for a second scroll through the request? | 2026-12-21; phase-32.md, p32-1l, finding 2 | The CTO keeps it until told otherwise. | Nothing recorded. |
| Q-25 | Should a person practised at attacking language models test the model brain? | 2026-12-25; phase-32.md, p32-8d; phase-33.md, the plan item 10 | None recorded. | C-41. |
| Q-26 | The lane guard's ten-minute rule: keep it, lengthen it, or never free a lane until it moves on? | 2026-12-26; phase-33.md, p33-15a ("The Chairperson's, options only"); first noted in phase-29.md, closing status | Options only. | Nothing recorded; kept meanwhile. |
| Q-27 | Is the spending count of an operation whose place was used released? | 2026-12-26; phase-33.md, p33-15a | Options only. | Nothing recorded; never released meanwhile. |
| Q-28 | Do such records leave the list after a time? | 2026-12-26; phase-33.md, p33-15a | Options only. | Nothing recorded. |
| Q-29 | A "Send again" pin that names another sender (after the account type was switched) is ignored, so both operations could be included: is it refused, and in what words? | 2026-12-26; phase-33.md, p33-15b ("What remains possible", item 1) | None recorded. | C-23. |
| Q-30 | Is an old record without a stored nonce offered "Send again" at all? | 2026-12-26; phase-33.md, p33-15b ("What remains possible", item 2) | None recorded. | C-23. |
| Q-31 | Is the race-case wording made exact? On the Circle route a permit, and on the EIP-7702 upgrade an authorization, has already been signed when the signing guard refuses, so "Nothing was signed or sent." is not exact. The entry marks only its items 1 and 2 as questions; AGENTS.md listed this one as put from 2026-12-26, and it is kept here so that it is not lost. | 2026-12-26; phase-33.md, p33-15b ("What remains possible", item 3) | None recorded. | Nothing recorded. |
| Q-32 | What does the session card say when a revocation by the owner's direct transaction is mined and the permission is still installed (today it goes on saying the transaction is waiting)? | 2026-12-26; phase-33.md, p33-15c ("Findings beside the slice", item 1) | None recorded. | Nothing recorded. |
| Q-33 | Do the two new sentences for screen readers ("New request: <title>." and "<button> is available now.") and their Spanish drafts stand? | 2026-12-26; phase-33.md, p33-25b ("Questions") | Until told otherwise: they stand as drafts. | C-54. |
| Q-34 | On request sheets, keep the label-and-value rows merged, add an explicit "Copy" action, or undo the merge? | 2026-12-26; phase-33.md, p33-25b ("Questions", and "Left open", item 2) | Until told otherwise: the rows stay merged. | C-53. |
| Q-35 | The footer's reason line is heard twice: keep it as a stop? | 2026-12-26; phase-33.md, p33-25b | Until told otherwise: it stays. | C-54. |
| Q-36 | "Warning:" spoken before warnings app-wide, or on request sheets only? | 2026-12-26; phase-33.md, p33-25b | Until told otherwise: request sheets only. | C-54. |
| Q-37 | A native change so that a hardware keyboard cannot reach the screen behind a request sheet. The entry has it under "Left open by the slice", not among its questions; AGENTS.md listed it as put from 2026-12-26, and p35-0 marks it very significant (Q-02). Read here as put. | 2026-12-26; phase-32.md, p32-1l; phase-33.md, p33-25b | None recorded. | C-42. |
| Q-38 | Reason lines for the identity-lock and quote-not-ready holds, which are announced as disabled without a reason. As Q-37, the entry has it under "Left open"; read here as put. | 2026-12-26; phase-33.md, p33-25b ("Left open", item 4) | None recorded. | C-54. |
| Q-39 | Does the heading on "Message (exactly what is signed)" stay a heading for screen readers? Among the entry's questions; it was missing from AGENTS.md's list. | 2026-12-26; phase-33.md, p33-25b ("Questions") | Until told otherwise: it stays. | C-54. |
| Q-40 | Should the engine's settlement read (verifyX402SettlementReceipt) stop defaulting to the latest block? | 2026-12-26; phase-33.md, p33-22c ("Questions") | The CTO would do it in a slice of its own; not done. | C-38. |
| Q-41 | Should that read name its block by hash? | 2026-12-26; phase-33.md, p33-22c | Left as it is for a demonstration on a test network. | C-38. |
| Q-42 | Whether a mandate feature is built on test networks in a later phase. Not yet put: it is asked after C-60. | Phase 34 plan, item 12; phase-33.md, closing status item 9 | Not yet made. | Any mandate feature in the app (H-12). |

## Part 3. Holds and standing answers

Decisions of the Chairperson that constrain what an agent may do. The
ones an agent must not miss are also in AGENTS.md, in words at least
as strong as here.

| Id | Hold or standing answer | Date | Where its words are recorded |
|---|---|---|---|
| H-01 | The disclosure decision on findings about ZeroDev's and Offchain Labs' code is on hold, and nobody contacts them. The findings are collected in the git-ignored docs/private/DISCLOSURE_FINDINGS.md. | On hold since 2026-10-14, again 2026-11-07 | docs/HISTORY-phases-13-27.md, "DECIDED by the Chairperson (2026-10-14)" and "(2026-11-07)"; AGENTS.md, Standing rules |
| H-02 | A native Spanish reviewer is on hold: every Spanish string is an unreviewed draft, shipped as such. | 2026-11-07 | docs/HISTORY-phases-13-27.md, "DECIDED by the Chairperson (2026-11-07)" |
| H-03 | The fiat off-ramp provider is on hold (feature 66 stays designed); the on-ramp was put on hold earlier. | 2026-11-07; the on-ramp at the phase 20 approval of 2026-10-11 | docs/HISTORY-phases-13-27.md, the same decision and the phase 20 plan |
| H-04 | One finding of phase 34 on third-party code stays private. The sentences that AGENTS.md held about it on 2026-12-26 are kept here word for word, and nothing is added to them: "Its entry A2 (whether a finding of phase 34 on third-party code falls under the disclosure hold) was answered the same day: the finding stays private." "one finding of phase 34 on third-party code stays private, and the push of phase 34 is approved, so its unpushed commits were rebuilt without the finding first" "PHASE 34 IS PUSHED up to fc7fb37 (2026-12-26, CI green), by the Chairperson's approval of that day; its commits were first rebuilt to leave one finding out, so every hash of phase 34 recorded here is the rebuilt one (docs/phases/phase-34.md, "The commits rebuilt before the push"; each push is recorded there)." From p34-16a (a1389f7): "One trial with a forged signature belongs to a finding on third-party code which is recorded in the project's private findings file and is left out of the published prototype and of this record by the Chairperson's decision of 2026-12-26." "The rebuild before the push (no code of its own): twelve of the fourteen unpushed commits rewritten so that one finding on third-party code is in none of them; the published prototype has thirty steps where the run had thirty-one, and its suite 531 checks where the entries say 536. Runner at the rebuilt tip 5421b0e: green." From p34-3: "It raised entry A2, since answered (the finding stays private)." From the counts after phase 34's slices: "repo suites 3,466 across 19 (five fewer than before the rebuild, the omitted trial's checks)". | 2026-12-26 | phase-34.md, "The Chairperson's answers of 2026-12-26 (second message), and what followed"; phase-35.md, "The opening" |
| H-05 | Pushing: the verified commits of phase 32 (2026-12-21), phase 33 (2026-12-26) and phase 34 (2026-12-26) may be pushed after the pre-push checks. No answer names phase 35: its commits stay local (Q-01). | 2026-12-21, 2026-12-26 | phase-32.md, "The Chairperson's answers of 2026-12-21"; phase-33.md, "The Chairperson's answer on pushing (2026-12-26)"; phase-34.md, "The first push of phase 34" |
| H-06 | The limits of phase 31, which hold until a new plan says otherwise: test networks only; no hosted component; third-party code only at a pinned commit, in an isolated folder, after its source has been read, never as a dependency; nothing is posted anywhere by the CTO; a run with an AI model states its model, limits and likely cost first. | 2026-12-19, restated in every plan since | phase-31.md, the plan; phase-35.md, the plan |
| H-07 | The model brain's key: provided on 2026-12-19 in a file of its own in .dev-wallet/ (not in .dev-wallet/env), restricted to the owner on 2026-12-20; handed only to the one command that makes a model run, never printed. Every run with a model costs the Chairperson money; the measurement ended with phase 32 at 4.73 dollars, and a further run with a model is asked first. | 2026-12-19, 2026-12-20, 2026-12-26 | phase-31.md, "The Chairperson's message of 2026-12-19 on the key and on posting upstream"; phase-32.md, closing status item 8 |
| H-08 | The mock company's throwaway key: one line, owner-only, in .dev-wallet/ since 2026-12-19, made and funded with 0.005 test ETH by the CTO; within the answer to R5, and more test ETH may be added when needed. | 2026-12-19, confirmed 2026-12-20 | phase-31.md, "The Chairperson's answers to R1 to R5" (R5) and "The Chairperson's answers of 2026-12-20" |
| H-09 | Kept as built: a dApp's grant ends at most 30 days ahead; a 32-byte personal_sign and Kernel typed data are refused, not warned about, on a regular-account connection (this may break a dApp that signs bare hashes; the way back would be a narrow exception). | 2026-12-20 ("are these best options? if so keep them") | phase-31.md, "The Chairperson's answers of 2026-12-20" |
| H-10 | Both ENS names were registered until 2026-12-22 and are not being renewed (nothing in the current plan needs them, so the test USDC is kept). The registrar's 28-day grace period, in which the Wallet handle screen can still renew a name at 0.613701 test USDC, ends on 2027-01-19; docs/DEMO.md, warning 7, lists the demo steps that stop working without the names. | 2026-12-18 | phase-29.md, "Decisions of the Chairperson on 2026-12-18, after the phase opened"; docs/DEMO.md, warning 7 |
| H-11 | Bundler addresses for throwaway wallets: the Chairperson may type a bundler address into a throwaway wallet ("Yes, enter it", 2026-12-25, for the development build's); a forwarding program on the development Mac may stand in for the bundler address in throwaway wallets ("yes okay for MVP", 2026-12-26), read as: for the MVP work with throwaway wallets on test networks, started only by the CTO under rule 3 of docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md, never a lasting part of the product. | 2026-12-25, 2026-12-26 | phase-32.md, "The Chairperson's answers of 2026-12-25", item 4; phase-33.md, "The Chairperson's answers of 2026-12-26", answer 2 |
| H-12 | A feature in the app that grants, shows or ends a mandate is not approved, and no module is installed on any account of the emulator's real wallet. The prototype outside the app went ahead ("go ahead", read as a go for the three decisions of docs/AGENT_MANDATE.md, section 12: the prototype, the app's refusal of the two kinds of typed data, dropping the run against x402's reference code). | 2026-12-26 | phase-33.md, "The Chairperson's answers of 2026-12-26"; phase-34.md, "What the plan does not do" |
| H-13 | Phase 35 is the cleanup alone (the census of the technical debt by five reading agents, approved on 2026-12-26, found it significant; its reports are in the git-ignored .local/p35/); the demonstration and the prototypes stay through it; the adapter layer of decision D3 is built later as new work and the documents say so (the architect's evaluation, asked for, agrees: not during the cleanup). When phase 35 is complete the CTO prepares phase 36: a further iteration of the cleanup may begin without a further word; new functionality is put to the Chairperson first. | 2026-12-26 | phase-35.md, "The opening" |
| H-14 | Changes to the user experience follow the reviewers; only a very significant one is put to the Chairperson first (the CTO's working meaning is in AGENTS.md, Standing rules). | 2026-12-26 | phase-35.md, "The opening", answer 4 |
| H-15 | Test coins are recovered from a throwaway test account before its key is deleted, unless the fee would eat the amount or what is left is dust; what was sent and what was left is recorded. Small top-ups of throwaway test accounts need no asking; they are recorded. | 2026-12-26 (recovery); the top-ups as a standing word cited in the phase 33 plan | phase-35.md, "The opening", answer 5; phase-33.md, the plan |
| H-16 | A Solidity compiler may be downloaded when a build needs one; each download is recorded with its hashes. | 2026-12-26 | phase-34.md, "The Chairperson's answers of 2026-12-26 (second message)" |
| H-17 | "Refused" stays on the recurring-payment and swap cards for a lane refusal, for now. Phase 32 closed; phase 34's three questions were the CTO's to decide. | 2026-12-26 | phase-33.md, "The Chairperson's answers of 2026-12-26" |
| H-18 | The readings R1 to R5 of the phase 31 plan, including requirement 1 and session keys (AGENTS.md, Key decisions). | 2026-12-19 | phase-31.md, "The Chairperson's answers to R1 to R5" |
| H-19 | The secret scan's rule on runs of recovery-phrase words was changed at the Chairperson's question (p34-17, cc6ec52); the CTO undoes it if the Chairperson says so. | 2026-12-26 | phase-34.md, p34-17 |
| H-20 | Guardians are not set up on the emulator's wallet, and setting them up is not approved. | As recorded on 2026-12-26 (the date of the decision itself is not given there) | phase-33.md, p33-21a |
| H-21 | Two lasting entries in the emulator's real wallet were approved: Account 4 and the watch-only account "Dev EOA watch". | 2026-11-30 | phase-28.md, p28-emu5 |
| H-22 | Posting upstream: only the issue for x402, for now, without a link to this repository (2026-12-20); for the comment on the Personal Agent Protocol's issue 71, "Update draft, I post" (2026-12-25). In both cases the Chairperson posts from the Chairperson's own account and THE CTO POSTS NOTHING (Q-22, Q-23). Both texts are kept outside the repository, in .local/upstream-drafts/. | 2026-12-20, 2026-12-25 | phase-31.md, "The Chairperson's answers of 2026-12-20"; phase-32.md, "The Chairperson's answers of 2026-12-25", item 3 |

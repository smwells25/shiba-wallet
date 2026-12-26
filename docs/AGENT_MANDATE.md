# A mandate for an agent that the chain enforces: design and recommendation

Phase 33, item 6. Written by the CTO on 2026-12-25 for the Chairperson's
decision (phase 33, item 9). It rests on two pieces of work of the same
day: the reading of item 4 (what, deployed today, can add an agent's
payments up) and the threat analysis of item 5. Both used reading of
published source and read-only simulation on Ethereum Sepolia. Nothing
was sent to any network, nothing was installed, and no one was contacted.

Words used here. A **mandate** is a budget the user grants once ("up to
5 USDC a day, 8 in all, to this shop, until Friday"), inside which an
agent pays without the phone asking each time. The **agent's key** is a
key the agent makes itself; it is outside the wallet's seed tree
(`AGENTS.md`, "Requirement 1 and session keys"). The **main account** is
the user's ordinary smart account. The **mandate account** is a separate
smart account that holds only the mandate's money.

## 1. The answer in short

- **Today** the phone approves every purchase, and the agent holds no key
  that can move money. That stays the default and is not changed by
  anything here.
- **What changed since phase 30.** Phase 30 concluded that no deployed
  contract adds an agent's payments up, so a mandate of "5 USDC a week"
  bounded nothing (`docs/PERSONAL_AGENT_DECISION.md`, section 4). That
  conclusion was right for ZeroDev's policies, which the wallet uses, and
  is still right for them. It is out of date for two other families of
  contracts, both deployed on Ethereum Sepolia, which were installed on
  a Kernel v3.3 account as this wallet builds it and kept a total in
  simulation: MetaMask's DelegationManager and Rhinestone's Smart
  Sessions. No contract of this project's own is needed.
- **Recommendation: go, for a prototype outside the app only** (part 3 of
  the phase's plan), with MetaMask's DelegationManager on a throwaway
  mandate account on Ethereum Sepolia, under the rules of section 7.
- **Recommendation: no-go for a feature in the app now.** Three things
  were not established when this was written and each would have to be
  before a user's money depends on this: an audit of the code as it is
  deployed, a published source that matches the deployed contract which
  holds the total, and any run on a real network (section 9). Phase 34
  (pass p34-4) closed the second short of a compilation of our own, and
  found that the published audits cover commits close to the deployed
  one and not the deployed one itself, so the first stands. The third
  was met for a test network on 2026-12-26: the prototype ran its whole
  story for real on Ethereum Sepolia and every bound held (section 9,
  point 3). No main network has been tried, and the run brought one new
  open point (section 9, point 7).
- **One repair to the app is recommended whatever is decided**
  (section 8): on a smart-account connection the wallet signed, for any
  dApp, the two kinds of typed data that these contracts treat as a
  grant of power. Such a signature does nothing today. It stays valid,
  and would become a power over the account on the day one of these
  modules were installed on it. The Chairperson approved the repair on
  2026-12-26, and it is built (phase 34, slice p34-14; section 8).

## 2. What was examined, and how far the evidence goes

Eight candidates were read at source at named commits, and the ones
that could work were run in simulation against the contracts deployed on
Ethereum Sepolia (`eth_simulateV1` and `eth_call` on a public node, with
throwaway keys made inside each script and balances set by state
overrides). A simulation runs the deployed code as the chain would, on
top of a real block. It says nothing about what a bundler accepts, about
real inclusion, or about a main network.

Phase 34 added what simulation cannot give: the prototype
(`scripts/prototypes/agent-mandate/`) sent the recommended shape's whole
story as real transactions on Ethereum Sepolia on 2026-12-26, with
throwaway keys and test coins. What that run showed, and what it left
open, is in section 9, points 3, 6 and 7. Everything else in sections 2
to 8 still stands as it was written, on reading and simulation.

The simulations of the three candidates in bold below were each run
twice: by the agent that wrote them and again by the CTO on a later
block, with the same outcomes. The simulations of the other candidates
were run once, by the agent. The statements marked "by reading" were
read by an agent in the source and were not all re-read by the CTO.

| Candidate | Outcome |
|---|---|
| ZeroDev's policies (what the wallet uses) | Nothing new since phase 30: each call of a batch is still checked alone. |
| The token's own allowance | Bounds the total, not the payee; never expires; lowering it can be pre-empted. Not recommended. |
| Permit2 | Adds an expiry; still no payee. Not recommended. |
| Coinbase's spend permissions | Cannot be used from a Kernel account (reverts in simulation). |
| A prepaid key | The bound is the balance; no payee, no end. The baseline. |
| **MetaMask's DelegationManager as an executor** | Total per period, total in all, payee and end time all held. Recommended for a prototype. |
| **Rhinestone's Smart Sessions as a validator** | Total in all, payee and end time held, also inside a batch. No period; the account pays the fees. Not recommended beside the first. |
| **x402's batch-settlement channel** | A deposit for one shop; the agent signs vouchers. Serves x402's batch-settlement scheme only. A fallback, not a mandate. |

## 3. The recommended shape

**The parts.** MetaMask's delegation framework, version 1.3.0, deployed
on Ethereum Sepolia: the DelegationManager at
`0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3` and its "enforcers", small
contracts that each check one condition of a grant. The addresses are
those the framework's own deployment list gives for that version (read
at commit `b4b8c41`). "1.3.0" is the version string in the source and
the heading of that list; the code that is deployed was built from
commit `2125bb6` of 2025-03-27, which is neither `b4b8c41` nor the
commit the tag v1.3.0 points at. Every file the five contracts compile
from is identical at `2125bb6` and at `b4b8c41`, so what was read at
`b4b8c41` is what is deployed (phase 34, pass p34-4).

**How it is set up.**

1. The wallet makes a mandate account: a further Kernel v3.3 account
   derived from the same recovery phrase, so the phrase recovers it
   like every other account.
2. The owner installs the DelegationManager on the mandate account as an
   executor (Kernel's module type 2). It is never installed on the main
   account.
3. The owner signs one **delegation** for the agent's address, built by
   the wallet from its own template. It carries four conditions:
   a total per period (ERC20PeriodTransferEnforcer), a total for the
   mandate's life (ERC20TransferAmountEnforcer), the payee
   (AllowedCalldataEnforcer fixing the recipient of the transfer) and an
   end time (TimestampEnforcer). The signature is the account's ordinary
   ERC-1271 signature, which is bound to that one account and chain.
4. The user moves the mandate's total, and no more, to the mandate
   account.
5. To pay, the agent sends a transaction of its own to the
   DelegationManager, which checks the signature and every condition and
   then has the mandate account make the transfer. The agent pays the
   network fee of that transaction from its own coins.

**What the chain enforced in simulation** (mandate: 5 test USDC a day,
8 in all, one shop, three days):

- 2 and 2 were paid; a third 2 on the same day was refused; after 1
  more (5 that day) nothing further that day. The next day 2 were paid
  and 2 more refused, because the total of 8 was reached.
- A payment to another address was refused. An `approve` was refused. A
  batch of transfers was refused (the enforcers accept single calls
  only). Two transfers inside one redemption were counted together.
- A transfer carrying ETH and a plain ETH payment were refused, so the
  mandate account's ETH is out of the agent's reach.
- Another address presenting the agent's delegation was refused.
- After the end time nothing was paid.

## 4. What the wallet would show before the user grants it

Everything below is a fact the wallet holds or can read at that moment,
so each line can be shown truthfully:

- the token, and the payee's address, with the same risk card the wallet
  shows for any recipient;
- the amount per period and the length of the period; the total; the
  end time;
- the agent's address, and that the agent made that key itself;
- the mandate account, that it is separate from the main account, and
  what it will hold once funded;
- that the agent pays its own network fees and cannot reach the mandate
  account's ETH or any other token;
- the two transactions the setup needs (install, then fund) and their
  fees.

## 5. What the grant does not limit

The wallet's rule is to say on screen what a grant does not limit
(`AGENTS.md`, "Requirement 1 and session keys"). For this shape:

- **Whether the shop delivers.** The chain checks where the money goes,
  not what was bought.
- **How the budget is used inside the limits.** A whole period's amount
  can go in one purchase, on the first minute of each period. A shop
  that misleads the agent can be paid up to the limits, sooner and more
  often than the user meant. The user is not asked.
- **Passing the power on.** The agent can delegate to another party; the
  same limits still apply to every payment through that chain (observed
  in simulation).
- **The time between ending and the ending taking effect** (section 6).
- **One outside key.** The owner of the DelegationManager (on Sepolia an
  address without code) can pause every payment. With the pause set in
  simulation, payments stopped and the user's ways of ending the mandate
  still worked. That key cannot move funds. On Ethereum mainnet the
  owner is the same single key; a transfer of ownership to a 2-of-3
  Safe has been started there and had not been accepted when it was
  read on 2026-12-26, so one key can still pause there too (pass p34-4).
- **Circle's own powers** over USDC (pause, blacklist, upgrade), which
  apply to every payment the user makes by hand as well.

## 6. How it ends

- **By the user:** one transaction from the owner that disables the
  delegation, or one that uninstalls the executor from the mandate
  account, which ends every delegation of that account at once. Both
  worked in simulation, also while the DelegationManager was paused, and
  the agent cannot refuse either.
- **By itself:** at the end time, or when the total is spent.
- **What can be taken before an ending takes effect.** The agent can see
  the user's ending waiting and pay first. In simulation a payment
  placed before the ending in the same block went through and one after
  it was refused. The amount at risk is what is left of the current
  period (and never more than what is left of the total). This is why
  the period amount should be small.
  *Phase 34:* sent for real twice on Ethereum Sepolia (the prototype's
  second story, 2026-12-26). Both times the two transactions were
  included in one block with the ending first, and the payment was
  refused; the second time the payment carried ten times the ending's
  priority fee. A payment standing first has not been seen on a chain,
  and nothing was learned about how a main network's builders would
  order the two; a design has to assume the payment can win.
- **After a restore from the recovery phrase.** The delegation itself is
  not stored on the chain. Uninstalling the executor needs no knowledge
  of it, so a restored wallet can always end a mandate; showing what a
  mandate allowed would need the wallet to have kept the delegation.
  *Phase 34:* tried for real (the same story). From the owner's key and
  the account index alone, the DelegationManager's logs gave back the
  whole signed delegation of a mandate that had been redeemed, disabled
  or enabled at least once, and the owner ended it by its hash. A
  mandate that was signed and never used left nothing to find and was
  live until the executor was uninstalled (section 9, point 8).
- **What was spent** can be read from the chain: the enforcers keep the
  totals in public storage and each payment is a transfer from the
  mandate account (by reading; not exercised).

## 7. The rules the wallet has to keep

These are what makes the main account safe and the mandate mean what it
says. Each comes from an observation in simulation.

1. **The executor is never installed on the main account.** Once it is
   installed on an account, any delegation that account's owner has ever
   signed is a power over it. A delegation without conditions moved 90
   of 100 test USDC and installed a module. A delegation signed for an
   account before the install did nothing then, and worked after it.
2. **The wallet signs a delegation only from its own template, and never
   for a dApp** (section 8).
3. **The mandate account holds the total and no more.** No standing
   allowance or automatic top-up from the main account, which would
   undo the separation. This is the second line of defence if any
   contract misbehaves: the loss is bounded by what the account holds.
4. **The agent makes its own key.** No key the wallet made leaves the
   phone (the Chairperson's reading of requirement 1, 2026-12-19).
5. **If the agent pays through x402's ERC-7710 method, its onward
   delegation to the facilitator carries a limit of one use.** Without
   it, a facilitator redeemed a "1 USDC" delegation three times in
   simulation; the money still went only to the shop and only within the
   mandate's total. x402's specification does not require the limit.
6. **A mandate account is never connected to a dApp, and the wallet
   refuses any call a dApp asks an account to make to the
   DelegationManager.** A delegation that was disabled can be enabled
   again by a call from the account itself (`enableDelegation`, read by
   the CTO in the DelegationManager's source at `b4b8c41`; not
   simulated), so such a call could undo an ending. Uninstalling the
   executor does not have this weakness while it stays uninstalled.

## 8. A repair to the app, recommended whatever is decided

On a WalletConnect or in-app-browser connection made with a smart
account, the wallet refuses guardian typed data and signs any other
EIP-712 request as the account, with the general typed-data card
(`app/src/wallet/walletconnect.ts`, `eth_signTypedData_v4`). That
includes MetaMask's `Delegation` and the digest by which Smart Sessions
lets a session be enabled from a signature.

Neither does anything today: neither module is installed on any account
of the wallet, and the wallet refuses a dApp's request for the account
to call itself, so a dApp cannot install one. But such a signature has
no end date of its own. In simulation, for both families, a signature
made while the module was absent was refused, and the same signature
moved 90 of 100 test USDC once the module had been installed on that
account.

The repair: refuse both kinds on every dApp connection, as the wallet
already refuses Kernel's own messages on a regular-account connection
(slice p31-2b), and say why. It should be in place before any mandate
account exists. It could break a dApp that uses MetaMask's delegation
toolkit with this wallet's smart account; none is known to the project.

**Built (phase 34, slice p34-14, after the Chairperson's approval of
2026-12-26).** The paragraphs above describe the wallet before the
repair. `parseWcRequest` in `app/src/wallet/walletconnect.ts` now
refuses, before any card or prompt and with a sentence that says what was
refused and why, a typed-data request that contains a struct with the
type hash of MetaMask's `Delegation` or of Smart Sessions'
`MultiChainSession` enable digest. It does so on WalletConnect and in the
in-app browser, on a smart-account and on a regular-account connection.
The test is the type hash the contracts fix, computed as for signing, so
renaming a type does not get past it, a copy of either contract at
another address or under another domain is covered, a delegation nested
in another struct (an ERC-7739 wrapper, a list) is covered, and the
token-voting message also called `Delegation` (OpenZeppelin's
`delegateBySig`) is still signed. The regular-account connection matters
too: a plain signature of the regular account over a delegation was
accepted, in a read-only call on Ethereum Sepolia, once that account's
code was MetaMask's EIP-7702 delegator. Covered: every release of the
delegation framework (v1.0.0 to v1.3.0, the same type) and Smart
Sessions v1.0.0 as deployed. Not covered: a later release that changes
either type; other messages that some account code could accept as a
power (for example the user-operation typed data of MetaMask's EIP-7702
delegator); and calls rather than signatures (section 7, rule 6, is not
built; by reading, sessions enabled by a call before Smart Sessions is
installed make its installation fail rather than become active). The
refusal sentences are English only, like the other refusals of
`parseWcRequest`.

## 9. Not established

Points 1, 2 and 4 were taken up in phase 34 by reading and by
read-only calls (pass p34-4), and points 3, 6 and 7 by the prototype's
live pass on Ethereum Sepolia (pass p34-16b); both records are in
`docs/phases/phase-34.md`. Each point says first what was written in
phase 33 and then what phase 34 found.

1. **Whether the deployed code was audited.** The audit reports in the
   framework's repository name commits older than version 1.3.0, and the
   enforcers changed after them (by reading). The same gap exists for
   Smart Sessions and for x402's batch settlement.
   *Phase 34:* this stands, more exactly. Two reports by Cyfrin cover
   the five contracts: one of March 2025 at commit `d522a38` (the
   DelegationManager and the amount, calldata and timestamp enforcers)
   and one of April 2025 at `cdd39c6` (the period enforcer). The
   deployed source, built from `2125bb6`, is byte-identical to neither.
   Most of the differences are fix commits that the same reports record
   as reviewed; six places are listed for an auditor to look at again.
   The first of them is point 6 below. None of this is an audit by this
   project.
2. **A published source for the contract that holds the total.** The
   deployed ERC20TransferAmountEnforcer is not verified on Etherscan for
   Sepolia and has no Sourcify match on Sepolia or the main network; the
   period enforcer is listed on Etherscan as a "Similar Match" only (by
   reading the verification pages). Its behaviour was observed for the
   cases tried.
   *Phase 34:* those facts hold, but the conclusion drawn from them in
   phase 33, that an untried case rests on bytecode nobody here had
   matched to source, no longer does. The framework's own deployment
   records hold the full creation code of each contract. For the
   DelegationManager and the four enforcers that creation code, with the
   recorded salt and the deterministic deployer, gives exactly the
   listed address; the code on Sepolia and on mainnet is that code (the
   manager differing only in its immutable values, each recomputed);
   Sourcify holds an exact match for the same creation code on other
   chains; and every source file its metadata names has the same hash
   as the file in the framework's repository at `2125bb6`, or in its
   submodules at their pinned commits. What this still rests on: that
   this source with these settings compiles to this bytecode is
   Sourcify's recompilation, which nobody here has repeated. A
   compilation of our own needs the Solidity compiler 0.8.23 and three
   pinned submodules fetched first, which was put to the Chairperson on
   2026-12-26.
3. **Anything on a real network.** No delegation has been redeemed for
   real. The fee the agent would pay is known from simulation only
   (about 0.25 to 1 million gas a payment).
   *Phase 34:* done for one test network. On 2026-12-26 the prototype
   sent thirty transactions on Ethereum Sepolia with a throwaway owner, a
   throwaway agent and a mandate of 0.50 test USDC per 15 minutes, 0.80
   in all, to one payee, ending after 45 minutes. The agent paid 0.70
   test USDC in four payments by its own transactions, with no prompt
   and with a key the owner never held. Sent for real and refused by
   the chain, each for the reason expected: a redemption before the
   executor was installed, a transfer over the period's amount, one
   over the total, another payee, an `approve`, a batch, a transfer
   carrying ETH, a plain ETH payment, another redeemer, four forged
   signatures, a payment after the owner disabled the mandate, one
   after the owner uninstalled the executor, and one after the end
   time. Every receipt was read on two nodes, and what was spent was
   read back from the two enforcers' storage after each step. The
   first payment cost the agent 981,006 gas and each later one about
   255,000 to 265,000; each refusal described here cost about 138,000
   to 203,000. One trial with a forged signature belongs to a finding on
   third-party code that is recorded in the project's private findings
   file; it is left out of the published prototype and of this document
   by the Chairperson's decision of 2026-12-26. Not tried for real: a main
   network, a bundler, a mandate account derived from a recovery
   phrase, a delegation passed on by the agent, the manager's pause,
   and two transfers in one redemption. An ending and a payment in the
   same block, and an ending from a restored wallet, were sent for real
   in the prototype's second story the same day (section 6); a payment
   standing before the ending was not seen.
4. **Main networks.** Not read: whether the same contracts sit at the
   same addresses there, and who can pause the DelegationManager there.
   *Phase 34:* read for Ethereum mainnet, the one main network the
   wallet reads. The five contracts stand there at the same addresses
   with the same code (the manager's immutable values apart). The
   DelegationManager is not paused. Its owner is the same single key as
   on Sepolia; a transfer of ownership to a 2-of-3 Safe had been
   started and not accepted on 2026-12-26. Not read: when that transfer
   was started, whether the manager was ever paused, and any network a
   user adds.
5. **The two protocols** (section 10).
6. **The DelegationManager's own signature check (found in phase
   34).** Between the audited commits and the deployed one, the
   DelegationManager lost its own refusal of a delegation with an empty
   signature, so that an account's pre-approved hashes can work. Every
   signature now reaches the account's own signature check, and a
   mandate is only as strong as that check. For a Kernel v3.3 account as
   this wallet builds it, in simulation on Ethereum Sepolia: a wrong
   signer and altered terms were refused with
   `InvalidERC1271Signature()`, and a signature of zero bytes of the
   right length with `InvalidSignature()`. An auditor of a mandate
   feature has to look at this change. The prototype's dry run repeats
   these cases (`scripts/prototypes/agent-mandate/`).
   *Phase 34, the live pass:* these cases were sent for real on
   Ethereum Sepolia and ended as in simulation; nothing was paid.
7. **The gas a refused redemption needs (found in phase 34).** The
   first live run sent a redemption that the chain was certain to
   refuse (the executor was not installed yet) with a gas limit of 1.5
   times what its simulation had used, 304,824 against 203,216. It ran
   out of gas, used 301,650 and gave no reason. Called again on the
   same state, it ran out of gas with every limit up to 600,000 and
   reverted with its own reason, using 203,216, from 800,000 on.
   Nothing moved in either case, so the mandate's bounds are not in
   question. What follows for a feature: an agent, or a wallet, that
   sets a gas limit from a plain simulation can pay for nearly the
   whole limit and learn no reason, and the fee of a refusal has to be
   budgeted from the limit, not from the use. WHY the need is so much
   higher than the use is not established. The figures fit a gas
   schedule on Ethereum Sepolia that charges heavily for new storage
   when it is written and returns the charge when the call reverts (a
   plain transfer of test ETH to an unused address cost 204,600 gas
   the same day); that reading was not checked against the network's
   specification, and a main network may behave differently. The
   prototype now tests every limit by simulation before it signs
   (slice p34-16c). Seen again in the second story: a redemption after
   the executor was uninstalled used 203,216 gas, reverted without data
   in simulation at limits of 304,824, 457,236 and 685,854, and showed
   its own reason at 1,028,781.
8. **Where the delegation is kept, and how long the chain's history
   can be read (found in phase 34).** A restored wallet can find a
   mandate only from the DelegationManager's logs, and only if the
   mandate was redeemed, disabled or enabled at least once. On
   2026-12-26 one of the two public Ethereum Sepolia nodes refused logs
   older than about 10,000 blocks and served state older than about 128
   blocks unreliably; the other served both, with a varying limit on
   the range of a log request. With such nodes a recovery from the logs
   becomes incomplete about a day and a half after a mandate's last
   event. A feature therefore needs either a node that keeps the whole
   history of logs, or a place for the signed delegation that a restore
   brings back; and for a mandate that was never used it needs the
   second in any case, or the rule that a restored wallet uninstalls
   the executor of every mandate account it cannot account for. Which
   of these is not decided; it belongs to the design (phase 34, item
   8). The period enforcer's `getAvailableAmount` does not know a
   mandate's end time and still shows an amount after it.

## 10. How it fits the two protocols of the demonstration

Neither accepts a mandate as it stands.

- **The Personal Agent Protocol, with this project's signed approval
  (Path 1),** asks the account for an ERC-1271 signature for each
  purchase. No bounded mandate lets an agent give that, by design: a
  mandate is exactly the absence of that step. The shop reads the
  payment from the chain, and a payment under a mandate is an ordinary
  transfer from the mandate account, so by reading it would pass the
  receipt check. What is missing is a way for the shop to accept "this
  purchase is covered by a mandate" in place of the approval. The signed
  approval is this project's own extension, so the mock shop can be
  given one for a prototype; whether the protocol should have one is a
  question for upstream.
- **x402.** Its `exact` scheme with ERC-3009, which the demonstration
  uses, needs the payer's signature for each payment. x402's
  specification also describes an ERC-7710 method that matches this
  shape, and a payment through it worked in simulation; x402's reference
  code does not implement that method, at the commit this project pins
  or at its head of 2026-12-23 (by reading). So a prototype would have
  to write that path itself, and **item 8 of the plan, the same against
  x402's own reference facilitator and server, cannot be done with this
  shape as planned.** x402's batch-settlement scheme, which the
  reference does implement, is the channel of section 2: a prepaid
  deposit for one shop, which the shop can claim in full while the user
  is trying to leave. It is less than a mandate.

## 11. Why not the other two

- **Smart Sessions** kept its total in every case tried, including
  inside a batch, and its deployed code equals the build in its
  repository byte for byte (the agent's comparison). Against it:
  it has no period; the account pays the network fee, and without its
  fee policy two operations that moved no USDC at all took 0.93 of the
  account's 1 ETH in simulation (with the policy they were refused); an
  ending placed first in a bundle did not stop a payment placed after it
  in the same bundle; no real bundler has been tried; and its core
  contract is under AGPL-3.0, whose meaning for a wallet that only
  calls the deployed contract is a question for counsel. The delegation
  shape gives every limit it gives without the fee exposure.
- **The batch-settlement channel** needs no module on any account, which
  is its strength. Against it: the bound is the whole deposit, available
  to the shop at once; the user's way out takes from 15 minutes to 30
  days, during which the shop can claim everything the agent's vouchers
  cover; an old voucher also covered a later top-up of the same channel;
  and in simulation the agent's key could keep the user from starting a
  withdrawal at all, though the shop's refund still worked.

## 12. What the Chairperson is asked to decide

1. **Whether part 3, the prototype, goes ahead** with the shape of
   section 3: outside the app, under `scripts/prototypes/`, a throwaway
   mandate account on Ethereum Sepolia funded with a few test USDC, and
   a throwaway key for the agent with a little test ETH for its fees.
   It would install the executor, sign one mandate, have the agent pay
   the mock shop inside it without a prompt, and show each way of
   exceeding it refused by the chain. The CTO recommends yes.
2. **Whether the app is changed to refuse the two kinds of typed data**
   (section 8). The CTO recommends yes, now, independently of the first
   decision.
3. Whether item 8 is dropped, or replaced by a run of x402's own
   batch-settlement code on stand-ins. The CTO recommends dropping it
   for now.

A feature in the app (a screen that grants, shows and ends a mandate)
is not proposed. It would come back as a decision after a prototype,
and only with the first two points of section 9 closed.

## 13. Where the evidence is

The two reports, with a commit and line for every statement read and
the scripts and outputs of every simulation, are kept in the project's
working folder outside the repository (`.local/p33/`, not published):
the reading of item 4, the threat analysis of item 5 with its threat
tables for the three shapes, and their scripts. The record of both
passes, with what the CTO checked directly, is in
`docs/phases/phase-33.md` (entries p33-4, p33-5 and p33-6). If the
prototype goes ahead, the simulations it rests on are committed with it
in a form anyone can run.

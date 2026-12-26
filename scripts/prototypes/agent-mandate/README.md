# Agent-mandate prototype (phase 34, item 16)

This folder holds a prototype, outside the app, of a spending limit for an
agent that the chain enforces: the design of `docs/AGENT_MANDATE.md`,
section 3, approved by the Chairperson as a prototype on 2026-12-26
(section 12, decision 1). Nothing here is part of the app or the engine:
nothing under `app/` or `packages/` was changed for it, and no dependency
was added. It uses the engine's built output (`packages/chains-evm/dist`,
`packages/core/dist`) for the Kernel v3.3 encodings, EIP-712 and
transaction signing.

Slice p34-16a built it up to, and not including, its first real
transaction. The CTO then ran the live program twice on Ethereum Sepolia on
2026-12-26, with two throwaway keys and test coins: the first run was
halted at its first refusal, and the second went through the whole story
(see "What the first live pass showed" and "What the second live pass
showed"). The dry run and the live program's default mode only read and
simulate; nothing is sent without `--live` and a named step.

Slice p34-7a added what the first story left untried (phase 34, item 7):
recovering a mandate from the chain without a kept copy
(`recover-mandate.mjs`), a second story in which the owner ends the mandate
from a restored wallet's fresh folder, and a race between the owner's
ending and the agent's payment (`story-restore.mjs`, run by the same live
program with `--story restore`). See "The second story (slice p34-7a)"
below. The second story ran for real on Ethereum Sepolia on
2026-12-26, after the slice was committed; see "What the live pass of the
second story showed".

## The shape

- A **mandate account**: a Kernel v3.3 account, built exactly as the wallet
  builds one (the engine's factory call, ECDSA validator as root), but owned
  by a **throwaway owner key** made for the prototype. That key is NOT
  derived from any recovery phrase of this project (the design's mandate
  account is derived from the user's phrase; the prototype deliberately
  does not touch it).
- MetaMask's **DelegationManager** installed on that account as an
  executor (Kernel module type 2), by a plain transaction from the owner.
- One **mandate**: a delegation from the account to a key the agent made
  itself, signed by the owner as the account's ordinary ERC-1271 signature,
  with four conditions: a total per period (ERC20PeriodTransferEnforcer), a
  total for the mandate's life (ERC20TransferAmountEnforcer), the payee
  (AllowedCalldataEnforcer fixing the transfer's recipient) and an end time
  (TimestampEnforcer).
- The agent pays by **its own transactions** to the DelegationManager, with
  no prompt to anyone. Every way of exceeding the mandate is refused by the
  chain, not by this program.

### The numbers (story.mjs, `NUMBERS`)

The design's example (5 USDC a day, 8 in all, one shop, three days) scaled
down so that a live run needs well under 2 test USDC and fits in one
sitting:

| What | Value |
|---|---|
| Token | test USDC `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238` (Ethereum Sepolia) |
| Payee | the mock company `0x3C62e97A58Ffd2937eC9f5f17C05022C99907dDb` |
| Per period | 0.50 test USDC per 900 s (15 minutes) |
| Total | 0.80 test USDC |
| End time | 2,700 s (45 minutes) after the signing |
| Test ETH placed in the mandate account | 0.0001, only so the two ETH refusals mean something; it comes back in `withdraw` |
| Test ETH in the refused plain ETH payment | 0.000001 |
| Salt | 1 |

The payments: 0.20, 0.20, (0.20 refused), 0.10 in the first period (0.50);
0.20 in the second period (0.70 in all), then 0.20 refused because the
total of 0.80 would be passed. The mock company receives 0.70 test USDC;
0.10 comes back to the owner at the end.

### The addresses (mandate-lib.mjs, `ADDRESSES`)

| Contract | Address | Source |
|---|---|---|
| DelegationManager | `0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3` | MetaMask delegation framework, `documents/Deployments.md` line 103 |
| ERC20PeriodTransferEnforcer | `0x474e3Ae7E169e940607cC624Da8A15Eb120139aB` | the same list, line 114 |
| ERC20TransferAmountEnforcer | `0xf100b0819427117EcF76Ed94B358B1A5b5C6D2Fc` | line 113 |
| AllowedCalldataEnforcer | `0xc2b0d624c1c4319760C96503BA27C347F3260f55` | line 107 |
| TimestampEnforcer | `0x1046bb45C8d673d4ea75321280DB34899413c069` | line 137 |
| Kernel v3.3 factory, implementation, ECDSA validator | from the engine's `KERNEL_V3_3` | `packages/chains-evm/src/kernel-account.ts` lines 142 to 150 |

The framework was read at commit `b4b8c41`. The deployed contracts were
built from commit `2125bb6` (2025-03-27), not from `b4b8c41` and not from
the tag `v1.3.0` (which points at `bfbdf97`); "1.3.0" is the version string
in the source and the heading of the deployment list. For the source files
of the DelegationManager and the four enforcers (and the files they are
compiled with), `b4b8c41` is identical to the deployed commit `2125bb6`
(the same git blobs; the CTO's reading pass p34-4), so every citation of
that source reads "b4b8c41, identical to the deployed commit 2125bb6 for
this file". Kernel v3.3 was read at its tag `v3.3` (commit `cd697c7e`).
The dry run prints each contract's code size and hash on both nodes.

## The files

- `mandate-lib.mjs`: the encodings (the mandate account, the executor's
  install and uninstall, the delegation with its four caveats and its
  EIP-712 digest, the account's ERC-1271 signature, the redemption call,
  `disableDelegation` and `enableDelegation` through the account's
  `execute`, the reads of what was spent from the enforcers' public
  storage, the forged mandates), the read-only JSON-RPC transport with its
  allow-list, the `eth_simulateV1` helper and the key-file reader. Every
  address, selector and error is cited.
- `story.mjs`: the steps of one mandate, in the only order they may run,
  shared by the dry run and the live program.
- `dry-run.mjs`: the keyless dry run. `dry-run-output.txt` is its output
  from the run recorded below.
- `live-run.mjs`: the live program. **By default it sends nothing.**
- `agent-key.mjs`: makes a key file and prints only its address (the
  agent's own key; the same command makes the owner's throwaway key).
- `recover-mandate.mjs` (slice p34-7a): keyless recovery of an account's
  mandates from the DelegationManager's logs on two nodes.
  `recover-run2-output.txt` is its output for the second live run's account.
- `story-restore.mjs` (slice p34-7a): the steps of the second story.
- `dry-run-restore.mjs` (slice p34-7a): the keyless dry run of the second
  story, in both orders of each race. `dry-run-restore-output.txt` is its
  output.
- `check-agent-mandate.mjs`: the offline check, registered in the "repo"
  group of `scripts/ci/suites.mjs`, so `npm test` runs it with no network.

## Can the owner do every step without a bundler?

Yes, by reading Kernel v3.3's source and this project's own code, and as
the dry run shows with plain calls from the owner's address:

- **Deploy.** `KernelFactory.createAccount(bytes,bytes32)` is `public
  payable` and callable by anyone (Kernel `src/factory/KernelFactory.sol`
  lines 18 to 29, tag v3.3).
- **Install, uninstall, and the account's `execute`** (which carries
  `disableDelegation`, `enableDelegation` and the final withdrawal). These
  are guarded by `onlyEntryPointOrSelfOrRoot` (Kernel `src/Kernel.sol`
  lines 88 to 103): a caller that is neither the EntryPoint nor the account
  is let through when the root validator is also a hook (module type 4),
  after its `preCheck`. The ECDSA validator declares itself a validator and
  a hook (`src/validator/ECDSAValidator.sol` lines 37 to 39), and its
  `preCheck` requires the caller to be the account's owner (lines 86 to
  94). So the owner's key, and only it, can call `execute` (line 330),
  `installModule` (lines 334 to 390, executor branch 360 to 367) and
  `uninstallModule` (lines 429 to 479) by an ordinary transaction.
- **`disableDelegation`** requires the caller to be the delegator
  (DelegationManager `src/DelegationManager.sol` lines 53 to 56 and 90), so
  the owner sends it through the account's `execute`.
- This project relies on the same path already: the engine's reason 2 in
  `packages/chains-evm/src/kernel-spending.ts` lines 26 to 33, and the
  direct owner revocation of slice p31-3b in `app/src/wallet/sessions.ts`
  lines 2054 to 2081, which ran once for real in phase 30 (an
  `uninstallValidation` by an ordinary transaction from the owner to the
  smart account, block 12370610, status 1).

No step uses a bundler, a paymaster or anything under `.dev-wallet/`.

## The dry run

    node scripts/prototypes/agent-mandate/dry-run.mjs [--node-a URL] [--node-b URL]

It holds no key with funds: the owner's and the agent's keys are made in
memory from fixed labels, and the test USDC and test ETH they would need are
set by state overrides inside the simulation. It reads (`eth_chainId`,
`eth_getBlockByNumber`, `eth_getCode`, `eth_call`, `eth_simulateV1`) from
two public Ethereum Sepolia nodes (by default
`ethereum-sepolia-rpc.publicnode.com` and `eth-sepolia-testnet.api.pocket.network`),
on the same block, and compares them. It exits non-zero if any outcome
differs from what its step expects or the two nodes disagree.

The output in `dry-run-output.txt` is from the run on top of the block it
names in its third line; the offline check pins the encodings to that run.

One trial with a forged signature belongs to a finding on third-party code
that is recorded in the project's private findings file; it is left out of
this published prototype and of its records by the Chairperson's decision
of 2026-12-26. The recorded output is shortened accordingly, and its gas
totals are recomputed for the steps it shows. The published programs also
lack a small mechanism that only that trial used, so they are not byte for
byte the programs that ran: every run of them recorded here was made with
the unpublished version.

What it shows, step by step (all on both nodes, all as expected):

| Step | Who | Outcome |
|---|---|---|
| deploy, fund-usdc, fund-eth | owner | ok |
| sign | owner | nothing sent; the account accepts the signature (`isValidSignature` returns the magic value) |
| refuse-not-installed | agent | refused: `InvalidExecutor()` (the signed mandate moves nothing before the install) |
| install | owner | ok |
| pay-1, pay-2 (0.20 each) | agent | ok |
| refuse-period (0.20) | agent | refused: `ERC20PeriodTransferEnforcer:transfer-amount-exceeded` |
| pay-3 (0.10) | agent | ok (0.50 in the period) |
| pay-4 (0.20, second period) | agent | ok (0.70 in all) |
| refuse-total (0.20) | agent | refused: `ERC20TransferAmountEnforcer:allowance-exceeded` |
| refuse-payee (to the agent's own address) | agent | refused: `AllowedCalldataEnforcer:invalid-calldata` |
| refuse-approve | agent | refused: `ERC20PeriodTransferEnforcer:invalid-method` |
| refuse-batch (two transfers) | agent | refused: `CaveatEnforcer:invalid-call-type` |
| refuse-value (a transfer carrying 1 wei) | agent | refused without data (the token's `transfer` is not payable) |
| refuse-eth (a plain ETH payment) | agent | refused: `ERC20PeriodTransferEnforcer:invalid-execution-length` |
| refuse-other-redeemer (the owner presents the agent's mandate) | owner | refused: `InvalidDelegate()` |
| refuse-sig-zeros (86 zero bytes) | agent | refused: `InvalidSignature()` |
| refuse-sig-other-signer (signed in the account's form by a key that is not the owner's) | agent | refused: `InvalidERC1271Signature()` |
| refuse-sig-other-terms (the owner's real signature on tenfold amounts) | agent | refused: `InvalidERC1271Signature()` |
| disable | owner | ok |
| refuse-disabled | agent | refused: `CannotUseADisabledDelegation()` |
| enable (rule 6: a call from the account undoes a disable) | owner | ok |
| uninstall | owner | ok |
| refuse-uninstalled | agent | refused: `InvalidExecutor()` |
| reinstall (rule 1: the old signature is live again) | owner | ok |
| refuse-expired (after the end time) | agent | refused: `TimestampEnforcer:expired-delegation` |
| final-uninstall, withdraw | owner | ok |

And, simulated only: X1, after the reinstall the same signed mandate pays
again (rule 1); X2, the mandate's signature presented for a second account
of the same owner is refused with `InvalidERC1271Signature()` (the
signature is bound to one account); X3, the forged mandates presented by a
third key that names itself as the delegate (zero bytes, its own
signature, the owner's signature on re-addressed tenfold terms) and
the account's envelope around 65 zero bytes, each refused, with the
account's own `isValidSignature` answer shown beside it.

### Forged signatures

The deployed DelegationManager no longer refuses a delegation whose
signature is empty: commit `155d20c` ("Allow empty signatures") removed
that check for every delegator, so that a Safe's pre-approved hashes work.
For a delegator with code, every signature now goes to the account's
`isValidSignature` (DelegationManager `src/DelegationManager.sol` lines
160 to 180 at `b4b8c41`, identical to `2125bb6`). Every forged signature
therefore meets the account's own check.

A signature of the right length that cannot be recovered (zero bytes, with
or without the account's envelope) is refused by Solady's `ECDSA.recover`
inside the ECDSA validator with `InvalidSignature()` (`0x8baa579f`; read in
Solady 0.1.26, `src/utils/ECDSA.sol` line 43, as vendored by Kernel's
current main branch, not at the Solady commit that tag v3.3 pins). A
well-formed signature by the wrong key, or by the owner over other terms,
gets `0xffffffff` from the validator (`src/validator/ECDSAValidator.sol`
lines 68 to 84) and the manager refuses with `InvalidERC1271Signature()`.

## The live program

    node scripts/prototypes/agent-mandate/live-run.mjs --run-dir DIR [--owner-key FILE] [--agent-key FILE] [--agent-address 0x...]

**By default it sends nothing**: it prints the plan, the addresses that
need test coins and how much (from simulated gas, today's fee and a stated
margin), and simulates every remaining step against the real state of
Ethereum Sepolia on both nodes. It sends a transaction only with
`--step NAME --live`, one named step at a time, in the order of
`story.mjs`; a step out of order is refused and the next one is named.

Its rules:

- Keys come only from the files named by `--owner-key` and `--agent-key`.
  Each must be a regular file (not a link), owned by the user running the
  program, readable by that user only (mode 600), outside the repository
  or directly in its secrets folder (the one git-ignored place for keys,
  whose values the pre-commit secret scan looks for), and hold one line
  (`0x` and 64 hex digits). Each is read once per run of the program and
  never printed, logged or written anywhere. Each step reads only the key
  of the party that acts in it.
- Every step is simulated on both nodes, on the same block, before it is
  signed; a step whose simulation differs from what it expects is not sent.
- A step the chain must refuse is sent with an explicit gas limit, so
  that a node's own estimate cannot stop it before it is sent. It is
  included and reverts; its reason is then shown by replaying the same
  transaction, with its gas limit, on the state before its block.
- **Every gas limit is put to the test before it is used.** The first
  limit tried is 1.5 times the simulated use for a refusal and 1.3 times
  the larger of the node's estimate and the simulated use for a step
  expected to pass. The step is then simulated on both nodes with exactly
  that limit and must end as it expects; if it does not, the limit is
  raised by half and tried again, up to 3,000,000, above which nothing is
  sent. A refusal's limit gets a further quarter on top and one more
  test. The plan looks for its limits by the same rule.
  The reason is in "What the first live pass showed" below: a refusal
  can need several times the gas it finally uses.
- The maximum fee is twice the latest base fee plus the tip (0.1 gwei
  unless `--tip-gwei` says otherwise), and a maximum fee above 50 gwei is
  refused.
- The signed transaction is written to the run folder before it is handed
  to the node. If no receipt comes, the program says the outcome is unknown
  (exit 3); running the same step again hands over the same signed bytes and
  looks for them; nothing new is signed.
- Every receipt is read on both nodes and compared field by field (status,
  block, block hash, gas used, effective gas price, from, to, logs).
- An outcome that is not what the step expected halts the run; a halted
  run refuses every further step.
- The account named in the run folder must be the one the owner and the
  index give, and on chain it must be owned by the run's owner; any chain
  other than Ethereum Sepolia is refused; node A and node B must be
  different hosts; a balance too low or a transaction waiting at the
  sender's nonce that the run did not record is refused before anything is
  signed.
- `--report` reads the run folder and the chain and prints what happened.
- `--step withdraw --abandon --live` ends a run early (for example after a
  missed window or a halt): the owner takes back whatever the mandate
  account holds, out of order, and the run is marked abandoned.

### The run folder

`--run-dir` names a folder that holds the run's state: the addresses, the
signed mandate, every signed transaction and its receipts. **It must be
outside the repository, or git-ignored** (the program refuses a folder
inside the repository that git does not ignore). A signed mandate does not
belong in a public repository: it is a power over the mandate account
whenever the executor is installed on it (rule 1 below, and case X1 of the
dry run), until its end time, and it cannot be taken back once published.
The run folder and its state file are created readable by their owner only.
`.local/` in the repository is git-ignored and suits it; the key files are
not kept in it (they lie outside the repository or directly in its secrets
folder).

### What a live pass needs, in order

All on Ethereum Sepolia, with test coins only.

1. **Keys.** `node scripts/prototypes/agent-mandate/agent-key.mjs --out FILE`
   twice, with FILE outside the repository or directly in its secrets
   folder: once for the agent, once for the throwaway owner. Each prints
   only an address. (Where key files live is governed by
   `docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md`.)
2. **Plan.** `live-run.mjs --owner-key OWNER_FILE --agent-address AGENT`
   (no `--run-dir` needed yet): prints the mandate account's address, every
   step simulated against today's state, and what each address needs.
3. **Funding** (by the CTO, from the project's test funds): the owner
   needs **0.80 test USDC**; the test ETH each of the two needs is what
   the plan prints for the day ("RECOMMENDED": twice every step's gas
   limit at the day's maximum fee, plus the 0.0001 the owner places in
   the mandate account and takes back in `withdraw`). The mandate account
   needs nothing; the owner funds it in the run. On 2026-12-26, at a base
   fee near 0.0005 gwei, the plan recommended about 0.0006 test ETH for
   the owner and 0.0017 for the agent, and 0.001 and 0.002 were sent.
   Run the plan again just before the pass: a higher base fee asks for
   more.
4. **init.** `--run-dir DIR --owner-key OWNER_FILE --agent-address AGENT --step init --live`
   (writes the run folder; sends nothing).
5. **Setup, at any time:** `deploy`, `fund-usdc`, `fund-eth` (owner).
6. **`sign`** (owner; sends nothing; **the clock starts**: the first period
   runs 15 minutes, the end is 45 minutes later).
7. **First period**, each step with at least 120 s of it left:
   `refuse-not-installed` (agent), `install` (owner), `pay-1`, `pay-2`,
   `refuse-period`, `pay-3` (agent).
8. **Second period** (from 912 s after the signing): `pay-4`,
   `refuse-total` (agent).
9. **Before the end** (each with at least 120 s left): `refuse-payee`,
   `refuse-approve`, `refuse-batch`, `refuse-value`, `refuse-eth` (agent),
   `refuse-other-redeemer` (owner), `refuse-sig-zeros`,
   `refuse-sig-other-signer`, `refuse-sig-other-terms` (agent), `disable`
   (owner), `refuse-disabled` (agent), `enable`, `uninstall` (owner),
   `refuse-uninstalled` (agent), `reinstall` (owner).
10. **After the end** (from 12 s after it): `refuse-expired` (agent), then
    `final-uninstall` and `withdraw` (owner).
11. `--report`.

Each step is one command: `--run-dir DIR --owner-key OWNER_FILE --step NAME --live`
for an owner step, `--agent-key AGENT_FILE` for an agent step. The whole
pass takes about an hour, most of it waiting for the periods and the end.

### What it costs

- Test USDC: 0.80 from the owner; 0.70 ends at the mock company, 0.10
  returns to the owner.
- Test ETH: about 1.94 million gas for the owner's 11 transactions and
  about 3.94 million for the agent's 18 published here (from the dry run);
  at today's fee about 0.0006 test ETH for the steps published here.
  0.0001 goes into the mandate account and returns.
- A refusal sent for real costs the gas it uses, because a revert returns
  the gas it did not use, PROVIDED ITS GAS LIMIT IS HIGH ENOUGH FOR ITS OWN
  REASON TO SHOW: about 138,000 to 203,000 gas each. With a limit that is
  too low it runs out of gas instead and costs nearly the whole limit
  (next section). At the dry run's fee (about 0.1 gwei with the tip) a
  typical refusal costs about 0.000014 test ETH.

### What the first live pass showed (2026-12-26)

The first run was halted by the program at its first refusal,
`refuse-not-installed`, and ended with `--step withdraw --abandon`; the
owner took back the 0.80 test USDC and the 0.0001 test ETH.

- Simulated with room to spare (8,000,000 gas), that refusal reverted
  with `InvalidExecutor()` and used 203,216 gas. Sent with a limit of
  304,824 (1.5 times that, the rule then), it was included, reverted
  WITHOUT a reason and used 301,650 gas: it ran out of gas. Nothing moved
  either way.
- Called again without a key on the state before its block, the same
  transaction ran out of gas with every limit tried up to 600,000 and
  reverted with its own reason, using 203,216 gas, from 800,000 on.
- So a redemption that the chain refuses can need several times the gas
  it finally uses, and a simulation without the limit does not show it.
  In the plan made afterwards with tested limits, only this refusal, the
  one before any of the mandate's storage exists, needed a high limit
  (1,285,898 with the margin); every other refusal showed its reason at
  1.5 times its use.
- WHY it needs so much is not established. The numbers fit a gas schedule
  on Ethereum Sepolia in which new storage is charged heavily when it is
  written and the charge is returned when the call reverts (a plain
  transfer of test ETH to a new address used 204,600 gas the same day,
  and the first payment under a mandate simulates at about 981,000 gas
  against about 255,000 for the second); that reading was not checked
  against the network's specification, and the main network may differ.
- What it means for a mandate feature: a payment that would be refused
  is still refused, but an agent that sets its gas limit from a plain
  simulation pays for nearly the whole limit and learns no reason. The
  program now tests every limit by simulation before it signs.

### What the second live pass showed (2026-12-26)

With every gas limit tested first, the second run (a new mandate account,
`--account-index 1`, the same two throwaway keys) went through all
thirty-one steps: thirty transactions and the signing (one of them is the
trial left out of this published prototype, see "The dry run"). Every step
ended as the story expects, every receipt was the same on both nodes, and
every replay on the state before the step's block gave the receipt's
outcome and gas.

- The agent paid 0.70 test USDC to the mock company in four payments, by
  its own transactions, with no prompt. The first payment used 981,006 gas,
  the others 254,928, 254,928 and 265,136.
- Sixteen attempts were sent for real and refused by the chain, each for
  the reason the story names. Each of the fifteen published here used
  between 138,136 and 203,204 gas.
- Only `refuse-not-installed` needed a high limit (1,285,898, for 203,204
  used), as the plan had said.
- The owner's eleven transactions used 1,943,291 gas and the agent's
  eighteen published here 3,935,642. At about 0.1 gwei a gas the run cost
  the owner 0.000195 test ETH.
- Afterwards the mandate account held nothing, its executor was not
  installed, and the enforcers' storage said 0.70 test USDC spent.
- Twice a node did not answer the program's first question, the chain id.
  Nothing had been simulated, signed or sent, and the step was run again.

The record of both runs, with every block, is in
`docs/phases/phase-34.md` (entry p34-16b).

### If a window is missed

The steps of the first period must all run within its 15 minutes; the steps
before the end must run before it. If a window passes, the program says so
and refuses the step; the run cannot show it any more. End it with
`--step withdraw --abandon --live` (the owner takes back what the mandate
account holds) and start a new run folder with a fresh owner key, or the
same owner key and `--account-index 1` (a new mandate account).

## docs/AGENT_MANDATE.md section 7, and how the prototype keeps each rule

1. **The executor is never installed on the main account.** It is installed
   only on a mandate account owned by a throwaway key; `init` refuses an
   account that already has code, and every step checks that the account
   is the one the owner and index give and that the chain names the run's
   owner as its owner. The program cannot tell whether a key file holds a
   key that matters elsewhere: the owner key must be one made by
   `agent-key.mjs` for the run.
2. **Delegations only from the wallet's own template, never for a dApp.**
   The only mandate signed is built by `buildMandate` from `story.mjs`'s
   numbers; the forged mandates are built only to be refused. There is no
   dApp connection.
3. **The mandate account holds the total and no more.** `fund-usdc` moves
   exactly 0.80 test USDC; there is no allowance or top-up. The 0.0001 test
   ETH is a deliberate exception, to show the ETH refusals, and comes back.
4. **The agent makes its own key.** `agent-key.mjs` makes it and prints only
   the address; `init` takes only the agent's address. In this prototype
   both parties run on the same machine, which stands in for the agent's.
5. **x402's onward delegation limited to one use.** Not applicable: this
   slice has no x402 path (see the second slice below).
6. **A mandate account is never connected to a dApp; calls to the
   DelegationManager are refused.** There is no dApp. The `enable` step
   shows, by the owner on purpose, why the rule is needed: a call from the
   account undoes a disable.

## What this does not show

- A main network, a bundler, or any account that is not a throwaway: the
  live passes of 2026-12-26 ran on Ethereum Sepolia only.
- Why a redemption that is refused can need several times the gas it uses
  (see "What the first live pass showed").
- The mandate account derived from a recovery phrase (the design's step 1).
- A delegation passed on by the agent and the DelegationManager's pause
  (simulated in phase 33, not in this story); two transfers inside one
  redemption (phase 33's simulation). The race between an ending and a
  payment is the second story's (slice p34-7a): sent twice for real, and
  both times the ending stood first, so a payment that stands first has
  been seen in simulation only.
- An audit of the deployed code; the CTO's pass p34-4 lists what an auditor
  would look at again, including the change to the manager's own
  signature check.
- Main networks.

## The second story (slice p34-7a)

The first story kept the signed mandate in its run folder from start to
finish. Two things it could not show were left for this slice: whether
the owner can end a mandate from a wallet restored from its recovery
phrase, which holds the owner's key and the account index but no copy of
the signed mandate; and what happens when the owner's ending and the
agent's payment race each other.

### Recovering a mandate from the chain

    node scripts/prototypes/agent-mandate/recover-mandate.mjs --account 0x... [--from-block N]
         [--node-a URL] [--node-b URL] [--page N] [--max-requests N]

It is keyless: it holds no key, signs nothing and sends nothing, makes only
reading calls (`eth_getLogs` was added to the transport's allow-list for
it) to the same two public Ethereum Sepolia nodes as the dry run, and
refuses any other chain.

The DelegationManager publishes the whole delegation, signature included,
in three events: `RedeemedDelegation(address indexed rootDelegator,
address indexed redeemer, Delegation)` for each delegation of a successful
redemption, and `DisabledDelegation` and `EnabledDelegation` (each with the
delegation hash, the delegator and the delegate indexed, and the
delegation) for the delegator's disable and enable. These shapes come from
the reading of `src/interfaces/IDelegationManager.sol` in phase 33 and
slice p34-16a; the source was not read again for this slice. They were
confirmed instead against the chain: the six logs of run 2 match the
topics computed from these signatures, each decodes exactly, and the
DelegationManager's `getDelegationHash` gives the hash computed here on
both nodes.

What it does:

- Asks both nodes for the logs whose root delegator (for a redemption) or
  delegator (for a disable or an enable) is the account.
- Decodes each with a decoder of its own (every offset and length checked
  against the data, every address word checked for stray high bits, at
  most 64 caveats) and encodes the result again with the library's
  encoder; a decoding that does not give back exactly the same bytes is
  refused, and the log is named as not used.
- For each distinct delegation: its hash, computed here and confirmed by
  `getDelegationHash` on both nodes; the delegate, the authority, the salt
  and the signature's form (its bytes are never printed); its terms, read
  against the four enforcers of the prototype; everything it does not
  recognise, said plainly (an unknown enforcer, terms of a wrong length,
  another token, a calldata rule that is not the payee form, a zero end
  time, a missing limit, two caveats of one enforcer, a delegation passed
  on, the "any delegate" address); its history, with blocks, log indexes
  and transactions; and its present state on both nodes (disabled or not,
  spent in all, the period's state, the amount available in the present
  period).
- The account's present state on both nodes: the executor installed or
  not, its owner, its test USDC and test ETH, and whether the
  DelegationManager is paused.
- The two nodes' logs are compared by block hash, transaction hash, log
  index and content. Any difference in a log, a hash or a read is said
  ("THE NODES DIFFER") and the exit code is 1.

**What it cannot show.** Every recovery prints this sentence: a mandate
that was signed and never redeemed, disabled or enabled leaves no trace on
the chain, so "nothing found" never means "no mandate exists". For such a
mandate the only ending is to uninstall the executor, and never to install
it again: installing it again makes every earlier signature live again.

**The scan.** `eth_getLogs` is asked in pages of 2,000 blocks. A refused
range is halved until the node accepts it. A refusal that says the node
does not hold that history is asked again up to six times and then stops
the scan; at most 400 requests are made to one node; a log outside the
blocks asked for, or one the filter does not match, stops the scan
because that node's answers are not trusted. The scan is reported
complete only when both nodes answered every page from the first block to
the last, and the first block is shown to be the account's deployment: it
is found by a search on `eth_getCode` (backwards in doubling steps, then by
halving) and confirmed on both nodes (no code in the block before, code in
the block itself). A node that no longer serves the account's code at old
blocks is named, and then `--from-block` is required; a `--from-block` is
checked the same way (no code in the block before it). Exit codes: 0 the
scan is complete and the nodes agree; 1 refused, or the nodes differ; 2
stopped by an error; 3 the nodes agree on what they answered but the scan
is not complete, or the scan could not start.

`available in the present period` is the period enforcer's own
`getAvailableAmount`, which does not know the end time: after the end it
still shows an amount, which the TimestampEnforcer would refuse. The line
after it says whether the end has passed.

**What the two public nodes did on 2026-12-26.** Node A
(`ethereum-sepolia-rpc.publicnode.com`) refused logs and state older than
about 10,000 blocks ("pruned history unavailable"), and answered
`eth_getCode` 129 to 331 blocks back sometimes with the code and sometimes
with "state not available: historical state ...": it is a pool of servers,
some of which keep the state of only about the last 128 blocks. Hence the
repeated asking. Node B (`eth-sepolia-testnet.api.pocket.network`) served
old state, and its largest accepted log range varied between requests
("server limit 5000", "max 10001 blocks"). Two runs also met a node that
failed one read among many; reads are asked again twice, and a failure is
never taken as an answer. **The consequence:** about 10,000 blocks (about
a day and a half) after a mandate's last event, node A can no longer read
its logs, and a recovery with the default nodes is then incomplete (exit
3). A restored wallet that must find a mandate weeks later needs a node
that keeps the whole history of logs.

**Run 2.** `recover-run2-output.txt` is the recovery of the second live
run's account `0x4E6251A547bac3CC3f7183998e00fAAcC61AdBA7`, read on
2026-12-26 at block 12418762 (exit 0): scanned from block 12418422, found
by the search and confirmed on both nodes; exactly one delegation, its
hash confirmed by `getDelegationHash` on both nodes; delegate
`0x0bE9150C1e3BfDB2094907c1fAE2C48f8D85d6b3`, root authority, salt 1, an
86-byte signature in the account's ERC-1271 form; 0.5 test USDC per 900 s,
0.8 in all, only to the mock company, ending at 1798316652 (passed);
nothing unrecognised; redeemed four times (blocks 12418428, 12418430,
12418432, 12418502), disabled once (12418516), enabled once (12418518);
not disabled now, 0.7 spent; the executor not installed, the owner
`0x815a818355b8E6395Fe141eFbb363b2241a27D8a`, no test USDC or test ETH in
the account. Asked with `--from-block 12400000` the same day, node A no
longer held those blocks' logs and the scan was incomplete (exit 3).

### The steps (story-restore.mjs)

| Step | Folder | Who | What | Expected |
|---|---|---|---|---|
| deploy, fund-usdc | first | owner | a new mandate account; 0.40 test USDC into it | ok |
| sign | first | owner | the first mandate (salt 1); nothing is sent | signed |
| install | first | owner | the DelegationManager as an executor | ok |
| pay-1 (0.10) | first | agent | the mandate is now in the logs | ok |
| race-1 | first | owner and agent | the disable and a payment of 0.05, both signed first, handed over together | one of the two acceptable outcomes below |
| enable-1 | first | owner | the mandate enabled again | ok |
| race-2 | first | owner and agent | the race again, with the tips the other way round | one of the two acceptable outcomes |
| enable-2 | first | owner | the mandate is live when the folder is set aside | ok |
| set-aside | first | nobody | the folder is set aside; nothing is sent | recorded |
| recover-1 | fresh | keyless | recovery from the logs on both nodes | exactly one delegation, live, nothing unrecognised, every disable undone, the executor installed |
| end-disable | fresh | owner | `disableDelegation` of the recovered delegation, named by `--delegation-hash`, through the account's `execute` | ok |
| refuse-disabled (0.10) | first | agent | a payment that fits every limit; waits for end-disable | refused: `CannotUseADisabledDelegation()` |
| sign-second | first | owner | a SECOND mandate (salt 2, the same terms), never redeemed; nothing is sent | signed |
| recover-2 | fresh | keyless | recovery again; waits for sign-second | only the delegation end-disable ended, disabled; the second mandate is not found |
| end-uninstall | fresh | owner | the executor uninstalled | ok |
| refuse-second (0.10) | first | agent | the second mandate, never disabled, presented; waits for end-uninstall | refused: `InvalidExecutor()` |
| withdraw | fresh | owner | what is left back to the owner | ok |

**The numbers** (`NUMBERS` in `story-restore.mjs`): 0.30 test USDC per
900 s, 0.40 in all, only to the mock company, an end 2,700 s after each
signing, salts 1 and 2, no test ETH in the account. The brief proposed
0.20 per period and 0.30 in all, which the races do not fit: pay-1 (0.10)
and two race payments (0.05 each) spend up to 0.20, and refuse-disabled's
0.10 must still fit every limit the mandate names, so that it is refused
for the disable alone; 0.20 + 0.10 = 0.30 fits a period of 0.30 and a
total of 0.40. The owner funds 0.40; 0.10 to 0.20 goes to the mock
company, by the races' outcomes, and 0.20 to 0.30 comes back in
`withdraw`.

**The two folders.** The first folder (`--story restore --step init`)
stands for two things: the owner's records until `set-aside`, and the
agent's own copy of its mandates, which the agent keeps throughout (an
agent's copy is not the owner's to lose). After `set-aside` only the
agent's steps and the second signing run from it. The fresh folder is made
by `--restore --step init` from the owner's key file and `--account-index`
alone: it gets the account's address from them, requires the account to
exist on the chain with the owner as its owner, and never reads the first
folder. Each folder keeps its own `state.json`, its own order and its own
resumption, exactly as in the first story: a transaction is written to the
folder before it is handed over, and running the same step again with
`--live` looks for it and hands the same bytes over again. A recover step
is recorded only when the recovery is complete and the two nodes agree on
it (otherwise nothing is recorded and the step is run again); a complete
and agreeing recovery that is not what the step expects halts the folder.
`end-disable` recovers the delegation from the logs again every time it is
run, and refuses unless `--delegation-hash` names exactly one delegation
found on both nodes, confirmed by the DelegationManager on both, whose
delegator is the account and which is not disabled; once it is signed, the
recovered delegation is kept in the fresh folder as the one it ended (it is
public in the logs anyway, signature included). Where a step of one folder
must wait for a step of the other (`waitsFor`), the chain holds the order:
`refuse-disabled` simulates as a successful payment until `end-disable` is
included, and is therefore not sent; the program says which step it waits
for.

### The race

A race step reads both key files. It simulates on both nodes, on the same
block: the ending alone, the payment alone, the payment after the ending
in one block (which must be refused with `CannotUseADisabledDelegation()`),
and the ending after the payment in one block (which must succeed); a
transaction placed first that does not end as expected stops it too. Each
transaction's gas limit is tested in every way it may stand, and the four
simulations are run again with the final limits. Then both transactions
are signed, **both are written to the run folder before either is handed
over**, and both are handed to node A together. The program waits for both
receipts, reads them on both nodes (comparing the transaction index too),
names the order (an earlier block, or the same block and a lower
transaction index) and replays each transaction on the state before its
block, with the other one first when it stood first in the same block.

Only two outcomes are accepted: the payment first, and then both succeed,
0.05 test USDC more reaches the payee (its receipt holds the transfer) and
the ending's receipt holds its `DisabledDelegation`; or the ending first,
and then the payment is refused with `CannotUseADisabledDelegation()`.
Anything else halts the run. A payment that succeeds after the ending in
chain order would be a real finding, and the program says so in those
words.

`--owner-tip WEI` and `--agent-tip WEI` set each transaction's priority fee,
from 1 wei to a ceiling of 2 gwei. A block builder that orders by the fee
it is paid needs two different tips, not large ones; 2 gwei is twenty
times the program's usual tip of 0.1 gwei, and at the base fee of
2026-12-26 (well under 0.001 gwei) one race transaction costs at most
about 0.0007 test ETH at the ceiling. The maximum fee is twice the base
fee plus the tip, and the usual ceiling of 50 gwei applies. Suggested:
`race-1` with `--owner-tip 1000000000 --agent-tip 100000000` (the ending's
tip higher) and `race-2` the other way round.

**What a race on a public test network can show, and what it cannot.** It
can show, for each race, the order the block builder chose and that the
chain's outcome matched that order, on both nodes. It cannot choose the
order: Ethereum Sepolia's builders need not order by tip, may put the two
transactions in different blocks, or may give the same order both times,
so a pass may show only one of the two orders on the chain (the other is
then shown only by the dry run's simulation). Two samples are not a proof
that every order is handled; the reason a payment after the ending fails
is that the DelegationManager checks `disabledDelegations` in the same
sequential execution, which the dry run and the reading show and the race
only samples. And it says nothing about a main network, where an agent
that watches the public mempool can see the owner's disable and pay first
with a higher tip, or about private order flow. What it does show for a
mandate feature: an ending is not instantaneous, and whatever the agent
gets included before it is paid, within the mandate's limits; the limits,
not the ending, bound that loss.

### The keyless dry run of the second story

    node scripts/prototypes/agent-mandate/dry-run-restore.mjs [--node-a URL] [--node-b URL]

Like the first dry run it holds no funded key (the owner and the agent are
made in memory from fixed labels, with "dry run" in each) and sets the
owner's test USDC by a state override. It places the whole story into
simulated blocks on top of the latest block, twice: race-1 with the
payment first and race-2 with the ending first, then the other way round.
Each race's two transactions share one block in the order named. It
simulates every step on both nodes, compares every call and every log,
checks each race's verdict with the same function the live program uses,
runs each recovery on the simulated logs (with the delegation hash
confirmed by `getDelegationHash` on both nodes), checks that the second
mandate is never found, that the delegation `recover-1` finds is the first
mandate byte for byte (so `end-disable` sends the call simulated), and
that the test USDC left before `withdraw` is what the races' outcomes
leave.

`dry-run-restore-output.txt` is its output from 2026-12-26, on top of block
12418816 (its 32-byte hashes shortened in the file): every outcome as the
story expects in both orders of each race, and the two nodes agreeing on
every call and log.

### The plan

    node scripts/prototypes/agent-mandate/live-run.mjs --story restore [--owner-key OWNER_FILE --agent-address AGENT] [--account-index N]

simulates the whole second story from the real state on both nodes, in
both orders of the races, with the gas limits found by the same rule as
the first story's plan, and prints what each address needs, the larger of
the two orders, with each race's two transactions counted at the tip
ceiling. Recover steps read logs and are shown by the dry run, not here.
With stand-in keys on 2026-12-26 (base fee 320 wei) it recommended about
0.0024 test ETH for the owner and 0.0029 for the agent, and 0.40 test USDC
for the owner. A run folder of the second story is not planned with
`--run-dir`: every step of a run under way simulates itself on both nodes
before it is sent.

### A live pass of the second story, in order

All on Ethereum Sepolia with test coins only; `OWNER_FILE` and `AGENT_FILE`
are the throwaway key files, `MAIN` and `FRESH` two new run folders outside
the repository (or git-ignored), and `N` an account index whose account
has no code yet.

1. Plan: `live-run.mjs --story restore --owner-key OWNER_FILE --agent-address AGENT --account-index N`.
   Fund the owner with 0.40 test USDC and both with the test ETH it
   recommends.
2. `--run-dir MAIN --owner-key OWNER_FILE --agent-address AGENT --story restore --account-index N --step init --live`
3. Owner: `--run-dir MAIN --owner-key OWNER_FILE --step deploy --live`, then `fund-usdc`.
4. Owner: `sign`. **The clock starts**: every step up to and including
   `refuse-disabled` must run before the end, 45 minutes later, with at
   least 120 s left each.
5. Owner: `install`. Agent: `--run-dir MAIN --agent-key AGENT_FILE --step pay-1 --live`.
6. `--run-dir MAIN --owner-key OWNER_FILE --agent-key AGENT_FILE --step race-1 --owner-tip 1000000000 --agent-tip 100000000 --live`
7. Owner: `enable-1`.
8. `--run-dir MAIN --owner-key OWNER_FILE --agent-key AGENT_FILE --step race-2 --owner-tip 100000000 --agent-tip 1000000000 --live`
9. Owner: `enable-2`. Then `--run-dir MAIN --step set-aside --live` (no key).
10. `--run-dir FRESH --owner-key OWNER_FILE --account-index N --restore --step init --live`
11. `--run-dir FRESH --step recover-1 --live` (no key; prints the hash).
12. `--run-dir FRESH --owner-key OWNER_FILE --step end-disable --delegation-hash 0x... --live`
13. Agent: `--run-dir MAIN --agent-key AGENT_FILE --step refuse-disabled --live`
14. Owner: `--run-dir MAIN --owner-key OWNER_FILE --step sign-second --live` (sends nothing; the second mandate's 45 minutes start).
15. `--run-dir FRESH --step recover-2 --live` (no key).
16. `--run-dir FRESH --owner-key OWNER_FILE --step end-uninstall --live`
17. Agent: `--run-dir MAIN --agent-key AGENT_FILE --step refuse-second --live` (before the second mandate's end).
18. `--run-dir FRESH --owner-key OWNER_FILE --step withdraw --live`
19. `--run-dir MAIN --report` and `--run-dir FRESH --report`.

Every step can be run first without `--live`, which simulates it and sends
nothing. If a step reports the outcome unknown (exit 3), run the same step
again with `--live`.

### What the live pass of the second story showed

The CTO ran the second story for real on Ethereum Sepolia on 2026-12-26,
after this slice was committed, with a new mandate account of the
throwaway owner (index 2). All eighteen steps ended as the story expects
and both nodes agreed on every receipt (the record is entry p34-7a of
docs/phases/phase-34.md).

- **The restored wallet.** From a fresh folder that held only the owner's
  key and the account index, the keyless recovery found the one mandate
  the chain had seen, by the hash it was signed with, and the owner ended
  it by that hash; the agent's next payment was refused with
  `CannotUseADisabledDelegation()`.
- **A mandate the chain never saw.** The second mandate, signed and never
  redeemed, was not found by the recovery, and before the uninstall its
  payment simulated as one that would go through: it was live while the
  first one was disabled. Uninstalling the executor ended it; its
  redemption was then refused with `InvalidExecutor()`.
- **The race, twice.** Both times the two transactions were included in
  the same block with the ending before the payment, and the payment was
  refused. In the second race the payment carried ten times the ending's
  priority fee and still stood second. The program starts the ending's
  request to the node a moment before the payment's; whether that decided
  the order was not examined. THE PAYMENT-FIRST ORDER WAS NOT SEEN ON THE
  CHAIN; it is shown by the dry run's simulation only.
- **The gas of a refusal, again.** The redemption after the uninstall
  used 203,216 gas; simulated with limits of 304,824, 457,236 and 685,854
  it reverted without data, with 1,028,781 it showed its own reason, and
  it was sent with 1,285,976. The cause is not established (see "What
  the first live pass showed").
- **One node behind.** The first attempt of the first race stopped before
  anything was signed, because a node answered a simulation with "header
  not found"; the step was run again.

### What the second story does not show

- A recovery that does not rely on public nodes' history (see "What the
  two public nodes did").
- That the block builder honours the tips, or both orders of the race on
  the chain (see "The race"): in the live pass the ending stood first both
  times.
- A mandate signed and never redeemed found by any means: it cannot be;
  the story shows only that recovery does not find it and that the
  uninstall ends it.
- Delegations passed on by the agent (the recovery flags a delegation with
  another authority or another delegator, and goes no further), a main
  network, or a wallet that derives the mandate account from a recovery
  phrase.

## A second slice: Scout buys from the mock shop under the mandate

Not built; what it would need:

1. **The payer.** Scout (`demo/agent-purchase/`) pays today by asking the
   wallet over WalletConnect. Under a mandate it would hold the agent's key
   (made by `agent-key.mjs`) and send the redemption itself, with no phone
   involved: a new payer kind beside the smart account and the regular
   account, behind a run option.
2. **The payment the shop accepts.** Either (a) a direct payment: Scout
   redeems the mandate to transfer the price to the shop's address and
   hands the shop the transaction hash; the shop checks, at the receipt's
   block (as p33-22c does), one `Transfer` of the token from the mandate
   account to itself for the order's amount; or (b) x402's ERC-7710 method,
   which would need rule 5 (the onward delegation to the facilitator
   limited to one use, which x402's specification does not require) and a
   reading of whether x402's reference code at its pinned commit supports
   that method at all (not read).
3. **The shop's payee** equal to the mandate's payee (the mock company),
   prices within 0.50 a period, and an order above the period's limit as a
   trial that must fail at the chain, not in the shop.
4. **Setup** by this folder's owner steps (deploy, fund, sign, install)
   before Scout runs, and the endings after it.
5. **The model brain**, if used, stated with its model, limits and cost
   before any run, as for every run with a model.

## The offline check

    node scripts/prototypes/agent-mandate/check-agent-mandate.mjs

Needs no network (every node is a stand-in function in the process; the
runner's offline guard refuses any other connection) and makes its keys at
run time in a temporary folder. It pins the selectors, the encodings and
the digests to the dry run's recorded values, recomputes the EIP-712 and
Kernel digests by hand, checks the signature's form, runs the live program
through its steps and refusals against stand-in nodes, and checks that no
key or key file's content reaches any output or the run folder.

Since slice p34-7a it also checks the recovery (the event topics, pinned to
the logs of run 2; the decoder and its refusals; what it says about a
delegation's terms; the scan's pages, refusals of a range, refusals for
history and its bound on requests; the deployment search; two nodes that
differ in their logs, block hashes, hashes or reads; an incomplete scan; a
hash the DelegationManager does not confirm) and the second story in the
live program (the fresh folder, the recovery steps, the ending named by
`--delegation-hash`, the race's four simulations, its two acceptable
outcomes, every unacceptable one halting, both signed transactions in the
run folder before either is handed over, and nothing sent without
`--live`). Forty mutations of the slice's own code were each caught by it,
six of them only after checks were added for them. On review the main
session tried forty-nine more, on other lines. Thirteen got through at
first: the race's gas limits and fees, the agent's balance before a race,
an ending of a delegation that another address passed on, a recovery that
could not scan, logs that only one node answered, a `--from-block` whose
block before could not be read, one node given twice, what `recover-2`
compares with, and the second mandate's salt. The steps after the ending
(`sign-second`, `refuse-second`, `end-uninstall` and `withdraw` from the
fresh folder) had no check against stand-in nodes at all. Twenty checks
were added, and forty-eight of the forty-nine are caught since. The one
that is not removes a guard that cannot be reached: `end-disable` refuses
a hash that the DelegationManager does not confirm on both nodes, but
such a hash already counts as a difference between the nodes, which stops
the step one line earlier.

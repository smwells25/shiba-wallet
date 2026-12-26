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
  two live passes of 2026-12-26 ran on Ethereum Sepolia only.
- Why a redemption that is refused can need several times the gas it uses
  (see "What the first live pass showed").
- The mandate account derived from a recovery phrase (the design's step 1).
- A delegation passed on by the agent, the DelegationManager's pause, and
  the race between an ending and a payment in the same block (all simulated
  in phase 33, not in this story); two transfers inside one redemption
  (phase 33's simulation).
- An audit of the deployed code; the CTO's pass p34-4 lists what an auditor
  would look at again, including the change to the manager's own
  signature check.
- Main networks.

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

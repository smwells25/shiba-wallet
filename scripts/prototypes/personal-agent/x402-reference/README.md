# x402's reference facilitator and resource server take a payment from Scout, offline (phase 32, slice p32-5c)

This folder holds what was needed to run x402's own **reference facilitator** and
its **Express resource server**, built unchanged from the pinned commit
60254227619f7a4e9d4462db1d40e31f23f813fa, against the phase 31 demonstration's
agent "Scout", entirely on the development Mac. Everything runs on 127.0.0.1,
inside a macOS sandbox, against this project's stand-in chain, with keys made
during the run. It is item 5 of the phase 32 plan (`docs/phases/phase-32.md`,
Part 2).

What it is:

- x402's reference code, unchanged, verifying and settling Scout's x402 "exact"
  payments (ERC-3009 `transferWithAuthorization`) from the regular account and
  from the smart account, and refusing every negative control with its own
  checks.
- This project's thin wrappers around that code: a facilitator wrapper with a
  key file, one network, a fee cap and a settlement limit; a resource-server
  wrapper with an adapter that maps Scout's catalogue, order and receipt routes
  onto the route that x402 protects; and a stand-in JSON-RPC node.

What it is not:

- Not a run on a test network. No real node, no real token, no real wallet and
  no key of this project was used. The chain is the stand-in chain of
  `demo/agent-purchase/stand-ins/chain.mjs`; its token and its Kernel account
  are models, not the deployed contracts.
- Not a change to Scout, to the shop or to the app. Scout is imported
  read-only. The mock company's shop (`demo/agent-purchase/shop/`) is not used
  at all: the server here is x402's.
- Not part of `npm test`. Only the offline check of this project's own parts
  (`check-x402-reference.mjs`) is registered in `scripts/ci/suites.mjs`; it
  loads none of x402's code.

Because `run.mjs`, `stand-in-node.mjs` and `check-x402-reference.mjs` import
from the removable demonstration, each of them is one `demo:agent-purchase`
marked block, as `scripts/ci/check-removable-modules.mjs` requires. The other
files (`facilitator.mjs`, `server.mjs`, `facilitator-policy.mjs`,
`shop-adapter.mjs`, `sandbox-profile.mjs`, `probe.mjs`) do not import the
demonstration. Removing the demonstration empties the three marked files, and
this folder should then be deleted with it.

## What is here

- `facilitator.mjs`: the facilitator wrapper. It is modelled on x402's
  example `examples/typescript/facilitator/basic/index.ts` and registers x402's
  `ExactEvmScheme` for `eip155:11155111` only, with no ERC-6492 factory. Its
  differences from the example are listed in its header. Run only inside the
  sandbox.
- `facilitator-policy.mjs`: the wrapper's rules, in plain Node. They cover the
  key file, the one network, the chain id at start, the fee cap, the settlement
  limit, the one token function, and the log lines.
- `server.mjs`: the resource-server wrapper. It is modelled on x402's
  `examples/typescript/servers/express/index.ts` and uses x402's Express
  middleware, `x402ResourceServer`, `x402HTTPResourceServer`,
  `HTTPFacilitatorClient` and the server-side `ExactEvmScheme`. Run only inside
  the sandbox.
- `shop-adapter.mjs`: the adapter, in plain Node. It covers the catalogue, the
  orders, the receipts and x402's route configuration.
- `stand-in-node.mjs`: the stand-in Ethereum Sepolia JSON-RPC node over the
  stand-in chain. Its header lists every method it answers and how each
  differs from a real node.
- `sandbox-profile.mjs`: writes one `sandbox-exec` profile per process, with
  named ports.
- `probe.mjs`: proves each profile before anything of x402's runs.
- `run.mjs`: the runner. It exits 0 only when every check held.
- `check-x402-reference.mjs`: the offline check (95 checks), run by
  `npm test`.

## Conditions for running it

- The run folder R of slice p32-5b must exist outside /Users, with x402's
  four packages installed and built in it (`.local/p32/x402-ref/REPEAT.md`,
  steps 1 to 4; that file is git-ignored). The runner installs nothing and
  downloads nothing. It stops if a built package is missing or if express or
  viem is not the version x402 locked (4.22.3 and 2.48.11).
- Ports 4121 (server), 4122 (facilitator), 4123 (stand-in node), 4124 and 4125
  (probe only) must be free. The runner checks this first.
- Node v24.21.0 must be first on PATH.
- No key of this project is read. The runner makes three keys with
  `crypto.randomBytes`: the facilitator's, the regular payer's, and "another
  key" for one control. Only the facilitator's is written to a file: inside R,
  under `R/p32-5c/keys/`, mode 0600, in a folder of mode 0700. The runner
  deletes it at the end and then searches every output of the run for all
  three keys. The smart account is the Kernel account of the public BIP-39 test
  phrase, as in the stand-ins.

## How to repeat

```sh
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
# R prepared as in .local/p32/x402-ref/REPEAT.md, steps 1 to 4
node scripts/prototypes/personal-agent/x402-reference/run.mjs --run-dir "$R"
node scripts/prototypes/personal-agent/x402-reference/check-x402-reference.mjs
```

Each run starts from a clean `R/p32-5c/` (its `app/`, `config/`, `keys/`,
`sandbox/` and `work/` folders are removed and made again). It writes its
output to `R/p32-5c/runs/<n>/`: `run.log`, one log per sandboxed process, the
two profiles, `node-requests.json` and `results.json`. One run takes about
three seconds.

In order, the runner does the following:

1. It checks the built packages and the ports.
2. It copies the wrapper files into `R/p32-5c/app/` and links the built
   packages there. The sandbox cannot read the repository, so the files must
   be copied.
3. It writes the key file and the two configuration files.
4. It starts the stand-in node. The node is this project's code and is not
   sandboxed.
5. It writes the two profiles and proves each one with the probe.
6. It starts the facilitator, waits for its `FACILITATOR READY` line, then
   starts the server and waits for its `SERVER READY` line. It does not sleep
   while waiting.
7. It records `lsof`.
8. It runs Scout as the regular account, then the controls for that account,
   then Scout as the smart account and its controls, then the fee-cap and
   settlement-limit refusals.
9. It stops everything, records `lsof` again, deletes the key file and
   searches all output for the keys.

Each sandboxed process is started as
`/usr/bin/sandbox-exec -f <profile> <node> <file> <config>`. Its environment
is empty apart from PATH, HOME, TMPDIR and LANG, all inside R or the Node
installation. Its working folder is inside R and its output goes to pipes.

## The profiles and their proof

Each process gets its own profile. The file rules are those of p32-5b:

- reads are denied under /Users, /Volumes, /private/tmp, /private/var/folders,
  /private/var/root, /Library/Keychains and /private/var/db, except inside R
  and the Node installation;
- writes are allowed only inside R;
- programs may run only from the Node installation and from R;
- there are no Mach lookups and no Apple events.

The network rules are narrower than p32-5b's `run-local` profile, which named
every port:

```
facilitator: (deny network*)
             (allow network-bind (local ip "localhost:4122"))
             (allow network-inbound (local ip "localhost:4122"))
             (allow network-outbound (remote ip "localhost:4123"))
server:      (deny network*)
             (allow network-bind (local ip "localhost:4121"))
             (allow network-inbound (local ip "localhost:4121"))
             (allow network-outbound (remote ip "localhost:4122"))
```

Neither profile contains `localhost:*`. Before x402's code runs, the probe
runs inside each profile (13 trials each, all as expected in all three runs).
These were the results:

- Reading the worktree's package.json under /private/tmp: EPERM.
- Listing the home folder: EPERM.
- Writing next to R: EPERM.
- DNS lookup of example.com: ENOTFOUND.
- Connecting to the one named peer port: works (the facilitator to 4123, the
  server to 4122).
- Connecting to the other process's port: EPERM.
- Connecting to 5037 (adb): EPERM.
- Connecting to 8081 (Metro): EPERM.
- Connecting to 4124, a port the run does not name: EPERM.
- Connecting to 1.1.1.1:443: EPERM.
- A connection from outside to the probe's own named port is accepted.

Only EPERM counts as the sandbox's refusal; ECONNREFUSED would only mean that
nothing listens.

Two results are recorded rather than required. With one port named, listening
on another port (127.0.0.1:4125) was refused with EPERM. Listening on 0.0.0.0
at the process's own named port was allowed. The second result matters,
because the profile's host can only be "localhost", which matches every
address of this Mac (p32-5b). Both wrappers therefore bind 127.0.0.1
themselves, and the runner records `lsof` while they run. Run 1 showed:

```
node    63848 sean   13u  IPv4  0xfddbfe2d16a66e5      0t0  TCP 127.0.0.1:4123 (LISTEN)
node    63884 sean   15u  IPv4 0x752e66d3fa471231      0t0  TCP 127.0.0.1:4122 (LISTEN)
node    63886 sean   16u  IPv4 0x5184eab38f2eab3d      0t0  TCP 127.0.0.1:4121 (LISTEN)
```

After the stop, `lsof -nP -iTCP:4121 -iTCP:4122 -iTCP:4123 -iTCP:4124
-iTCP:4125 -sTCP:LISTEN` printed nothing and exited with status 1.

## What the runs showed (2026-12-20, Node v24.21.0, macOS 26)

There were three runs from a clean start, and each ended with "RESULT: all 67
checks held". With addresses, hashes, process ids and times masked, the three
outputs are identical. Their full output, without keys, is kept in the
git-ignored `.local/p32/p32-5c/`.

**The regular account.** x402 took the payment. From run 1:

```
[http] POST /orders/ord_0001 with PAYMENT-SIGNATURE -> 200; PAYMENT-RESPONSE {"success":true,"payer":"0x02DE...3296","transaction":"0x6481...78bb","network":"eip155:11155111"}
[facilitator] verify: payer 0x02DE...3296, payee 0x14F1...91b5, amount 250000 base units, signature 65 bytes: valid
[facilitator] signed and sent settlement 1 of at most 2: transferWithAuthorization on 0x1c7D...7238, selector 0xe3ee160e, nonce 0, gas limit 108000, at most 2100000000 wei per gas (worst case 0.0002268 test ETH), transaction 0x6481...78bb
```

The settlement transaction was checked as follows:

- It was sent from the facilitator's key, to the token.
- It used the (v, r, s) overload of `transferWithAuthorization` (selector
  0xe3ee160e), which x402 picks for a 130-hex-digit signature
  (`mechanisms/evm/src/exact/facilitator/eip3009-utils.ts` lines 333-362).
- Its status was 0x1, and it carried exactly one Transfer log, of 250000 from
  the payer to the payee.
- The balances moved by exactly 0.25.

x402 checked the signature without asking the chain: there was no
`isValidSignature` call. For an address without code, x402 recovers the signer
with viem's `recoverAddress` (`mechanisms/evm/src/shared/verifySignature.ts`,
`verifyECDSA`, lines 278-291).

**The smart account.** x402 took the payment. The 86-byte Kernel signature went
through the bytes overload (selector 0xcf092995). The same checks of sender,
log and balances held.

**ERC-1271.** x402 accepted the smart account's ERC-1271 answer. It read the
code with `eth_getCode`, found code, and then called
`isValidSignature(bytes32,bytes)` (selector 0x1626ba7e) on the account by
`eth_call`. It required the answer to start with 0x1626ba7e
(`verifySignature.ts`, `verifyHashSignatureWithCode` and `verifyERC1271`,
lines 257-320). It does not fall back to ECDSA for an address with code. The
stand-in node answered from the stand-in chain's model of Kernel v3.3.

**An undeployed account.** For an account that is not deployed, x402 needs an
ERC-6492-wrapped signature whose factory is on the facilitator's allow list.
Without one, verification answers `eip6492_factory_not_allowed`
(`eip3009.ts` lines 193-210; the constant is in `errors.ts` line 87). Settlement would first deploy the account by the
signer's `sendTransaction` (lines 525-576). The wrapper here allows no factory
and refuses `sendTransaction`. An undeployed account was not tried.

**The negative controls.** Each control was handed in directly with a fresh
order and was refused by x402's own code with HTTP 402. The reason came back in
both PAYMENT-REQUIRED's `error` and the body's `error`, and nothing moved
(balances, transactions and used nonces were all unchanged). Each reason is a
constant in `mechanisms/evm/src/exact/facilitator/errors.ts` and is returned by
`verifyEIP3009` in `eip3009.ts`:

| Control | Regular account | Smart account | Where in eip3009.ts |
|---|---|---|---|
| amount one unit short | `invalid_exact_evm_payload_authorization_value_mismatch` | same | lines 295-304 |
| another payee | `invalid_exact_evm_payload_recipient_mismatch` | same | lines 249-258 |
| expired window | `invalid_exact_evm_payload_authorization_valid_before` | same | lines 260-271 |
| signature by another key | `invalid_exact_evm_signature` | same (Kernel-shaped, the account answered 0xffffffff) | lines 212-244 |
| the high-s twin | `invalid_exact_evm_non_canonical_signature` | not run (see below) | lines 178-187 |
| the same authorization twice | `invalid_exact_evm_nonce_already_used` | same | lines 318-351 |

The high-s twin was not run for the smart account. x402 refuses a high-s
signature only when it is 65 bytes and comes from an address without code
(`verifySignature.ts` lines 78-84). For an account with code the account
decides, so the answer would be the stand-in Kernel model's, not x402's.

The replay was refused by x402's simulation. The token's `eth_call` reverted
with "authorization is used or canceled", and x402 mapped that text with its
regular expressions (`eip3009-utils.ts`, `parseEip3009TransferError`, lines
280-303). The stand-in's revert text is shorter than the real token's: the
real one has a "FiatTokenV2: " prefix. The regular expression matches both.

**What Scout shows.** Scout does not show x402's reason today. When Scout ran
itself with its wallet answering with the high-s twin, x402 refused with
`invalid_exact_evm_non_canonical_signature`, and Scout said "The shop refused:
the shop answered HTTP 402". The cause is that Scout reads only `body.reason`
on an answer that is not 200 (`demo/agent-purchase/agent/body.mjs` lines
175-176 and 414 at commit d0313fe). x402 puts its reason in PAYMENT-REQUIRED's
`error`, in the body's `error`, and, on a failed settlement, in
PAYMENT-RESPONSE's `errorReason`. Scout reads PAYMENT-RESPONSE only on a 200
(lines 426-430).

**The fee cap.** For this control the stand-in node's base fee was raised from
1 to 1.5 gwei. The wrapper refused before signing: "The settlement's
worst-case fee is 0.0003348 test ETH (a gas limit of 108000 at most 3100000000
wei per gas), above the cap of 0.00025 test ETH. Nothing was signed or sent."
x402 reported the failure as `invalid_exact_evm_transaction_failed`, with the
wrapper's sentence as `errorMessage` (`eip3009.ts` lines 623-651). The server
answered 402 with PAYMENT-RESPONSE `success: false` and an empty body
(`http/express/src/index.ts` lines 408-419). Nothing moved, and Scout stopped
with the same sentence as above.

**The settlement limit.** The limit was 2. After the two purchases, a third
valid payment from the smart account was refused before signing: "The
facilitator wrapper has signed 2 settlements, the limit for this run; it signs
no more." The answers were the same as for the fee cap. Nothing moved.

**The JSON-RPC methods** that reached the stand-in node, in every run:

| Method | Times | Asked by |
|---|---|---|
| `eth_chainId` | 1 | the wrapper, at start, before the key is read |
| `eth_getCode` | 21 | x402 (payer and token, every verification) |
| `eth_call` | 15 | x402: `transferWithAuthorization` simulation (6) and `isValidSignature` (9) |
| `eth_estimateGas` | 3 | the wrapper's `writeContract` |
| `eth_getBlockByNumber` | 3 | the wrapper's `writeContract` (base fee) |
| `eth_maxPriorityFeePerGas` | 3 | the wrapper's `writeContract` |
| `eth_getTransactionCount` | 2 | the wrapper's `writeContract` |
| `eth_sendRawTransaction` | 2 | the wrapper's `writeContract` |
| `eth_getTransactionReceipt` | 2 | x402, through viem's `waitForTransactionReceipt` |

The "asked by" column comes from reading the code, not from the wire.
`toFacilitatorEvmSigner` passes the client's functions through unchanged
(`mechanisms/evm/src/signer.ts` lines 238-255). The wrapper's `writeContract`
is the only code here that calls the five methods attributed to it. No method
went unanswered, and no Multicall3 call was made. x402 makes a Multicall3 call
only to diagnose a simulation failure that it cannot map, and the stand-in does
not implement Multicall3.

The facilitator's signer does not offer the optional members
`estimateCallGas`, `getBalance` and `estimateFeesPerGas`, nor does x402's
example. As a result, x402's check that the facilitator is short of gas
(`eip3009-utils.ts`, `facilitatorCannotCoverTransferGas`, lines 399-428)
answers false without asking anything.

## What comes from x402, and what from the adapter

| Answer | Status | Headers | Body |
|---|---|---|---|
| `GET /catalogue` | adapter | adapter | adapter |
| `POST /orders`, a wrong item, quantity, path or member | adapter, 400 | none of x402's | adapter (`reason`) |
| `POST /orders`, Scout's order | x402, 402 | x402: PAYMENT-REQUIRED | adapter, through x402's own `unpaidResponseBody` hook (`order_id`, `state`, `pay_at`) |
| `POST /orders/<id>`, an unknown order (404) or one that is not open (409) | adapter | none of x402's | adapter (`reason`) |
| `POST /orders/<id>`, a payment x402 refuses | x402, 402 | x402: a new PAYMENT-REQUIRED with `error` | x402 (`{ "error": <reason> }`) |
| `POST /orders/<id>`, a payment x402 verifies and settles | x402 holds the adapter's 200 until settlement | x402: PAYMENT-RESPONSE | adapter (`order_id`, `state: "paid"`, `receipt_url`) |
| the same, when settlement fails | x402, 402 | x402: PAYMENT-RESPONSE `success: false` | x402 (`{}`) |
| `GET /orders/<id>/receipt` | adapter | adapter | adapter, built from x402's PAYMENT-RESPONSE, which it read |

The x402 behaviour in the table comes from three places:

- the unpaid-body hook: `core/src/http/x402HTTPResourceServer.ts` lines
  619-623;
- the 402 on a failed verification: the same file, lines 692-705 and
  1369-1377;
- the held response and settlement: `http/express/src/index.ts` lines
  350-430.

The adapter re-implements none of x402's checks and writes none of the three
x402 headers. It reads PAYMENT-RESPONSE only after the answer has been sent,
from Express's `finish` event.

What the adapter hides, and what x402's reference server does not have:

- **Orders.** x402's server has none. The adapter opens an order on every
  unpaid `POST /orders`, so anyone can open orders without paying. They are
  kept in memory.
- **The order a payment is for.** x402's server does not bind a payment to an
  order. Both protected routes carry the same requirement, and x402 compares
  only the payload's `accepted` member with it (deep equality of the core
  fields: `core/src/server/x402ResourceServer.ts` lines 1352-1373 and
  2296-2320). It did not compare the payload's `resource`: Scout's payload
  named `/orders` and was accepted at `/orders/ord_0001`.

  So an unsettled authorization could be handed in at any open order of the
  same price, and would pay that order. In the replay controls, Scout's settled
  header was handed in at a new order, and only the used nonce stopped it.

  Other uses of the payload's `resource` in x402 were not searched for.
- **Receipts.** The receipt is the adapter's, not x402's.

## The stand-in node, method by method

The header of `stand-in-node.mjs` is the full list. In short:

- **Chain id and blocks.** The node answers Sepolia's id. Blocks have made-up
  hashes and a base fee of 1 gwei that the run can change.
- **Code.** `eth_getCode` answers placeholder bytes for the token and for a
  deployed stand-in account, and "0x" for an address without code. These are
  not real bytecode.
- **Calls.** `eth_call` runs the stand-in chain's model of the token and of
  Kernel v3.3's ERC-1271. It answers "0x" for an address the chain does not
  know.
- **Reverts.** A revert is answered as a node answers it: code 3,
  "execution reverted: <reason>", and the ABI encoding of Error(string) as
  data.
- **The (v, r, s) form.** The node rewrites x402's (v, r, s) call into the
  bytes form with r || s || v, which is what the token's internal (v, r, s)
  function does (circlefin/stablecoin-evm at 574b947, `EIP3009.sol` lines
  84-104), and then applies the stand-in chain's rules. The stand-in chain
  knows only the bytes form. The token's public (v, r, s) function itself was
  not read.
- **Fees.** Gas and fee figures are made up: 90,000 gas and a 0.1 gwei tip.
- **Sending.** `eth_sendRawTransaction` decodes the signed EIP-1559
  transaction and checks its chain id, its nonce and the sender's test ETH. It
  includes the transaction at once, under its real hash, from the account that
  signed it. It charges 60,000 gas at the effective price. A reverting
  transaction is still included, as on a real chain.
- **Anything else** gets -32601.

Differences from a real node that matter:

- inclusion is instant and certain;
- there is no mempool, no reorganisation and no replacement;
- `eth_getCode` is not real bytecode;
- the token and the account are models;
- the receipt's logs bloom is empty.

## Decisions, and why

- **Ports 4121 to 4125.** They were free. The p32-5b smoke test used 4021 and
  4022.
- **One profile per process, with named ports.** The brief asked for exactly
  these ports and nothing else. The probe showed that sandbox-exec enforces a
  named port.
- **The wrapper's own `writeContract`.** It signs with viem's local account
  and sends with `eth_sendRawTransaction`, so the fee cap is applied to the
  exact gas limit and maximum fee that get signed. viem's `writeContract`
  works out its own fees, and its transaction preparation may first try
  `eth_fillTransaction` (viem 2.48.11, `prepareTransactionRequest.js` lines
  119-147). The margin is one fifth over the node's estimate, and the maximum
  fee is twice the base fee plus the tip. These figures are this project's
  choice, not x402's.
- **The fee cap and the limit.** The cap is 0.00025 test ETH, against a worst
  case of 0.0002268 at 1 gwei. The limit is 2, which allows the two purchases
  and makes the third payment the limit control.
- **The adapter opens orders in x402's `unpaidResponseBody` hook.** This keeps
  x402's 402 and PAYMENT-REQUIRED unchanged. `POST /orders/<id>` is protected
  with the same requirement, so that the payment Scout builds from the first
  402 matches.
- **The server calls x402's `initialize()` before it listens.** Its ready line
  therefore means that the facilitator's `/supported` was read (it printed
  `[{"x402Version":2,"scheme":"exact","network":"eip155:11155111"}]`).
- **The controls are handed in directly.** Their signatures are made by the
  stand-in wallet, or by another key, over the altered terms, so that each one
  reaches the x402 check it is about. The one control run through Scout shows
  what Scout says.

## What Scout or the shop would have to change (not changed here)

1. **Show x402's reason.** In `demo/agent-purchase/agent/body.mjs` at d0313fe,
   lines 175-176 (`shopReason`) and 414: on a 402 answer to a hand-in, Scout
   should read the `error` member of the decoded PAYMENT-REQUIRED header (or
   the body's `error`). When a PAYMENT-RESPONSE header comes with an answer
   that is not 200, Scout should read its `errorReason`. Scout should then say
   that reason instead of "the shop answered HTTP 402".
2. Nothing else had to change for Scout to pay x402's reference server through
   the adapter. Scout's strict parsers accepted x402's PAYMENT-REQUIRED and
   PAYMENT-RESPONSE as they were.
3. **A shop without the adapter.** Scout needs an `order_id` in the body of
   the first 402, which x402's server does not give. A shop built on x402's
   server needs the same kind of adapter as here.

## What a later real-wallet run on Ethereum Sepolia needs

- **A forwarder of this project's own, outside the sandbox.** It would carry
  the facilitator's JSON-RPC to the Sepolia endpoint. The sandbox allows no
  outside address and no DNS, and the endpoint's key must not enter the
  sandboxed process. The facilitator's profile would then name only the
  forwarder's port.
- **The mock company's key, by file.** It would be passed as `keyFile`, inside
  the run folder, mode 0600, as here (`readKeyFile`). It must never be passed
  in the environment or on the command line, and it must be handled as
  `docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md` says.
- **A fee cap set for Sepolia's real fees.** The cap should be checked against
  the account's balance (a little under 0.005 test ETH). The settlement limit
  should equal the number of purchases planned.
- **On the emulator, the regular account first and then the smart account.**
  Scout would reach the server through the real wallet. The reasons x402 gives
  on refusal would still not be shown by Scout until item 1 above is done.

## What this does not prove

- That anything works on a real network. No real node, no real token contract,
  no real Kernel account, no real wallet and no key of this project was used.
  Every key was made during the run and held nothing outside the stand-ins.
- That the real FiatToken accepts these calls exactly as the stand-in does.
  The stand-in chain's token and Kernel models decided the simulations and
  the settlements. The (v, r, s) rewrite follows the token's internal function,
  but its public function was not read here.
- Anything about x402's Multicall3 diagnosis, ERC-6492 deployment, Permit2,
  the "upto" scheme, extensions, the paywall, or networks other than
  Sepolia's id.
- Anything about the sandbox beyond what the probe tried. "localhost" in a
  profile matches every address of this Mac, so a sandboxed process could
  reach the named port on another interface of this Mac, if anything listened
  there.
- That the facilitator's or the server's answers would be the same under load,
  with a slow node, or with a node that loses answers. Inclusion here was
  instant.
- How a model brain would behave. Scout ran with its scripted brain only.

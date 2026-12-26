# x402's reference facilitator and resource server take payments from Scout (phase 32, slices p32-5c and p32-5d)

This folder runs x402's own **reference facilitator** and its **Express
resource server**, built unchanged from the pinned commit
60254227619f7a4e9d4462db1d40e31f23f813fa, against the phase 31
demonstration's agent "Scout". It is item 5 of the phase 32 plan
(`docs/phases/phase-32.md`, Part 2).

- **Slice p32-5c** ran it entirely offline, with the facilitator wrapper
  holding a throwaway key. Its record is kept at the end of this file
  ("The record of slice p32-5c").
- **Slice p32-5d** (this state) takes the key out of x402's process and
  prepares a run with the real wallet on Ethereum Sepolia:
  - x402's facilitator holds no key. Its signer's `writeContract` only
    forwards the call to this project's **settlement signer**, a separate
    process outside the sandbox that holds the key and applies every policy
    check.
  - x402's facilitator reads the chain only through this project's
    **forwarder**, which passes on a list of read methods to one node and
    refuses everything else.
  - Scout states x402's own reason when x402 refuses a hand-in, quoted as
    the shop's words.
  - A **real mode** (`real-run.mjs`) runs Scout with the real wallet
    against x402's server. It has been run offline only, with the stand-in
    node and the stand-in WalletConnect client and wallet. It has never been
    run against a real node, with a real key or with the real wallet.
  - After the CTO's review of the slice: the signer and the forwarder read
    no request whose Host header is not exactly `127.0.0.1:<port>` or that
    carries an Origin header (a web browser on this Mac); text chosen inside
    the sandbox is never written into a log as it came; every line of a
    sandboxed process is shown and kept behind a prefix it cannot remove;
    a decision of the signer that throws ends all signing; the real mode
    reads the receipt of every order x402 reports paid itself; and a
    WalletConnect pairing link is shown on the console only and never
    written to a file.

Everything x402 runs runs inside a macOS sandbox, on 127.0.0.1. Every key
used so far was made by the runner or the check during the run.

## Processes and trust

```
 the phone (Shiba Wallet)                       this Mac
 ------------------------    --------------------------------------------------------------------
   signs one ERC-3009         real-run.mjs: Scout and the run (this project's code, NOT sandboxed)
   authorisation  <-- WalletConnect relay -->  |  reads the node directly (read methods only)
                                               |  HTTP to 127.0.0.1:4121
                                               v
                              x402 reference resource server       sandbox: accepts on 4121,
                              (x402's Express middleware and        connects to 4122 only
                               this project's adapter)
                                               |  HTTP to 127.0.0.1:4122
                                               v
                              x402 reference facilitator            sandbox: accepts on 4122,
                              (x402's code and this project's       connects to 4126 and 4127 only;
                               wrapper; HOLDS NO KEY)               cannot read the key file or
                                 |                     |            the node-address file
                     JSON-RPC    |                     |  POST /settle
                     127.0.0.1:4126                    127.0.0.1:4127
                                 v                     v
                              forwarder.mjs          signer.mjs
                              (ours; reads only,     (ours; HOLDS THE KEY; one operation;
                               no batches, sizes      every policy check; simulates, then
                               bounded)               the demonstration's settlement submitter
                                 |                    signs and sends)
                                 |  node address read from a file; only its host is printed
                                 v                     |
                              one Ethereum Sepolia node  <-----+
```

Offline, the node is `stand-in-node.mjs` on 127.0.0.1:4123 (plain HTTP), and
the phone is the demonstration's stand-in WalletConnect client and stand-in
wallet.

What each process holds, and what it could and could not do if its code were
hostile:

| Process | Code | Holds | If compromised, it could | It could not |
|---|---|---|---|---|
| The run (`real-run.mjs`, or `run.mjs` offline) | ours, not sandboxed | the node address (it reads the node itself), the WalletConnect session | anything the user can do: it runs as the user and starts the other processes. It is not a boundary. | (nothing is enforced against it) |
| x402's resource server | x402's and the adapter, sandboxed | nothing secret | tell Scout anything: other terms (Scout checks them against the catalogue it read, and the phone shows the card), a false order state, a false receipt; ask the facilitator anything | read the key or the node-address file, reach the node, the signer, the forwarder or any address but 127.0.0.1:4122 |
| x402's facilitator | x402's and the wrapper, sandboxed | nothing secret | ask the signer to settle; ask the forwarder for read methods on its list; lie to the server, for example report a success with a made-up transaction hash (the run then finds that the hash is not one the signer sent, and its own reading of the receipt does not confirm the order); print lines of its choosing (they are shown and kept behind its prefix, below) | read the key or the node-address file; reach the node, the server's port or any outside address; send or sign anything through the forwarder; make the signer do anything outside its policy (below) |
| The forwarder | ours, not sandboxed | the node address | pass on any method | (it is this project's code; it is trusted) |
| The signer | ours, not sandboxed | the company's key | sign anything | (it is this project's code; it is trusted) |

**What a compromised facilitator could make the signer do.** Only what the
signer's policy allows, and the negative controls of part A tried each limit
from inside the facilitator's own sandbox:

- sign and send `transferWithAuthorization` on the one token, in the
  seven-argument (bytes) form, with no appended data, for an authorization
  that pays the run's payee exactly the run's amount, whose simulation from
  the company's account does not revert, and which the token reports unused;
- at most `--max-settlements` times (1 or 2), each with a worst-case fee
  (gas limit times maximum fee per gas, exactly as signed) at most the fee
  cap;
- never the same authorization twice (the signer's ledger, recorded before
  the node is asked), and nothing at all after one outcome is unknown.

So the most a compromised facilitator can cost is the fee cap times the
settlement limit in test ETH, and it can only move tokens that a payer
authorised, to the run's payee, for the run's price. It could settle an
authorization that x402's own verification should have refused, if the
token accepts it (the simulation is the token's own check). It could make the
signer settle a payment at a moment the server did not ask for (for example
a second valid authorization it saw), within the same limits. It could spend
the settlement limit, so that a later honest purchase is refused.

**What a compromised server or facilitator could do to the user's wallet.**
Nothing through these processes: neither holds or can reach the wallet. The
user signs on the phone, and the card shows the token, the amount, the payee
and the window.

### Who can reach the signer and the forwarder

Both listen on 127.0.0.1 only, so only a process on this Mac can reach them.
**Any process of this user on this Mac can still ask the signer and the
forwarder**: nothing tells such a process from x402's facilitator, and it can
send exactly the headers the facilitator sends. What bounds it is what bounds
a compromised facilitator: the signer's policy (the one function, token,
payee and amount, the ledger, the simulation, the fee cap and the settlement
limit, above) and the forwarder's list of read methods. A process of this
user can also read the key file itself, so the signer is no boundary against
it.

The Host and Origin rule (`loopback-policy.mjs`) is there for **web browsers**
on this Mac. A page can send a POST to `http://127.0.0.1:4127/settle` without
asking anyone (a "simple" cross-origin request), and a page on a name its
author controls can point that name at 127.0.0.1 (DNS rebinding) and then
read the forwarder's answers. Before reading a request's body, the signer and
the forwarder refuse, with HTTP 403, one line each and nothing asked of the
node, every request:

- whose Host header is not exactly `127.0.0.1:<its port>` (missing, given
  twice, `localhost`, another port, another name);
- that carries an Origin header (a browser sends one with every
  cross-origin POST).

The honest path passes, as established at source: the wrapper's
`writeContract` calls Node's `fetch`, and viem's HTTP transport calls the
global `fetch` with only Content-Type and the URL's credentials as headers
(viem 2.48.11, `_esm/utils/rpc/http.js` lines 9-39). Node v24.21.0's `fetch`
is undici 7.29.1, whose HTTP/1.1 client writes `host: <hostname>:<port>`
(`lib/dispatcher/client.js`, `kHostHeader`; `lib/dispatcher/client-h1.js`,
`writeH1`), and which adds no Origin header, because in Node the request's
origin is undefined unless `setGlobalOrigin` was called
(`lib/web/fetch/util.js`, `appendRequestOriginHeader` and
`EnvironmentSettingsObjectBase`; read in the copy built into Node,
`internal/deps/undici/undici`). Node's `fetch` was also seen to send
`host: 127.0.0.1:<port>` and no Origin to a test listener. Node's own HTTP
server answers an HTTP/1.1 request without a Host header with 400 before
either process sees it; an HTTP/1.0 request without one reaches the rule and
is refused.

### Lines that carry text chosen inside the sandbox

- The forwarder prints a method name, and repeats it in a refusal, only when
  it is 1 to 64 letters, digits and underscores; otherwise it writes the
  fixed phrase "a method whose name is not printed"
  (`forwarder-policy.mjs`, `printableMethod`).
- The signer quotes a path, a function name or an address a caller chose with
  JSON's rules (`JSON.stringify`), so a line break or a quotation mark in it
  cannot end the line or the quotation.
- **Every line of a sandboxed process** (x402's facilitator and server, the
  probes, the compromised-facilitator stand-in) is shown on the console, in
  `run.log` and in the process's own log behind the prefix
  `[sandboxed <name>] `, which the runner adds to each line it reads from the
  process's stdout and stderr, after splitting on line feeds and writing every
  control and invisible character (the set the demonstration refuses in a
  task) as `[U+XXXX]` (`processes.mjs`, `createKit`). A sandboxed process
  cannot remove the prefix, start a line without it, or move the cursor back
  over it. This project's own processes (the signer, the forwarder) print
  without a prefix; their lines begin with `[signer]` or `[forwarder]`.
- The real mode's check of what the signer sent reads the signer's own
  output only (`real-run.mjs`, `transactionsSentBySigner`, which refuses a
  sandboxed process's output). A forged `[signer] SENT ...` line printed by a
  process in the facilitator's profile is shown as
  `[sandboxed client-...] [signer] SENT ...` and is not counted.

## What is x402's code, and what is ours

| File | Whose | Runs where | Imports the demonstration |
|---|---|---|---|
| x402's four packages (`@x402/core`, `@x402/evm`, `@x402/express`, `@x402/extensions`), viem 2.48.11 and express 4.22.3 | x402's, built in the run folder of p32-5b, never a dependency of this repository | inside the sandboxes only | no |
| `facilitator.mjs`, `facilitator-policy.mjs` | ours: the facilitator wrapper and its rules. It holds no key; `writeContract` forwards to the signer (`signerRequest`, `readSignerAnswer`) | inside the facilitator's sandbox | no |
| `server.mjs`, `shop-adapter.mjs` | ours: the resource-server wrapper and the adapter for Scout's routes | inside the server's sandbox | no |
| `probe.mjs`, `sandbox-client.mjs` | ours: the probe of each profile; a stand-in for a compromised facilitator (it also sends browser-shaped requests with node:http, and prints forged lines) | inside a sandbox | no |
| `sandbox-profile.mjs`, `processes.mjs` | ours: the profiles (with `denyRead` for the key file and the node-address file); starting and stopping the chain of processes | the run | no |
| `forwarder.mjs`, `forwarder-policy.mjs` | ours: the forwarder | outside the sandbox | `forwarder.mjs` yes |
| `loopback-policy.mjs` | ours: the Host and Origin rule of the signer and the forwarder | outside the sandbox | no |
| `signer.mjs`, `signer-policy.mjs` | ours: the settlement signer | outside the sandbox | yes |
| `outside-shop.mjs` | ours: x402's server as the demonstration's run sees a shop | the run | yes |
| `real-options.mjs`, `real-run.mjs` | ours: the real mode | the run | yes |
| `run.mjs` | ours: the offline runner | the run | yes |
| `stand-in-node.mjs` | ours: the stand-in Sepolia node | the offline run | yes |
| `check-x402-reference.mjs`, `check-x402-chain.mjs` | ours: the offline checks in `npm test`; neither loads x402's code, viem, Express or WalletConnect's library | `npm test` | yes |

Every file that imports the demonstration is one `demo:agent-purchase`
marked block, as `scripts/ci/check-removable-modules.mjs` requires. Removing
the demonstration empties them, and this folder should then be deleted with
it.

From the demonstration, the signer reuses the settlement submitter
unchanged (`demo/agent-purchase/shop/settlement-submitter.mjs`): its key-file
checks (`checkCompanyKeyFile`), the chain check, the node's gas estimate plus
25 per cent, the fees of the engine's `suggestFees` (twice the base fee plus
the tip, `packages/chains-evm/src/rpc.ts` lines 536-549), the fee cap applied
to that worst case, the balance check, the settlement limit, and its rule
after an outcome that is not known (`stoppedBecause`: every later
submission is refused). The signer adds before it: asking the node which
chain it serves before the key file is read (the submitter reads the key
first), the strict reading of the request, the ledger, the simulation from
the company's account and the token's `authorizationState`.

### The signer's one operation

`POST /settle` with exactly the members x402 hands `writeContract`
(`mechanisms/evm/src/exact/facilitator/eip3009-utils.ts` lines 440-454 at
x402's commit), less the ABI: `address`, `functionName`, `args` and
`dataSuffix`. x402 uses the nine-argument (v, r, s) form for a 65-byte
signature and the seven-argument bytes form otherwise (the same file, lines
335-361). The signer sends the bytes form in both cases, writing a (v, r, s)
signature as r || s || v, which is what the token's own (v, r, s) function
builds (circlefin/stablecoin-evm at 574b947, `EIP3009.sol` lines 84-104). The
demonstration's company settled the bytes form on Ethereum Sepolia for a
smart account (phase 31) and for a regular account (pass p32-3c). Each
decision is one line of the signer's output; no line holds the key.

When the submitter cannot tell whether the node received a transaction, the
signer answers `{ ok: true, outcome: "unknown", transaction }`, so that x402
looks for that transaction; the submitter then refuses everything after it.

The signer decides one request at a time, in the order they came
(`signer-policy.mjs`, `createDecisionQueue`). If a decision ever throws (no
rule is meant to), the signer prints one line, answers that request as
refused with "the signer failed while deciding; nothing more is signed in this
process", and refuses every later request the same way without deciding it:
a failed state like the submitter's after an unknown outcome. Before p32-5d's
review a throw left the queue rejected, and every later request went without
an answer.

### The forwarder's list

| Method | Why the facilitator needs it |
|---|---|
| `eth_chainId` | the wrapper asks once at start and does not start unless the node reports Ethereum Sepolia |
| `eth_getCode` | x402's verification asks whether the payer has code (viem's `getCode`, `actions/public/getCode.js` line 28) |
| `eth_call` | x402 reads the token, asks a smart account's `isValidSignature`, and simulates the transfer (`eip3009-utils.ts` lines 57-200) |
| `eth_getTransactionReceipt` | x402's wait for the settlement (viem's `waitForTransactionReceipt.js` lines 76 and 125; x402 passes its time limit in `mechanisms/evm/src/signer.ts` lines 238-255) |
| `eth_blockNumber` | the same wait polls the block number (`waitForTransactionReceipt.js` line 83; `getBlockNumber.js` line 32) |
| `eth_getTransactionByHash` | the same wait, to notice a replacement (`waitForTransactionReceipt.js` line 115; `getTransaction.js` line 34) |
| `eth_getBlockByNumber` | the same wait reads a block with its transactions (`waitForTransactionReceipt.js` lines 148-150; `getBlock.js` line 40) |

The viem paths are under viem 2.48.11's `_esm/` folder as x402 locked it.
`eth_sendRawTransaction`, `eth_sendTransaction`, every signing method and
every method not on the list are refused. Batches are refused: x402's
facilitator sends none, because viem batches only when its HTTP transport is
given `batch` (`clients/transports/http.js` lines 12 and 44), which
`facilitator.mjs` does not give, and none was seen in any run. A request is
at most 64 KiB, an answer at most 8 MiB, and at most 5000 requests are passed
on in one run. A request passed on is rebuilt with `jsonrpc`, `id`, `method`
and `params` only. A node's error text is passed back with the node's address
taken out. Each request is one line, `[forwarder] <method>: <outcome> (<n>)`,
without parameters, and with the method's name only when it is 1 to 64
letters, digits and underscores.

The fee-related methods of p32-5c (`eth_estimateGas`, `eth_getBlockByNumber`
for the base fee, `eth_maxPriorityFeePerGas`, `eth_getTransactionCount`,
`eth_sendRawTransaction`) were the wrapper's own. They are now asked by the
signer, directly of the node, and are not on the forwarder's list.

### Scout's reading of a refused hand-in

Before p32-5d, Scout said only "The shop refused: the shop answered HTTP 402"
when x402 refused, because it read only the body's `reason`. Now
(`demo/agent-purchase/agent/body.mjs`, `handInRefusalReason` and
`shopWords`):

- the body's `reason`, when it is a string, is used first, with only its
  control and invisible characters written as `[U+XXXX]` (no cut, no
  quotation, no other words; since p32-5d's review, so that an outside shop
  cannot put line breaks or hidden text into the refusal). The
  demonstration's own shop always sends one when it refuses a hand-in
  (`shop/shop.mjs`, the body `{ error: "refused", reason }`), and none of its
  reasons holds such a character (its source has none, and none of the 129
  refusals, 97 distinct, that its nine check suites drew from it held one),
  so its refusals read exactly as before. That shop sends PAYMENT-REQUIRED only with
  its offer at the start of an order, whose `error` is "PAYMENT-SIGNATURE
  header is required"; Scout does not read that answer as a refusal.
- Otherwise Scout reads, strictly and only as words to show: PAYMENT-REQUIRED's
  `error` on a 402; PAYMENT-RESPONSE's `errorReason` and `errorMessage` when
  the status is not 200 and `success` is not true; the body's `error` when it
  is a string not already shown. A header that is not base64 of a JSON object
  is named as unreadable.
- Each piece has its control and invisible characters written as `[U+XXXX]`,
  is cut to 200 characters (with "(cut; N characters in all)"), is quoted
  with JSON's rules, and the sentence says they are "the shop's own words for
  the reason, quoted as data". The order stops whatever they say, and the
  refusal's `next_step` is the program's own ("none: the purchase has
  ended").

From run 1, Scout with its wallet answering with the high-s twin of a good
signature:

```
The shop refused: the shop answered HTTP 402. The shop's own words for the reason, quoted as data: PAYMENT-REQUIRED "error" "invalid_exact_evm_non_canonical_signature"
```

and a settlement the signer refused for the fee cap (x402 then answers 402
with PAYMENT-RESPONSE `success: false`):

```
The shop refused: the shop answered HTTP 402. The shop's own words for the reason, quoted as data: PAYMENT-RESPONSE "errorReason" "invalid_exact_evm_transaction_failed"; PAYMENT-RESPONSE "errorMessage" "The settlement signer did not settle (refused): The company did not submit the settlement: its worst-case fee is 0.00034875 test ETH (a gas limit of 112500 at most 3100000000 wei per gas), above the c" (cut; 251 characters in all)
```

The 200 answer with `success: false` in PAYMENT-RESPONSE is handled as before
(unchanged in this slice).

### How the real-wallet run reaches x402's server

`real-run.mjs` calls the demonstration's `runWithWalletConnect`
(`demo/agent-purchase/walletconnect-run.mjs`) with a new option,
`outsideShop`, and Path 2 only. With it the run makes no shop and no
settlement submitter of its own: Scout buys at x402's server, and the run
reads an order through `outside-shop.mjs`, which asks the adapter's
`GET /orders/<id>` (what x402's middleware answered, read and never
decided). The run's bounded wait for a settlement x402 broadcast but did not
see included (x402's `settlement_pending`) is the demonstration's own; its
lookup is this run's: one `eth_getTransactionReceipt` through the run's
read-only node connection and the engine's `verifyX402SettlementReceipt`.
x402's server is never told of a late inclusion, so no receipt is issued for
it. The same lookup and checks (`outside-shop.mjs`, `confirmPaid`, sharing
`readAndCheck` with the settlement_pending path) run at the end of the real
mode for every order x402 reported paid, so x402's PAYMENT-RESPONSE is not
believed alone: the receipt must show success, be sent by the company's
account, call the token, hold the token's Transfer of exactly the amount from
the payer to the payee, be the receipt of the transaction x402 named, and the
token must report the authorization as used; with `--account`, the order's
authorization must be that account's. The run prints the result as its own
finding (`[run] This run's own reading: ...`), counts it as a check, and ends
non-zero when it does not hold.

Since phase 33, slice p33-22e, `readAndCheck` reads the token's
`authorizationState` as of the receipt's own block, never at `latest`, with
the rules of the demonstration's shop (slice p33-22c): no read while the
node reports an older newest block; a receipt that names no block is not
found yet; a state unused at that block is still not payment; a read that
cannot be made is never a refusal and never kept as one. A look after
`settlement_pending` tries once and leaves the order settling, included in
its block, so the run's wait keeps asking; `confirmPaid` tries 16 times,
2 seconds apart (`STATE_READ_WAIT`), then says the payment is not
established and its check fails. Offline checks only; not run against a
real node.

Every existing option of the demonstration keeps its behaviour; the
option is refused together with `createSettlement`, the wallet trials and
Path 1.

## How to run it offline

```sh
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
# R prepared as in .local/p32/x402-ref/REPEAT.md, steps 1 to 4 (git-ignored)
node scripts/prototypes/personal-agent/x402-reference/run.mjs --run-dir "$R"
node scripts/prototypes/personal-agent/x402-reference/check-x402-reference.mjs
node scripts/prototypes/personal-agent/x402-reference/check-x402-chain.mjs
```

Ports 4121 (server), 4122 (facilitator), 4123 (stand-in node), 4124 and 4125
(probe only), 4126 (forwarder) and 4127 (signer) must be free; the runner
checks. It installs and downloads nothing, and stops if a built package is
missing or express or viem is not the version x402 locked. A run takes about
40 seconds and writes to `R/p32-5d/runs/<n>/`.

The runner makes every key with `crypto.randomBytes`: the company's, one
payer key for each part, "another key" and a stranger's key for the
controls. The company's key and the node-address file are written to
`R/p32-5d/secrets/` (a folder of mode 0700, files of mode 0600), which every
sandbox profile denies by name (`denyRead`, proved by the probe). The
runner deletes that folder at the end and then searches every file it wrote
for every key. The signer, as it stops, searches the same folders for its
key in any letter case.

In order:

1. **The signer's start-up controls.** The signer is started alone four
   times and must not start: a node reporting chain `0x1` (with a key path
   that does not exist, so a "no file" sentence would show the key file was
   opened: it does not appear), a key file that is a link, one of mode 644,
   one holding another account's key. The real mode's own run also refuses
   to start for a node of another chain, before any process is started.
2. **Part A**: the chain of processes, started in order (forwarder, signer,
   the probe in each profile, x402's facilitator, x402's server, `lsof`),
   then p32-5c's flows through it: Scout as the regular account; x402's six
   refusals, each also as Scout states it; Scout refused for a high-s
   signature; the fee cap; Scout as the smart account; x402's refusals for
   it; the settlement limit; then `sandbox-client.mjs`, started inside the
   facilitator's own profile, asks the signer and the forwarder for what
   they must refuse, then sends what a web browser would send (a Host header
   of `localhost` or of another name, an Origin header, `Origin: null`), a
   method name with a line break and an escape sequence, and a path with a
   quotation mark, and prints forged `[signer] SENT ...` lines on its stdout
   and stderr (one behind a carriage return, and a line behind a
   right-to-left override).
3. **Part C**: the stand-in node carries out a broadcast and drops its
   answer. The signer reports the outcome as unknown and hands the hash
   back; x402 finds the transaction and Scout is paid; the next purchase is
   refused by the submitter's rule.
4. **Part B**: the real mode's own code (`runRealMode`) with the stand-in
   WalletConnect client and wallet, the regular account and then the smart
   account.
5. **Part D**: the real mode again, with the node hiding receipts until x402
   has answered `settlement_pending`. The run's bounded wait finds the
   transaction and the engine's receipt checks hold; the run ends "paid after
   Scout stopped" with exit code 1, as the demonstration counts it.
6. **Part E**, the negative control of the run's own reading: the real mode
   again; once x402's server has reported the order paid, the stand-in node
   answers the receipt with its Transfer paying another payee. Scout has
   finished the purchase on x402's word, but the run's own reading says
   "does not pay the order: The settlement transaction ... holds no Transfer
   of exactly the amount, of the token, from the payer to the payee.", that
   one check of the real mode fails (its `CHECK FAIL` line inside part E is
   expected), and the run ends with exit code 1.
7. Everything stops; `lsof` shows nothing listening; the secrets folder is
   deleted and every output searched for the keys, and for `wc:` followed by
   a pairing topic (any 64 hex digits, and each link the stand-in
   WalletConnect client gave): the real mode's pairing lines go to the
   console only, and `run.log` holds one line per link saying so.

### The profiles

The file rules are p32-5b's (reads denied under /Users, /Volumes,
/private/tmp, /private/var/folders and the keychains, except the run folder
and Node; writes only in the run folder; programs only from Node and the run
folder; no Mach lookups). Since p32-5d each profile also denies, after every
allow line, reading the key file and the node-address file, by the path given
and by where it really lies.

```
facilitator: (deny network*)
             (allow network-bind (local ip "localhost:4122"))
             (allow network-inbound (local ip "localhost:4122"))
             (allow network-outbound (remote ip "localhost:4126"))
             (allow network-outbound (remote ip "localhost:4127"))
server:      (deny network*)
             (allow network-bind (local ip "localhost:4121"))
             (allow network-inbound (local ip "localhost:4121"))
             (allow network-outbound (remote ip "localhost:4122"))
```

Before x402's code runs, the probe runs inside each profile, 17 trials, all
as expected in every start of every run: reading a file in the run folder
works; reading the worktree's package.json, listing the home folder, writing
next to the run folder, reading the key file and reading the node-address
file are refused with EPERM; a DNS lookup fails (ENOTFOUND); the named peer
ports connect (the facilitator: 4126 and 4127; the server: 4122); the other
process's ports, 5037 (adb), 8081 (Metro), 4123 (the stand-in node, never
named in a profile), 4124 and 1.1.1.1:443 are refused with EPERM; a
connection from outside to the probe's named port is accepted. Recorded, not
required: listening on the unnamed 4125 is refused; listening on 0.0.0.0 at
the named port is allowed, so every wrapper binds 127.0.0.1 itself and
`lsof` is recorded while the chain is up:

```
node    46935 sean   14u  IPv4 ...  0t0  TCP 127.0.0.1:4126 (LISTEN)
node    46936 sean   16u  IPv4 ...  0t0  TCP 127.0.0.1:4127 (LISTEN)
node    46946 sean   15u  IPv4 ...  0t0  TCP 127.0.0.1:4122 (LISTEN)
node    46974 sean   16u  IPv4 ...  0t0  TCP 127.0.0.1:4121 (LISTEN)
```

## What the offline runs showed (slice p32-5d)

See "The runs of slice p32-5d" below for the counts. In short, every check
held in three runs from a clean start, and the outputs are the same once
addresses, hashes, process ids and times are masked:

- the regular and the smart account paid; each settlement was one
  transaction from the company's key, held by the signer, in the bytes form,
  with one Transfer of 0.25 to the payee. x402 handed the signer the (v, r,
  s) form for the regular account and the bytes form for the smart account;
- x402's own simulation still used the (v, r, s) form for the regular
  account (the stand-in node rewrote it), and x402 asked the smart account's
  `isValidSignature`;
- x402's six refusals for the regular account and five for the smart account
  came from x402's code, with the signer never asked, and Scout's
  `handInRefusalReason` states each one;
- the fee cap and the settlement limit are now the signer's refusals; x402
  reports them as `invalid_exact_evm_transaction_failed` with the signer's
  sentence as `errorMessage`, and Scout states both;
- from inside the facilitator's sandbox, the signer refused another
  function, another token, appended data, another payee, another amount,
  eight arguments, a member it does not take, a body that is not JSON, the
  regular purchase's settled authorization again, a third settlement (a
  fresh, valid authorization), and a GET; nothing was signed or sent;
- from inside the facilitator's sandbox, the forwarder refused
  `eth_sendRawTransaction`, `eth_sendTransaction`, `eth_sign`,
  `personal_sign`, `eth_getBalance`, `debug_traceTransaction`, a batch, a
  request above 64 KiB and params that are not a list; only the positive
  control (`eth_chainId`) reached the node;
- from inside the facilitator's sandbox, the signer refused with 403 a Host
  header of `localhost:4127` and of `attacker.example:4127`, an Origin header
  and `Origin: null`, and the forwarder a Host header of another name and an
  Origin header; nothing reached the node and each printed one line per
  refusal. A method name with a line break was refused with the fixed phrase
  in the forwarder's line and answer; a path with a quotation mark appears in
  the signer's line as `"/settle\"INJECTED-..."`;
- the forged lines appear in `run.log` and in the stand-in's own log only as
  `[sandboxed client-header-and-text-controls] [signer] SENT ...`,
  `... [U+000D][signer] SENT ...[U+001B][2K` and `... [U+202E]INJECTED-...`,
  and the forged hashes are not among those the signer sent;
- in part B the run's own reading confirmed the order x402 reported paid, for
  the regular and the smart account; in part E it did not, and the run ended
  with exit code 1;
- the methods the forwarder passed on for x402 in part A were `eth_chainId`
  (1, and 1 for the positive control), `eth_getCode` (21), `eth_call` (15)
  and `eth_getTransactionReceipt` (2); in part D, waiting for a receipt the
  node hid, also `eth_blockNumber` (24), `eth_getTransactionByHash` (2) and
  `eth_getBlockByNumber` (2). No method was asked that the list does not hold.

## The real mode

```sh
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
node scripts/prototypes/personal-agent/x402-reference/real-run.mjs \
  --run-dir <the p32-5b run folder, outside /Users> \
  --node-url-file <a file of one line: the Sepolia node's https address> \
  --company-key-file <the mock company's key file, mode 600, outside the repository or in its secrets folder> \
  --company-address <the mock company's account> \
  --token <the test USDC token> \
  --payee <the payee> \
  --payer regular \
  --wc-project-id app \
  [--account <the regular account's address>] [--fee-cap <test ETH>] [--max-settlements 1|2] \
  --dry-run
```

Without `--dry-run`, then with `--payer smart` for the smart account. The
key file and the node-address file must be handled as
`docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md` says; this slice opened
neither. `--run-dir` is an option this slice added to the brief's list,
because the built packages must be found.

The dry run checks every option, prints the banner and stops. It reads x402's
package.json files to see that the packages are built, reads the node-address
file (and prints only its host), and looks at the key file's place, kind,
owner and permissions without reading it. It contacts nothing, starts no
process and loads none of x402's code nor WalletConnect's library
(`check-x402-chain.mjs` runs it in a child process that records every module
it loads and every connection it opens).

With placeholder files (a node address under `example.invalid` and a key file
holding no key) and placeholder addresses, on 2026-12-21, the dry run printed
(the run folder shortened to `<R>`), and exited with 0:

```
THIS RUN USES THE REAL WALLET, A REAL TEST NETWORK (Ethereum Sepolia) AND x402's REFERENCE FACILITATOR AND SERVER.
  - x402's packages: the build of x402 commit 60254227619f7a4e9d4462db1d40e31f23f813fa in <R> (slice p32-5b); their code runs only inside macOS sandboxes, on this Mac.
  - The node: sepolia-node.example.invalid (only the host is shown). This run reads it directly, and x402's facilitator reads it only through this project's forwarder on 127.0.0.1:4126, which passes reads on and refuses sending and signing.
  - The company's key is read by this project's settlement signer alone (127.0.0.1:4127, not sandboxed), and only after the node has said it serves Ethereum Sepolia. It is never printed; only the account 0x1111111111111111111111111111111111111111 is shown. x402's facilitator holds no key and cannot read the key file.
  - THIS RUN SENDS A REAL TRANSACTION on Ethereum Sepolia from the company's account 0x1111111111111111111111111111111111111111, if the wallet signs and x402 verifies the payment: at most 2 settlement(s), each with a worst-case fee of at most 0.002 test ETH, paid by the company in test ETH.
  - Scout buys one Squeaky Bone for 250000 base units of the token 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238, paid to 0x2222222222222222222222222222222222222222, from the user's REGULAR account, through x402's exact scheme (an ERC-3009 authorisation the wallet signs).
    On the phone, connect as the regular account ("Regular account (EOA)"); Scout accepts the connection only if the node reports no contract code at it.
    If x402 broadcasts the settlement but does not see it included in its wait, x402's server answers Scout with a refusal (settlement_pending); this run then keeps looking for that transaction by its hash, at most until the authorisation's window has closed, and says how the order ended. Nothing is signed or sent while it looks.
  - It connects to WalletConnect's relay over the internet (the app's built-in project id, read from app/src/wallet/walletconnect.ts; the project id is not printed), and asks Shiba Wallet on the phone for one signature.
  - When it ends it stops every process it started, shows that nothing listens on 127.0.0.1:4121, 4122, 4126 or 4127, and has the signer report whether its key appears in any file the run wrote.

Dry run: built package @x402/core 2.34.0 at <R>/src/typescript/packages/core (its package.json read; none of its code loaded).
Dry run: built package @x402/evm 2.34.0 at <R>/src/typescript/packages/mechanisms/evm (its package.json read; none of its code loaded).
Dry run: built package @x402/express 2.34.0 at <R>/src/typescript/packages/http/express (its package.json read; none of its code loaded).
Dry run: built package @x402/extensions 2.34.0 at <R>/src/typescript/packages/extensions (its package.json read; none of its code loaded).
Dry run: express 4.22.3 at <R>/src/typescript/node_modules/.pnpm/express@4.22.3/node_modules/express; viem 2.48.11 at <R>/src/typescript/node_modules/.pnpm/viem@2.48.11_…/node_modules/viem (its package.json read; none of its code loaded).
Dry run: the options are complete. The key file's place, kind, owner and permissions were checked; its content was not read. Nothing was contacted, no process was started, and no third-party code was loaded.
```

What the real mode does after the banner, in order: it asks the node which
chain it serves and reads the token's facts; starts the forwarder, the
signer (which asks the node for the chain before it reads the key), the
probe in each profile, x402's facilitator and x402's server, and shows
`lsof`; pairs with the phone and runs Scout for one Path 2 purchase; stops
everything; and checks that nothing listens, that the signer found its key
in no file the run wrote, that every transaction x402 named for an order is
one the signer reported sending, and, for every order x402 reported paid,
that its own reading of the receipt confirms it. Its output goes to
`<run dir>/p32-5d-real/runs/<n>/`. The pairing lines (the `wc:` link and what
to do on the phone) are printed on the console only; `run.log` gets one line
saying a link was shown and is not kept.

**Lines of the real mode that no offline run executed:**

- in `real-run.mjs`, `main` after the dry-run branch: the Ctrl-C handler,
  the output folder under `<run dir>/p32-5d-real/`, and `createClient`, which
  loads WalletConnect's library and connects to its relay;
- in `runRealMode`: the defaults the offline runner overrides (the output
  folder, the time limits of `REAL_TIMEOUTS`: 60 seconds for x402's receipt
  wait, 240 for the wrapper's wait for the signer, 330 for the server's wait
  for the facilitator; the probe's canary; the notice and receipt note); the
  branches for a token whose facts cannot be read or that cannot be used for
  Path 2, for packages not built, and for a chain that fails to start after
  the chain check;
- every connection over https: the run's read-only node, the signer's read
  and sending connections, and the forwarder's `fetch` to the node;
- everything that depends on the real chain: the real token's and the real
  Kernel account's answers, real fees and gas estimates, real block times
  and x402's wait for a real receipt;
- the profiles' `denyRead` lines for files that lie under /Users (offline,
  the files lay under /private/tmp; reads under /Users are denied anyway);
- the demonstration's run with the real WalletConnect client: the pairing,
  the phone's sheets and the session's end;
- `main`'s own `showPairingLink` (`pairingDisplay` with `print` and
  `runLog.write`); offline, the runner calls `pairingDisplay` with its own
  console and log, and `check-x402-chain.mjs` checks `main`'s line by its
  text.

## What the device pass should see, and what would be a finding

It should see, for the regular account and then the smart account:

- the banner, then "The node serves Ethereum Sepolia.", the four READY lines
  (forwarder, signer with the company's account and its test ETH, x402's
  facilitator saying it holds no key, x402's server), two probes with
  "PROBE DONE 17/17", and `lsof` with exactly 127.0.0.1:4121, 4122, 4126 and
  4127;
- the phone's "Sign typed data" sheet with the ERC-3009 card, for the
  regular account with one "Signing account" row; then the signer's lines
  "request 1: transferWithAuthorization in the (v, r, s) form from x402"
  (regular) or "in the bytes form" (smart), the submitter's "Signed
  settlement transaction" with its fee figures, and "SENT request 1";
- Scout reading the receipt, one Sepolia transaction from the company's
  account to the token whose one Transfer moves 0.25 test USDC from the
  payer to the payee; the run's line "[run] This run's own reading: x402
  reported order ord_0001 paid, and this run's own reading confirms it"; and
  at the end every check line PASS, nothing listening, and the key scan
  "appears in none";
- no `wc:` link in `run.log` or any other file of the run's folder.

Each of these would be a finding: any method refused by the forwarder in an
honest run (the list would be incomplete); a REFUSED line of the signer in an
honest run, a request refused for its Host or Origin header above all (the
honest path's headers would not be what Node's `fetch` was found to send);
the run's own reading not confirming an order x402 reported paid; any transaction not sent by the signer; x402 answering
`settlement_pending` within the 60-second wait (the wait may be too short for
Sepolia); a refusal sentence of Scout that is not x402's reason; an `lsof`
line on another address or port; a key-scan line other than "appears in
none"; the forwarder or the signer printing the node's address; or any
difference between the phone's card and the order (token, amount, payee,
window).

## What this does not prove

- That anything works on a real network. No real node, no real key, no
  real wallet and no emulator was used in this slice. Every key was made
  during a run or a check, and held only stand-in value. The real token's
  and the real Kernel account's answers, real fees and real inclusion times
  were not seen.
- That x402's PAYMENT-RESPONSE is true at the moment Scout acts on it. Scout
  reads x402's receipt and ends the purchase on x402's word; the run reads
  the receipt itself only at its end (one lookup per paid order), so a
  purchase x402 reported falsely is found then, not prevented. Offline the
  run's reading was shown to catch a receipt whose Transfer pays another
  payee (part E), and the check catches a reverted receipt, another sender,
  another transaction's receipt and no receipt; it has not read a real
  Sepolia receipt. Without `--account`, the payer is the one in the order's
  authorization as the adapter (in the sandbox) reports it.
- That the signer never sends after x402 gave up. If the wrapper's wait for
  the signer (240 seconds in the real mode) runs out while the signer is
  still working, x402 reports a failure while the signer may still send. The
  signer's own lines are then the record of what was sent.
- That the forwarder's list is complete for every path of x402's code. It
  holds what was found by reading x402 and viem for the EIP-3009 path and
  what the runs asked; other paths (ERC-6492 deployment, Permit2, the
  Multicall3 diagnosis) would be refused.
- Anything about the sandbox beyond the probe's trials. "localhost" in a
  profile matches every address of this Mac.
- That nothing else on this Mac can ask the signer or the forwarder. The
  Host and Origin rule stops what a web browser sends; any process of this
  user can still ask both, within the signer's policy and the forwarder's
  list. Browser behaviour itself was not tried: no browser was used, and the
  rule was exercised with hand-made requests.
- One request at a time under real load: `check-x402-chain.mjs` sends two
  requests at once (two authorizations with a limit of 1; the same
  authorization twice) and the queue held, but nothing heavier was tried, and
  the signer's failed state after a throwing decision was tested on the
  queue itself (`createDecisionQueue`), not by making the running signer
  throw.
- How a model brain would behave. Scout ran with its scripted brain only; the
  shop's words reach a brain quoted and bounded, but no skilful hostile text
  was tried.

## The runs of slice p32-5d

Three runs of `run.mjs` from a clean start (the run folder's `p32-5d/`
removed first), on 2026-12-21, Node v24.21.0, macOS 26, after the six
corrections of the CTO's review, each ended with "RESULT: all 139 checks
held" and exit code 0, in about 40 seconds. (Before the review the runs had
122 checks; the copies of those runs were replaced by these.) Once
addresses, hashes, process ids, the pairing link and times are masked, the
three outputs are the same except for the order in which the
compromised-facilitator stand-in's stdout and stderr lines arrive (two
streams, read as they come) and the spacing of one `lsof` column. Their full
output, without keys and with the pairing links masked in the console copy,
is kept in the git-ignored `.local/p32/p32-5d/`.

The runs' own checks include, in each of the six starts of the chain (A, C,
B-regular, B-smart, D, E), the probe's 17 trials in each profile, `lsof`
while the chain is up and after it stops, and the signer's key scan; and, at
the end, that nothing listens on 4121 to 4127, that the secrets folder was
deleted, that no key appears in any of the run's files, and that no file of
the run holds `wc:` followed by a pairing topic. Part E's one `CHECK FAIL`
line, inside the real mode's own run, is the expected result of that
negative control; the runner's own check of it passes.

The stand-in node answered these methods in a whole run (the forwarder, the
signer and the run itself; offline, x402's methods are those passed on by the
forwarder): `eth_chainId` 40, `eth_getBalance` 14, `eth_getCode` 41,
`eth_call` 64, `eth_estimateGas` 8, `eth_getBlockByNumber` 10,
`eth_maxPriorityFeePerGas` 8, `eth_getTransactionCount` 8,
`eth_sendRawTransaction` 7, `eth_getTransactionReceipt` 15,
`eth_blockNumber` 24, `eth_getTransactionByHash` 2. No method went
unanswered and no Multicall3 call was made.

The offline checks of this folder in `npm test`: `check-x402-reference.mjs`
(95 checks) and `check-x402-chain.mjs` (227 checks).

Each of the review's corrections was mutation-tested: 31 changes, each
undoing one part of a correction, were applied one at a time and every one
was caught (27 by `check-x402-chain.mjs` or `check-agent-body.mjs`, 4 that
only a run can show by `run.mjs`), with every file restored byte for byte.

## The record of slice p32-5c

What follows is the record of slice p32-5c (commit 46c2d83), kept as it was
written. It describes p32-5c's code: there the facilitator wrapper held a
throwaway key in `R/p32-5c/keys/`, signed with viem's local account and sent
the settlement itself, with its own fee cap and settlement limit
(`createSettlementGuard`, `readKeyFile`); the facilitator's profile named the
stand-in node's port 4123. Slice p32-5d replaced all of that with the signer
and the forwarder described above, and the facts about x402's code are
unchanged. The two sections "What Scout or the shop would have to change"
and "What a later real-wallet run on Ethereum Sepolia needs" were done in
p32-5d.

### What the runs showed (2026-12-20, Node v24.21.0, macOS 26)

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

### What comes from x402, and what from the adapter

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

### The stand-in node, method by method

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

### Decisions, and why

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

### What Scout or the shop would have to change (not changed here)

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

### What a later real-wallet run on Ethereum Sepolia needs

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

### What this does not prove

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

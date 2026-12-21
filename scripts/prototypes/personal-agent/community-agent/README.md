# The community agent as a second agent (phase 32, slice p32-6e)

This folder makes the Personal Agent Protocol's community agent
(descope/poppy-agent, at the commit phase 30 pinned,
91b685682f37190755e04694a8317497c130fefa) buy from the phase 31
demonstration's mock company on **Path 1**, as a second agent beside Scout.
It is item 6 of the phase 32 plan (`docs/phases/phase-32.md`, Part 2).

Everything runs on this Mac, offline: the stand-in chain, the stand-in
wallet (the Kernel v3.3 smart account of the public BIP-39 test phrase,
exactly as Scout's offline Path 1 runs use it) and the demonstration's shop,
unchanged. Nothing is installed or downloaded, no outside host is contacted,
and no key of this project is used.

## What is the community agent's code and what is ours

**The community agent's code** is the clone in the git-ignored
`.local/p30/third-party/poppy-agent` of the main checkout. It is never
edited, never copied into the repository and never made a dependency. The
driver loads two of its source files by absolute path, `src/agent.ts` and
`src/operations.ts`, and Node 24 strips their types as it loads them; these
import, in turn, `session.ts`, `discovery.ts`, `http.ts`, `resources.ts`,
`jose.ts`, `session-jwt.ts`, `store.ts`, `errors.ts` and, for their
constants only, `account.ts`, `conversations.ts`, `tasks.ts`, `oauth.ts`,
`metadata.ts`, `challenge.ts`, `operator.ts`, `skills.ts` and `dpop.ts`.
The agent does all of the protocol work of the run: it reads the discovery
document and the OpenAPI description, checks that every address it is asked
to reach is one the company lists, opens the Session, signs a Session token
for every request, writes `Poppy-Version` and `Poppy-Extensions`, and parses
the operation out of the shop's 403.

**Ours** is everything in this folder:

| File | What it does | Where it runs |
|---|---|---|
| `run.mjs` | The runner: the clone check, the stand-in world, the profile, the probe, the driver, Scout's run for the comparison, the 43 checks, the stop. | Outside the sandbox |
| `bridge.mjs` | The **wallet interface**: the one way the wrapper gets an approval signature or a payment. It refuses, before the wallet is asked, every request that is not local, that does not match the run's statement of what it buys, or that goes past its bounds (see "The wallet interface" below). Then it turns the shop's 403 into the wallet requests with the engine's Personal Agent Protocol module (`buildWalletRequests`), asks the wallet through Scout's wallet seam, and writes what goes back to the shop with the module's `handBack` (the `Poppy-Approval` header with this project's three `shibawallet.*` members, built by `encodePoppyApproval`, or the JSON body with the transaction). It is served on 127.0.0.1 as `POST /approve` and `POST /pay`. | Outside the sandbox |
| `driver.mjs` | Loads the agent from the clone and drives it through the purchase and the negative controls; prints `EVENT {...}` lines. | Inside the sandbox |
| `shim.mjs` | The fetch shim handed to the agent (below). | Inside the sandbox |
| `documents.mjs` | The discovery document and the OpenAPI description the shim serves. | Both |
| `profile.mjs` | Writes the sandbox profile and reads its network lines back. | Outside |
| `probe.mjs` | Proves the profile, in the same run, before the agent's code runs. | Inside the sandbox |
| `compare.mjs` | The pinned commit, the clone check, and the byte-for-byte comparison with Scout. | Outside |
| `check-community-agent.mjs` | The offline check registered in `scripts/ci/suites.mjs` (repo group); it tests our wrapper **without** the clone. | `npm test` |

`bridge.mjs`, `run.mjs` and `check-community-agent.mjs` depend on the
removable demonstration and are wrapped in `demo:agent-purchase` blocks
(`scripts/ci/check-removable-modules.mjs`); the other files import nothing
from it. `bridge.mjs` also imports the Host and Origin rule of slice p32-5d,
`../x402-reference/loopback-policy.mjs`, unchanged; that file is not part of
the removable demonstration (it imports nothing from it), so the import
needs no marker of its own, and a removal of `x402-reference/` would have to
move the rule first.

## The wallet interface: what it refuses before the wallet is asked

The process that hands the interface its work is the sandboxed one, which
holds third-party code and can reach the interface's port directly with any
"shop answer" it likes. So the interface trusts nothing it is handed. It
asks the wallet only when every one of these holds, in this order:

1. **Only local, only this project's processes.** The request carries
   exactly one Host header, exactly `127.0.0.1:<its port>`, and no Origin
   header. This is slice p32-5d's rule (`loopbackRefusal`), decided on the
   headers alone. The body of a refused request is thrown away without
   being looked at, and the 403 is sent once that body has arrived or
   after 300 ms, whichever comes first (slice p32-6f: answering at once
   and closing made the operating system reset the connection when the
   body arrived afterwards, so that a caller now and then lost its 403).
   A web page on this Mac could otherwise send a
   cross-origin POST to the port, or reach it through a name of its own
   that resolves to 127.0.0.1, and with the real wallet that would raise a
   signing card on the user's phone. Node's own fetch sends
   `Host: 127.0.0.1:<port>` and no Origin; the run shows that the driver's
   requests from inside the sandbox pass. A request without any Host
   header never reaches the rule: Node's HTTP server itself answers it 400.
2. **An operation the engine can read.** The answer must be a 403
   `approval_required` that the engine's strict parser
   (`parsePersonalAgentApprovalRequired`) reads, on the run's chain.
3. **The operation is what the run buys.** The runner states what it buys
   from its own catalogue and world, not from anything the agent says: one
   Squeaky Bone, from "Shiba Supply Co." / "Bark & Mortar", 250000 units
   (0.25 test USDC), in the stand-in chain's token, to the shop's payee.
   The interface compares exactly what Scout's body compares between an
   offer and the catalogue before it asks the wallet
   (`demo/agent-purchase/agent/body.mjs`, `startPurchase`): the amount, the
   item and the quantity, the token, the payee, and the company and the
   shop. The chain is compared by the parser. Scout's check is written
   inline in `startPurchase` over the catalogue it read, so it cannot be
   called from here; `purchaseMismatch` in `bridge.mjs` makes the same
   comparisons, in the same order.
4. **A payment only for an operation approved here.** The wallet must have
   approved that very operation (its id and revision) through this
   interface, and it must not have been paid through it. An operation is
   approved at most once.
5. **The bounds.** At most one approval and one payment for one scenario
   name, and at most as many approvals and payments in all as the run needs
   (eight). The scenario name is chosen by the sandboxed process, so the
   bound per scenario only tidies a well-behaved run; the bound in all is
   the limit that holds against a loop in the sandbox.

A refusal of points 2 to 5 is answered 200 with
`{ ok: false, refusal: "The wallet was not asked: ..." }`; a refusal of
point 1 is answered 403. In neither case is the wallet asked, and nothing is
recorded for the comparison.

## Why a fetch shim and not a TLS layer

The agent accepts only https (`src/http.ts:15`) and refuses a private host
such as 127.0.0.1 unless `allowPrivateAddresses` is set (`src/http.ts:64-68`,
`src/agent.ts:106`). The validator of slice p32-6b used an outside TLS layer
for the same problem. Here the agent takes an injected `fetch`
(`src/agent.ts:105`, `src/discovery.ts:878`), so the shim does the job with
less:

- The agent keeps its private-host guard on (`allowPrivateAddresses` is not
  set) and sees only `https://shiba-supply.example`, a name under the
  reserved `.example` domain. The shim maps that name, and no other, to the
  shop's `http://127.0.0.1:<port>`.
- No TLS key or certificate is made, and no certificate store is changed.
- The agent can reach nothing else: the driver replaces the global `fetch`
  with one that throws before it imports any of the agent's code, so the
  agent's fallback to the global `fetch` fails (shown by the "unwrapped"
  scenario), and the sandbox allows no other connection anyway.

The shim refuses a `Request` object, a URL it cannot read, any protocol
other than https, credentials in the URL, any port, and any name not in its
table; at construction it refuses a name that is not lower case under
`.example` and a target that is not exactly `http://127.0.0.1:<port>`. It
forwards the method, the headers and the body unchanged, with
`redirect: 'manual'`, and records each request.

What the shim does not reproduce is TLS itself: certificate checks, ALPN
and anything else a real https connection would add. The agent's code above
`fetch` cannot tell the difference.

**The discovery documents are served truthfully.** The shop has no
`/.well-known/poppy.json` and no OpenAPI description, so the shim serves
both (`documents.mjs`), to GET only: protocol version 1.0, the
organization's domain equal to the name it is served at (the agent checks
this, `src/discovery.ts:785-797`), the Operations extension at version 3,
and the OpenAPI description of the shop's six routes with the server
`https://shiba-supply.example`. They list nothing the shop does not do: no
issuer, no agent endpoint, no web flow. The shop answers the agent's
request for the protected-resource metadata with its own 404, and the agent
reads a 404 there as "no issuer" (`src/discovery.ts:616-660`). The second
name, `no-operations.shiba-supply.example`, serves the same documents
without the extension, for one negative control. **The shop needed no
change.**

## The processes and the profile

- **The runner** (`run.mjs`, not sandboxed) holds, in its own process: the
  stand-in world (chain, wallet, the shop on 127.0.0.1) with a clock that
  stands still at the start time; the wallet interface on 127.0.0.1; a
  decoy listener on 127.0.0.1 that the profile does not name; and later
  Scout's own stand-in world. Every port is picked by the system.
- **The probe** and then **the driver** (with the agent inside it) run as
  `/usr/bin/sandbox-exec -f <run folder>/agent.sb <node> <run folder>/code/<file>`,
  with an environment of `PATH`, `HOME` and `TMPDIR` inside the run folder
  and `LANG`. The runner copies `driver.mjs`, `shim.mjs` and `probe.mjs`
  into the run folder, because the sandbox cannot read the checkout. Every
  line they print is kept behind a `[sandboxed <name>]` prefix with control
  characters made visible. Both are stopped by their own child handles.

The profile (`profile.mjs`, written per run as `agent.sb`):

- **Reads.** Denied for the trees `/Users`, `/Volumes`, `/private/tmp`,
  `/private/var/folders`, `/private/var/root`, `/Library/Keychains` and
  `/private/var/db`. Allowed again only for Node's own folder, the run
  folder and the clone (plus the metadata of their parent folders, which
  module resolution needs). A final line denies the main checkout's
  `.dev-wallet/` after every allow line.
- **Writes.** Denied everywhere except the run folder and `/dev/null`,
  `/dev/tty` and `/dev/dtracehelper`.
- **Programs.** No program may be started except from Node's folder and
  the run folder (so no shell).
  `mach-lookup` and `appleevent-send` are denied.
- **Network.** `(deny network*)`, then
  `(allow network-outbound (remote ip "localhost:<port>"))` for exactly two
  ports, the shop's and the wallet interface's. There is no line that
  allows listening or inbound connections.

The probe runs 17 trials inside the profile and must see each one as
expected:

- reading the run folder and the clone's `package.json` works;
- reading this checkout's and the main checkout's `package.json` fails;
- a stat of the main checkout's `.dev-wallet` fails (a stat only: nothing
  in it is read or listed);
- listing the home folder fails;
- writing in the run folder works, and writing into the clone or the
  checkout fails;
- starting `/bin/sh` fails;
- a DNS lookup of example.com, an https request to example.com and a
  connection to 1.1.1.1:443 fail;
- connecting to the two named ports works, and connecting to the decoy's
  port fails;
- listening on 127.0.0.1 fails.

The probe runs before the agent's code, in the same run, against the same
profile file.

## The scenarios

The driver runs fifteen scenarios through the agent. The **purchase** is:
discover; open an anonymous Session; read the catalogue; `POST /orders`
(the agent declares `Poppy-Extensions: "operations";v="3"` itself, because
both sides list the extension, `src/session.ts:91-105`); read the operation
from the 403 `approval_required` with the agent's own `operationFromResponse`;
ask the wallet interface for the approval; repeat `POST /orders` with the
same body and the `Poppy-Approval` header built by the engine; ask the
wallet interface for the payment; hand in `{ "transaction": ... }` at
`POST /orders/<id>`; read the receipt; send the same approval once more.

The **negative controls**. Each must end in a refusal, and the table says
whose. The rule is that a control ends where the first party able to
refuse it stands. What the transport or the sandboxed process can change
before the wallet is asked is refused by the wallet interface, and the
wallet is asked nothing. What only the wallet itself can get wrong, and
what the agent sends to the shop, is refused by the shop, which verifies
every approval and payment against its own record.

| Scenario | What changes | Ends at |
|---|---|---|
| `own-approval` | The agent's own approval call: `session.fetch(..., { approval })` with `ops.userApproval(operation, { inputType: 'tap' })`, as the agent's API intends. | the shop (the wallet is not involved) |
| `both-approvals` | Our engine-built header and the agent's approval option together. | the shop (the agent replaces our header) |
| `transport-alters-amount` | The transport alters the amount in the operation's terms (0.249999 in place of 0.25) before the wallet interface sees it. | the wallet interface (point 3); nothing goes to the shop |
| `wallet-signs-other-payee` | The stand-in wallet signs the typed data with another payee in place of the shop's (its `signOtherTerms` behaviour, set by the runner for this request only). | the shop (only the wallet erred; the interface handed it the right terms) |
| `approval-at-order-path` | A good approval, sent to `POST /orders/<id>` instead of the repeated `POST /orders`. | the shop |
| `wallet-pays-other-payee` | A good approval, then the stand-in wallet sends the transfer to another payee (its `payOtherCalls` behaviour). | the shop (only the wallet erred) |
| `over-bound` | One approval (asked of the wallet), the same operation again, then a second operation in the same scenario. | the wallet interface (points 4 and 5) |
| `interface-other-payee` | Straight from the sandbox to the wallet interface, without the shop: the last operation with another payee. | the wallet interface (point 3) |
| `interface-larger-amount` | The same, with 0.50 in place of 0.25. | the wallet interface (point 3) |
| `total-bound` | A new, matching operation once the eight asks of the run are used up. | the wallet interface (point 5) |
| `not-local` | From the sandbox with `node:http`, as a web page would send them: `Host: localhost:<port>`, `Host: rebind.example:<port>`, an Origin header, `Origin: null`. | the wallet interface (point 1), 403 |
| `no-declaration` | An agent that lists no extensions, so it declares none. | the shop, before an order is started |
| `not-listed` | An agent that lists the extension, at a name whose discovery document does not. | the shop, before an order is started |
| `unwrapped` | The agent without the wrapper: plain http, then https to 127.0.0.1, then the global fetch. | the agent itself, or the disabled global fetch |

## How to repeat the run

From a checkout whose engine is built (`npm run build` at the root), with
the clone at the pinned commit and clean:

```
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
node scripts/prototypes/personal-agent/community-agent/run.mjs --run-dir <a folder outside /Users> [--out <folder>] [--clone <folder>]
```

The run folder is emptied and made again; it must lie outside `/Users`,
because the profile denies that tree. `--out` defaults to `<run dir>/out`.
`--clone` defaults to `.local/p30/third-party/poppy-agent` in the main
checkout, found through `git rev-parse --git-common-dir`. The run stops
before anything starts if the clone is not at the pinned commit or if
`git status --porcelain --ignored` prints anything there.

The record holds `run.log`, `checks.json`, `events.json`,
`comparison.json`, `documents.json`, `agent.sb`, `probe.log` and
`driver.log`. It holds no key: the only key made in the run is the agent's
own ES256 Session-token key, made with `crypto.subtle` inside the sandbox
and never written. The run takes about two seconds.

The offline check runs with `npm test` or alone:

```
node scripts/prototypes/personal-agent/community-agent/check-community-agent.mjs
```

## What the run showed (2026-12-21)

`RESULT: PASS (43 of 43 checks held)`, three times in a row, in the
worktree of the slice. The probe passed 17 of 17. Thirty-two requests from
the agent crossed the shim. The wallet interface read 14 requests from the
driver and refused 4 more by the Host and Origin rule; it asked the wallet
for exactly eight approvals and payments, which is its bound in all.

- **The purchase.** Discovery found version 1.0, no issuer and the
  Operations extension at version 3. `POST /orders` carried
  `Poppy-Version: 1.0`, `Poppy-Extensions: "operations";v="3"` and a
  Session token, and the shop answered 403 `approval_required` with the
  operation. The agent's own parse of the operation keeps five members, and
  they give back the shop's body byte for byte. The repeated `POST /orders`
  with the engine-built header was answered 200 `approved`, the payment was
  answered 200 `paid`, and the receipt says 0.25 test USDC for one Squeaky
  Bone, paid by the stand-in account to the shop's payee. The same approval
  sent again after the payment was answered 200 with "The approval of
  operation ord_0001 was accepted earlier, and nothing was done again. The
  order is now receipt issued."
- **The comparison with Scout.** Scout bought the same order (one Squeaky
  Bone, Path 1) on a second stand-in world whose clock stands at the same
  second. What the wallet was asked was the same byte for byte:
  `eth_signTypedData_v4` with 1,282 bytes of parameters (the account and the
  typed data) and `wallet_sendCalls` with 340 bytes (the calls). The
  `Poppy-Approval` header the shop received was also identical in the two
  runs, because the stand-in wallet's signature is deterministic. The run
  fails if any of the three differs.
- **The controls**, in the shop's own words:
  - `own-approval`: 422, "Poppy-Approval has no shibawallet.sig_kind
    member." The header the agent sent was `operation_id="ord_0002",
    revision="r1", approver="user", approved_at=..., input_type="tap"`.
  - `both-approvals`: 422, the same words. The agent wrote its own header
    over ours (`src/session.ts:405-406` sets the header, replacing the
    caller's).
  - `wallet-signs-other-payee`: 422, "The approval signature does not
    verify for 0xB67b…9a42 (erc1271: isValidSignature returned
    0xffffffff)."
  - `approval-at-order-path`: 400, "The approval is not taken at
    /orders/ord_0006: repeat the request that returned the operation (POST
    /orders with the same body) with the Poppy-Approval header, as the
    Operations extension says. Order ord_0006 is unchanged."
  - `wallet-pays-other-payee`: 422, "The transaction holds no Transfer of
    exactly the amount, of the token, from the payer to the payee."
  - `no-declaration` and `not-listed`: 403 `extension_required`, extension
    `operations`, "Path 1 needs the Operations extension, version 3:
    declare it with the header Poppy-Extensions: "operations";v="3". The
    shop returns the terms to approve only to a request that declares it,
    and takes an approval in no other way. No order was started."
  - `unwrapped`: the agent itself refused "protocol_error: website must use
    https" and "protocol_error: poppy.json host 127.0.0.1 is a private
    address"; the global fetch was off. No request reached the shop.
- **The controls of the wallet interface**, in its own words. In each, the
  wallet was asked nothing (the run checks the wallet's own log of
  requests):
  - `transport-alters-amount`: "The wallet was not asked: The operation does
    not match what this run buys (it asks 249999 where this run buys for
    250000, in the token's smallest unit)." Nothing went to the shop, and
    ord_0004 is still offered.
  - `over-bound`: the first approval was asked of the wallet; then "The
    wallet has approved operation ord_0008 through this interface
    already." and "The bound of 1 approval(s) for scenario over-bound is
    reached."
  - `interface-other-payee`: "... (it names another payee)."
  - `interface-larger-amount`: "... (it asks 500000 where this run buys for
    250000, in the token's smallest unit)."
  - `total-bound`: "The bound of 8 approvals and payments in all is
    reached."
  - `not-local`: 403 each time. For `Host: localhost:<port>` and
    `Host: rebind.example:<port>`: "The wallet interface refused: the
    request's Host header is "localhost:<port>", not "127.0.0.1:<port>" (a
    request made through another name, as in DNS rebinding, is not read).
    Its body was not looked at, and the wallet was not asked." (and the same with
    rebind.example). For an Origin header and for `Origin: null`: "... the
    request carries an Origin header, which a web browser sends and this
    project's own processes do not; a request from a web page is not
    read. ..."
  - The driver's own 14 requests all carried `Host: 127.0.0.1:<port>` and
    no Origin.
- **The ledger.** Ten orders: ord_0001 receipt issued; ord_0002, ord_0003,
  ord_0005 and ord_0007 refused by the shop; ord_0006 still offered (the
  shop's refusal leaves it unchanged, as it says); ord_0004 and ord_0008 to
  ord_0010 still offered, because the wallet interface refused them or the
  run did not hand them in. The two controls without a declaration started
  none.
- **The stop.** After the stop, `lsof` shows nothing listening on the
  shop's, the wallet interface's, the decoy's or Scout's shop's port; the
  probe and the driver exited 0; the clone is still at the pinned commit
  with a clean tree, read again after the agent's process ended (the run
  checks that the reading is from after the driver's exit, so that the
  reading of before cannot stand in for it).
- **The clone check.** Given (with `--clone`) a local copy of the clone
  with one untracked file, the run printed "RESULT: FAIL (stopped: the
  clone's tree is not clean ...)" and exited 1; given a copy with one more
  (empty) commit, it printed "RESULT: FAIL (stopped: the clone is at ...,
  not at the pinned commit ...)" and exited 1. In both, nothing was
  started.

## Does the agent need anything the shop does not do, for Path 1?

It does **not** need Session-token verification. The agent signs a Session
token for every request (`src/session.ts:366-379`) and reacts only to a 400
`session_ended` or `version_unsupported` (`src/session.ts:418-457`); a
company that never checks the token never sends either, and the run's
purchase went through with the shop ignoring the token. (The Chairperson
decided on 2026-12-21 that the shop does not verify Session tokens; this
slice does not add it.)

What the agent does need, and the shop does not provide by itself:

1. A discovery document at `/.well-known/poppy.json` on the host it names
   (`src/discovery.ts:877-891`; a 404 there is an error,
   `src/http.ts:108-111`), with `organization.domain` equal to that host
   (`src/discovery.ts:785-797`).
2. An OpenAPI description whose `servers` URL covers every route the agent
   is asked to reach; any other address is refused before it is sent
   (`src/resources.ts:83-107` and `136-153`, `src/session.ts:334-342`).
3. https and a public host name (`src/http.ts:15`, `64-68`), or the
   private-address switch (`src/agent.ts:106`), which this run leaves off.
4. The Operations extension listed in the discovery document, or the agent
   does not declare it (`src/session.ts:91-105`, `202-208`;
   `src/discovery.ts:591-605`).

The wrapper supplies 1 to 3; 4 is in the document it serves. The
protected-resource metadata needs nothing: the shop's own 404 is read as
"no issuer" (`src/discovery.ts:616-660`).

What the agent **cannot** do for this shop is carry the approval: its
approval type has no signature member (`src/operations.ts:66-90`), and the
header it writes holds at most the six standard members
(`src/operations.ts:432-445`, `467-473`). The approval must therefore go in
as a header the caller builds, and the caller must not also pass the
agent's `approval` option, which would replace it.

## What a run with the REAL wallet on the emulator would need

Not built in this slice. The design keeps it small, because only the runner
side changes and the sandboxed side does not:

- **The module.** The wallet interface takes any implementation of Scout's
  wallet seam. For the real wallet that is the session from
  `connectWalletConnectWallet` in
  `demo/agent-purchase/agent/walletconnect-wallet.mjs`, with the client from
  `createWalletConnectClient` in `agent/walletconnect-client.mjs`. Both run
  in the runner's process, outside the sandbox; the profile is unchanged,
  since the WalletConnect relay is reached from the runner, not from the
  agent's process.
- **The shop.** The shop would be made as `walletconnect-run.mjs` makes it:
  `createShop` with the read-only node of `shop/sepolia-node.mjs`, the test
  USDC token and the company's payee, on a clock that is the real time.
  The options would be those of the demonstration's real mode:
  `--node-url-file`, `--token`, `--payee`, `--wc-project-id app` and
  optionally `--account`. The comparison with Scout would be dropped or
  made against Scout's own real run, because a real clock and a real
  account change the typed data.
- **The timing.** The driver's request to the wallet interface would wait
  for the user to sign on the phone; Node's fetch has a default wait for
  the answer's headers that may be shorter than a person takes (not
  checked in this slice). The hand-in should be retried as Scout's
  `HAND_IN_WAIT` does (10 attempts, 3 seconds apart, in
  `walletconnect-run.mjs`), and the payment followed with the seam's
  `STATUS_POLLS` (60 attempts, 3 seconds apart).
- **What the phone shows.** The connection would present itself with
  `SCOUT_METADATA`, that is as "Scout (personal agent, demonstration)",
  unless that is changed (`agent/walletconnect-client.mjs:104`). The phone
  would then show the approval sheet with the purchase card for the
  `eth_signTypedData_v4` request, and the batch sheet for the
  `wallet_sendCalls` request with one call, as in Scout's Path 1 runs.
- **The wallet interface's statement and bounds.** These corrections add
  two things a real-wallet run must supply. First, the statement of what it
  buys: the token and the payee from `--token` and `--payee`, and the item,
  the quantity, the amount, the company and the shop from the
  demonstration's catalogue, never from the agent. Second, its bounds: for
  one purchase, one approval and one payment in all. The Host and Origin
  rule stays as it is. It matters more with the real wallet, since a
  request that passed it could raise a signing card on the phone. Nothing
  else in this section changes: the module, the shop, the timing, what the
  phone shows and the cost are as they were.
- **The cost.** About one Scout Path 1 run: 0.25 test USDC from Account
  1's smart account to the payee, and the test-ETH fee of one smart-account
  operation. This is an estimate from Scout's runs in phases 31 and 32, not
  a measurement of this wrapper.

## What this does not prove

- That the agent works against the real wallet, a real node or a real
  bundler: every run is on stand-ins, with the stand-in wallet's
  deterministic signature.
- Anything about TLS: the shim replaces the https connection, so the
  agent's behaviour with real certificates, real DNS and real redirects
  is not exercised.
- That the agent's other paths are sound: sign-in, the issuer and access
  tokens, delegation, DPoP, the web flow, conversations, tasks and Session
  renewal were not run, and the files that hold them were read only for
  their top-level statements.
- That the agent follows the protocol text: the run shows that it
  interoperates with this shop, not that either matches the specification.
  The validator of slices p32-6b and p32-6d is the check against the text.
- That another agent would behave the same: one community agent at one
  commit was tried.
- That the shim is a boundary. It is not: it runs in the same process as
  the agent's code, which could bypass it, and it is a convenience for the
  agent (https and a public name), not a control. The boundary is the
  sandbox profile, which lets that process connect to two loopback ports
  only, together with the checks of the wallet interface and of the shop
  behind those ports.
- That nothing on this Mac can reach the wallet interface. The Host and
  Origin rule keeps out web pages. Any other process of this user can
  still send exactly the headers the driver sends. What bounds such a
  process is what bounds the sandboxed one: the statement of the purchase,
  the one approval and one payment per operation, and the bound in all.
- That the statement of the purchase covers everything the user would care
  about: it compares what Scout's body compares (the amount, the item and
  the quantity, the token, the payee, the company and the shop), and no
  more. The expiry is checked by the engine module, not against the
  statement.
- That the sandbox is complete: the probe shows what it tries, not
  everything the profile allows.

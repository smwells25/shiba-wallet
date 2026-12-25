# The community agent as a second agent (phase 32, slices p32-6e and p32-6g)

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

Slice p32-6g adds a **real mode**, `real-run.mjs`, in which the same agent in
the same sandbox buys one item on Path 1 and is paid for from the real
wallet on Ethereum Sepolia (see "The real mode" below). It has been run only
with `--dry-run` and, with stand-ins in place of the network, by the offline
run's part B.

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
| `run.mjs` | The offline runner. Part A: the clone check, the stand-in world, the profile, the probe, the driver, Scout's run for the comparison, 43 checks, the stop. Part B (slice p32-6g): the real mode's `runRealMode` on stand-ins, twice (a good run and the negative control of its own reading), 14 checks. | Outside the sandbox |
| `real-run.mjs` | The real mode (slice p32-6g): `runRealMode`, the run's own reading of the payment (`ownReading`), the waits (`realWaits`), the pairing display, and the command line with `--dry-run`. | Outside the sandbox |
| `real-options.mjs` | The real mode's options and their checks, the name the connection gives the phone (`COMMUNITY_AGENT_METADATA`), the bounds and the banner. Contacts nothing. | Outside |
| `stand-in-node.mjs` | For part B only: a stand-in of the node's fetch, answering from the stand-in chain, that can hide the first receipts or alter the payee of later ones. | Outside |
| `sandbox-kit.mjs` | Starts a process of ours inside the profile with `sandbox-exec`, keeps its lines with control characters made visible, and stops it (moved out of `run.mjs` in slice p32-6g); `lsof`. | Outside |
| `bridge.mjs` | The **wallet interface**: the one way the wrapper gets an approval signature or a payment. It refuses, before the wallet is asked, every request that is not local, that does not match the run's statement of what it buys, or that goes past its bounds (see "The wallet interface" below). Then it turns the shop's 403 into the wallet requests with the engine's Personal Agent Protocol module (`buildWalletRequests`), asks the wallet through Scout's wallet seam, and writes what goes back to the shop with the module's `handBack` (the `Poppy-Approval` header with this project's three `shibawallet.*` members, built by `encodePoppyApproval`, or the JSON body with the transaction). It is served on 127.0.0.1 as `POST /approve` and `POST /pay`. | Outside the sandbox |
| `driver.mjs` | Loads the agent from the clone and drives it through the purchase and the negative controls; prints `EVENT {...}` lines. Hands a payment in again while the shop answers 409 "cannot find transaction ... yet" (slice p32-6g). | Inside the sandbox |
| `shim.mjs` | The fetch shim handed to the agent (below), and `postToWalletInterface`, the driver's `node:http` request to the wallet interface with a deadline of its own (slice p32-6g). | Inside the sandbox |
| `documents.mjs` | The discovery document and the OpenAPI description the shim serves. | Both |
| `profile.mjs` | Writes the sandbox profile and reads its network lines back. | Outside |
| `probe.mjs` | Proves the profile, in the same run, before the agent's code runs. | Inside the sandbox |
| `compare.mjs` | The pinned commit, the clone check, and the byte-for-byte comparison with Scout. | Outside |
| `check-community-agent.mjs` | The offline check registered in `scripts/ci/suites.mjs` (repo group); it tests our wrapper **without** the clone. | `npm test` |

`bridge.mjs`, `run.mjs`, `real-run.mjs`, `real-options.mjs`,
`stand-in-node.mjs` and `check-community-agent.mjs` depend on the removable
demonstration and are wrapped in `demo:agent-purchase` blocks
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
   signing card on the user's phone. The driver's `node:http` request
   (`postToWalletInterface`, slice p32-6g; before it, Node's own fetch)
   sends `Host: 127.0.0.1:<port>` and no Origin; the run shows that the
   driver's requests from inside the sandbox pass. A request without any Host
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
  characters made visible (`sandbox-kit.mjs`). Both are stopped by their
  own child handles. In the real mode every line the run itself prints
  goes through the same replacement (`visiblePrinter`): the driver's
  `EVENT` lines are JSON, where a control character is written as plain
  text and comes back as the character when the line is parsed, and the
  run prints text taken from those events, from the node and from the
  wallet. The offline run (`run.mjs`) does this for the sandboxed lines
  only.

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
own ES256 Session-token key, made with `crypto.subtle` inside the sandbox,
not extractable, and never written. Part B writes its own records under
`<run dir>/p32-6g-real-good` and `<run dir>/p32-6g-real-own-reading-control`
(`runs` and `sandbox` in each) and `<out>/real-good` and
`<out>/real-own-reading-control`; none holds a pairing link.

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

With slice p32-6g the run has part B as well and prints
`RESULT: PASS (57 of 57 checks held)`: part A's 43 as before, and 14 for
the real mode on stand-ins (see "The offline proof" below). Part A's
findings below are unchanged.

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

## The real mode (slice p32-6g)

`real-run.mjs` runs the same agent, unchanged and in the same sandbox, against
the **real wallet** (Shiba Wallet on the emulator, through WalletConnect) and
a **real test network** (Ethereum Sepolia). It buys one Squeaky Bone by
Path 1 and is paid for from the smart account. It has been run without
`--dry-run` in one device pass, p32-6h on 2026-12-21: a run that was
rejected on the phone, and one purchase that the emulator's wallet paid for
real (docs/phases/phase-32.md). Every such run is a device pass, which needs
the CTO's go.

```
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
node scripts/prototypes/personal-agent/community-agent/real-run.mjs \
  --run-dir <a folder outside /Users> --node-url-file <file with the node's https address> \
  --token <the test USDC contract> --payee <the company's payee> \
  --wc-project-id app [--account <the smart account>] [--clone <the agent clone>] [--dry-run]
```

The options are those of the demonstration's real mode
(`demo/agent-purchase/walletconnect-run.mjs`), and the shop is made the same
way: `createShop` with the read-only node of `shop/sepolia-node.mjs`, a clock
that is the real time, and the submitter that never submits
(`shop/no-settlement.mjs`). There is no option to settle, to pay more, to
choose the item or to choose the account kind: the run always buys one
Squeaky Bone (250000 base units, 0.25 test USDC) from the smart account.
`--account` names the account the connection must be for; without it, the
account the phone connects is taken. `--wc-project-id app` reads the app's
built-in project id from `app/src/wallet/walletconnect.ts` and never prints
it. `--clone` defaults to `.local/p30/third-party/poppy-agent` in the main
checkout, found by reading the worktree's `.git` file and its `commondir`
(`mainCheckoutOf`, without git, so that the dry run starts no process).

### The banner

Every run prints this first. The dry run prints it and one more line, and
ends; the values in angle brackets stand for the options given.

```
THIS RUN USES THE REAL WALLET AND A REAL TEST NETWORK (Ethereum Sepolia), WITH THE PERSONAL AGENT PROTOCOL'S COMMUNITY AGENT AS THE BUYER.
  - The community agent: the clone in <clone>, which must be at commit 91b685682f37190755e04694a8317497c130fefa with a clean tree before the run and again after the agent's process has ended. Its code runs only inside a macOS sandbox, on this Mac, that lets it connect to two ports of 127.0.0.1 (the shop and this run's wallet interface) and nothing else; a probe in the same profile proves that before the agent starts.
  - The node: <node host> (only the host is shown). The shop and this run read it directly, with read methods only; nothing is sent through it.
  - The shop: the demonstration's Bark & Mortar (Shiba Supply Co.), on 127.0.0.1, selling 1 Squeaky Bone for 250000 base units of the token <token>, paid to <payee>. It submits nothing.
  - THIS RUN ASKS THE WALLET FOR ONE APPROVAL AND ONE REAL PAYMENT of test USDC (the token above) from the user's SMART account to <payee>, which the wallet sends through its bundler (Path 1 of the Personal Agent Protocol). The wallet interface asks the wallet for at most 1 approval and 1 payment, 2 requests in all, and only for an operation that matches the line above.
    On the phone, connect as the smart account. The connection calls itself "Community agent (Personal Agent Protocol, demonstration)".
  - No key of this project is used: the company sends nothing (no settlement submitter), and the community agent signs its own requests with a key it makes for this run and does not keep.
  - It connects to WalletConnect's relay over the internet (the app's built-in project id, read from app/src/wallet/walletconnect.ts; the project id is not printed). The pairing link is shown on this console only and never written to a file.
  - The waits: the agent's driver waits at most 6 minutes for the approval and 69 minutes for the payment from the wallet interface, and the driver is stopped after 86 minutes in all.
  - When it ends it stops every process and listener it started, shows that nothing listens on their ports, checks the clone again, and reads the payment's transaction from the node itself.

Dry run: the options are complete. The clone was looked at by its files only (src/agent.ts and .git); git was not run. Nothing was contacted, no process was started, and none of the community agent's code nor WalletConnect's library was loaded.
```

With `--account`, the line after the payment line also says "It must be for
<account>.". The check runs the dry run in a child process that records
every module it resolves, every connection it opens (a counter on
`net.Socket.prototype.connect`, and a `fetch` that counts and throws) and
every process it starts (the `node:child_process` functions, wrapped). It
must open no connection, start no process, load nothing from the clone, no
`@walletconnect/*` package and not `agent/walletconnect-client.mjs`, and
load only built-in modules and files of this repository.

### The order of events

1. The options are checked without contacting anything, and the banner is
   printed. A refused option ends the command with exit code 2 and
   `Not started: ...` before the banner; the node's address and the
   project id never appear in a reason.
2. The run's record folder is made: `<run dir>/p32-6g-real/runs/<n>`, with
   `run.log` (every line of the console except the pairing lines),
   `checks.json`, `events.json`, `ledger.json`, `agent.sb` and the probe's
   and the driver's logs. The sandbox's own folder,
   `<run dir>/p32-6g-real/sandbox`, is emptied and made again; it is the
   only folder the profile lets the agent's process read and write
   (besides the clone, read only, and Node's folder).
3. The clone is checked (the pinned commit, `git status --porcelain
   --ignored` empty). If not, nothing is started (exit code 2).
4. The node is asked which chain it serves (`eth_chainId`); anything but
   Ethereum Sepolia stops the run (exit code 2).
5. The shop starts on 127.0.0.1 and reads the token's name, version and
   decimals from the node; the wallet interface (`bridge.mjs`) starts with
   the statement of what the run buys (the token and the payee from the
   options; the item, the quantity, the amount, the company and the shop
   from the catalogue) and the bounds 1 approval, 1 payment, 2 in all; a
   decoy listener starts. `lsof` shows the three listening on 127.0.0.1
   only, in the runner's process.
6. The profile is written with exactly two ports, the shop's and the wallet
   interface's, and the probe runs its 17 trials inside it. The run stops
   here unless every trial held: WalletConnect is not started and the
   agent is not run.
7. WalletConnect's client is made with the community agent's own name
   (`COMMUNITY_AGENT_METADATA`, below), and Scout's WalletConnect wallet
   (`demo/agent-purchase/agent/walletconnect-wallet.mjs`, unchanged in what
   it does) asks the phone for a connection as the smart account, with the
   four methods of Path 1. The pairing lines are shown on the console only;
   `run.log` gets the one line "A WalletConnect pairing link was shown on
   the console. It is not kept in this log (a pairing link is never written
   to a file)." The `[walletconnect]` lines are Scout's wallet's own words;
   where they say "Scout", read "this run" (the run prints a `[run]` line
   that says so).
8. The driver and the agent run inside the profile, for the one scenario
   "purchase": discovery, the Session, the catalogue, `POST /orders`, the
   approval from the wallet interface, the repeated `POST /orders` with the
   `Poppy-Approval` header, the payment from the wallet interface, the
   hand-in at `POST /orders/<id>`, the receipt, and the approval sent once
   more. Before each request to the phone the run prints a `[phone]` line
   (the same lines as Scout's real run, `PATH1_APPROVAL_HINT` and
   `PATH1_PAYMENT_HINT` in `walletconnect-run.mjs`). When the shop answers
   the hand-in with 409 because its node has not seen the transaction yet,
   the driver hands it in again, at most `HAND_IN_WAIT` times in all (10,
   3 seconds apart, Scout's own constant), and says so in a
   `hand-in-again` event.
9. The run checks what the driver reported against the shop's ledger and
   the wallet interface's own records (two requests, both from
   `127.0.0.1:<port>` without Origin; nothing refused; the wallet asked
   twice; one payment recorded).
10. Everything stops: the driver, the WalletConnect connection (ended), the
    wallet interface, the shop and the decoy. `lsof` must show nothing
    listening on their ports; the probe and the driver must be gone; the
    clone is checked again, by a reading made after the driver's exit.
11. **The run's own reading of the payment** (`ownReading`). The run asks
    the node itself, after everything has stopped, for the receipt of the
    transaction the shop accepted. It holds only if the wallet interface
    recorded exactly one payment; the shop's ledger shows exactly one paid
    order, the one the wallet paid, with the same transaction; the paid
    operation matches the statement; and the receipt is that transaction's,
    has status `0x1`, and passes the engine's
    `verifyPersonalAgentPayment` for the operation and the expected payer:
    a Transfer log of the token, of exactly the amount, from the payer to
    the payee. That is the function the shop's own check of a Path 1
    payment calls (the personal-agent module's `verify`, kind `receipt`,
    and `acceptPayment` in `shop/shop.mjs`); the run calls it again on a
    receipt it read itself. A bundle's status `0x1` alone would not do,
    because a bundle can succeed while the operation inside it fails; the
    Transfer log can only be there if the transfer happened. What the own
    reading does not repeat is the shop's check that the transaction's
    block is later than the approval's.

The exit code is 0 only when every check held, including the own reading;
1 otherwise; 2 when nothing was started. Ctrl-C ends the connection and
stops every process (a second Ctrl-C quits at once).

### The waits, and why the driver no longer uses fetch for the wallet interface

The driver's request to the wallet interface stays open while the person
reads the card and passes the fingerprint. Node's `fetch` (undici 7.29.1,
bundled in Node 24.21.0) gives up waiting for an answer's headers after
300 seconds by default (`headersTimeout` and `bodyTimeout` of 3e5, lines
9387 and 9388 of the built-in module `internal/deps/undici/undici`, read
from the installed binary with `--expose-internals`). So the driver now posts to the wallet interface
with `node:http` (`postToWalletInterface` in `shim.mjs`), with
`agent: false` and no `timeout` option: in the built-in `_http_client` and
`_http_agent` of the same binary, a client request then has no wait of its own (a
socket timeout is set only when `options.timeout` or the agent's
`timeout` is given). The only limit is the poster's own deadline, which
destroys the request with "the wallet interface did not answer the
<purpose> request within <n> seconds". The server side does not cut it
either: `http.Server`'s `requestTimeout` and `headersTimeout` apply only
until the request has arrived, and the check shows an answer arriving
after a server's `requestTimeout` has passed. `node:http` sends
`Host: 127.0.0.1:<port>` and no Origin, so the wallet interface's rule
still passes.

The deadlines (`realWaits`) are made from Scout's own constants, reused:

| Wait | How it is made | Value |
|---|---|---|
| the approval | `TIME_LIMITS.userRequestMs` (the seam ends a request the user answers after 5 minutes) + 1 minute | 6 minutes |
| the payment | `userRequestMs` + `STATUS_POLLS.attempts` x (`TIME_LIMITS.readRequestMs` + `STATUS_POLLS.intervalMs`) + 1 minute: the worst case of the payment and 60 status requests | 69 minutes |
| the hand-in | `HAND_IN_WAIT` of `walletconnect-run.mjs`: 10 attempts, 3 seconds apart | |
| the driver in all | both waits + 10 x (3 seconds + `NODE_TIMEOUT_MS`, 30 seconds) + 5 minutes | 85.5 minutes (86 in the banner) |

A wallet that answers takes seconds; these are the bounds after which the
run gives up, chosen so that the wallet seam's own limits always end first.

### The name the connection gives the phone

```
name:        Community agent (Personal Agent Protocol, demonstration)
description: A demonstration on a test network: the Personal Agent Protocol's community agent, run by the Shiba Wallet project's wrapper, buys at Bark & Mortar, the shop of Shiba Supply Co. The shop and company names are made up, and this name is what the app says about itself.
url:         https://community-agent.shiba-supply-co.example
icons:       none
```

It is passed to WalletConnect's client by `signClientOptions` in
`demo/agent-purchase/agent/walletconnect-client.mjs`, whose `metadata`
defaults to `SCOUT_METADATA`, so Scout's runs are unchanged. The library
keeps the name, the description and the address as given when no web page
is around (`populateAppMetadata`, `@walletconnect/utils` 2.25.0
`src/misc.ts`, read at source) and sends them as the proposer's metadata
(`@walletconnect/sign-client` 2.25.0, `src/controllers/engine.ts`). The
address is under `.example` (RFC 2606) and names no real site.

What on the phone depends on it, read in `app/src`:

- The "Connection request" sheet shows the name ("dApp"), the address
  ("URL") and the description, and the identity line. For a client
  running in Node, Scout's device passes saw "UNVERIFIED — the dApp’s
  origin could not be confirmed. Its name and URL are what the dApp says
  about itself." (`describeVerifyContext` in
  `app/src/wallet/walletconnect.ts`, for a validation of UNKNOWN). The
  same is expected here; it is not shown offline. WalletConnect's Verify
  service decides the validation; a claimed address under `.example`
  cannot be VALID, and a MISMATCH line would need the person's
  acknowledgement.
- Every later sheet shows the name in the "From dApp" row.
- **The purchase card and the payment line do not depend on it.** Their
  inputs are the request, the signer, the time, the chain, the connection's
  topic, chain and account, and the tracked tokens
  (`SummarizeOptions`, `WcConnectionRef`, `SendCallsAnnotationInput`);
  `app/src/demo/agent-purchase/approval-card.ts`, `payment-line.ts` and
  `register.ts` name no metadata, name or address, and the check pins that.
  No app change is needed.

### Why there is no comparison with Scout

The offline run compares what the wallet was asked for the agent and for
Scout, byte for byte, because both run on stand-ins whose clock stands
still and whose wallet signs deterministically. With the real wallet that
comparison cannot hold and would not mean anything: the typed data carries
the time of the offer and of the approval and a new order id, the real
clock moves between the two runs, and the payment is a new user operation
with its own nonce and fee. A second, Scout-driven purchase in the same
run would also double the cost and the taps on the phone. What stays is
the comparison that matters with real money: the run's own statement of
what it buys (from the options and the catalogue, never from the agent),
checked by the wallet interface before each request, and its own reading
of the payment at the end. Scout's own Path 1 runs on the emulator are the
reference for what the wallet is asked (passes p32-1e and p32-1h).

### The offline proof

`run.mjs` part B calls `runRealMode` itself, with the real sandbox, the
real profile, the real probe, the real driver and the real agent, and with
stand-ins for the network: the stand-in chain behind a stand-in of the
node's fetch (`stand-in-node.mjs`, read through `createReadOnlyNode`'s
`fetchImpl`), the stand-in WalletConnect client and the stand-in wallet
(the smart account of the public test phrase), a real clock, and shorter
waits. Two runs:

- **good**: the node hides the first two receipt reads, so the shop
  answers the first two hand-ins 409 and the driver hands the payment in
  three times; every check of the real mode holds, the own reading holds,
  the `[phone]` lines come in order, the proposer's metadata is the
  community agent's with the four methods of Path 1, and neither the kept
  log nor any file of the run holds the pairing link.
- **own-reading-control** (the negative control): the node serves the
  shop the true receipt, and from then on a receipt whose Transfer names
  another payee. The shop accepts the payment; the run's own reading, made
  afterwards, does not: the run ends with exit code 1 and the one failed
  check is the own reading, with "... fails the engine's
  verifyPersonalAgentPayment: The transaction holds no Transfer of exactly
  the amount, of the token, from the payer to the payee."

`check-community-agent.mjs` adds the own reading's other negative controls
(another amount, another token contract, a revert, no receipt, another
transaction's receipt, a node that cannot be asked, a ledger that shows
another transaction, two paid orders, none, another order, no payment
recorded, two, an operation that does not match the statement, another
payer), every option refusal, the waits, the name, and the dry run.

**The lines no offline run executes** (in `real-run.mjs`, unless named):

- `main`'s branch after the dry run: the Ctrl-C handler, the record
  folder and `run.log`, the lazy import of
  `agent/walletconnect-client.mjs` and `createWalletConnectClient` with
  the community agent's metadata (the library itself), and the wiring of
  `pairingDisplay` to the console and the log (`pairingDisplay` itself is
  checked);
- `createReadOnlyNode` without a `fetchImpl`, that is the real node;
- the early ends: a clone that fails its check, a node that serves another
  chain or cannot be asked, a shop that cannot start, a probe that fails,
  an interruption, a client that cannot be made, a connection that is not
  made (each prints its reason and stops; part B reaches none of them);
- the driver's deadline: `waitFor` killing the driver after
  `REAL_WAITS.driverMs`, and the poster's deadline during a real wait (the
  check runs the poster's deadline with 0.4 seconds against a slow local
  server);
- the real wallet's answers: the phone's sheets, a Reject, a fingerprint,
  the bundler, `wallet_getCallsStatus` from the app, and a real node's
  receipt.

## What the device pass should see, and what would be a finding

The device pass runs `real-run.mjs` without `--dry-run`, with the
emulator's real wallet on Account 1's smart account. **Cost**: one Path 1
purchase, that is 0.25 test USDC from Account 1's smart account to the
payee, and the test-ETH fee of one smart-account operation through the
bundler, as Scout's Path 1 runs on the emulator (p32-1h). This is an
estimate from those runs, not a measurement of this wrapper. No key of this
project is used; the node address is read from a file the presenter
provides, under the rules of docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md.

What it should see, in order, and what would be a finding:

1. **The banner** as above, with the node by host only. A finding: the
   node's full address or the project id anywhere on the console or in
   `run.log`.
2. **The clone, the node, the shop, lsof, the profile and the probe**:
   17 of 17 trials as expected, the outside refused. A finding: any trial
   not as expected (the run must stop before WalletConnect starts), or a
   listener that is not on 127.0.0.1.
3. **The pairing lines on the console**, and in `run.log` only the
   sentence that a link was shown. A finding: a pairing link in any file of
   the run folder (search the record folder for `wc:`).
4. **The "Connection request" sheet**: "dApp" "Community agent (Personal
   Agent Protocol, demonstration)", "URL"
   https://community-agent.shiba-supply-co.example, the description above,
   the identity line UNVERIFIED (expected, as for Scout), "Requested
   chains" eip155:11155111, "Requested methods" eth_signTypedData_v4,
   wallet_sendCalls, wallet_getCallsStatus, wallet_getCapabilities, and
   "Connect as" with the regular account ticked by default (as Scout's pass
   saw); choose the smart account, then "Approve connection". A finding:
   the name "Scout" on the sheet, other methods, a MISMATCH or scam line,
   or a connection the run accepts as the regular account (Scout's wallet
   ends a connection that lacks the smart account's methods, and the run
   stops with its sentence).
5. **The `[sandboxed driver]` lines** with the agent's discovery,
   catalogue and order; the `[shop]` line "Offered 1 x Squeaky Bone for
   0.25 test USDC by Path 1 ...".
6. **The approval**: the `[phone]` line, then the "Sign typed data" sheet
   with "From dApp" the community agent's name and the card "Purchase
   approval (personal agent, demonstration)" with Bark & Mortar's terms
   and "It does not pay" (the app shows it on test networks only, with
   no switch since slice p32-7b). A finding: terms other than one Squeaky
   Bone for 0.25 test USDC to the payee, a warning on the card, the
   generic card "Typed data: PersonalAgentApproval" in its place, or the
   sheet not appearing while the run says it asked.
7. **The approval handed in**: the agent's repeated `POST /orders` with
   the `Poppy-Approval` header, and the `[shop]` line "Approved by the
   account <smart account> ... (erc1271)". A finding: any other answer.
8. **The payment**: the `[phone]` line, then the "Batch request (1 call)"
   sheet; directly under the account rows, "This payment matches the
   purchase you approved on this connection: <amount> to <payee>. Item,
   as the request names it: <item>" (`paymentLineMatches`,
   `purchaseText` and `withItem` in
   `app/src/demo/agent-purchase/payment-line.ts`; the amount and the
   payee are the app's own words for the approved terms, and the item,
   which the request wrote, comes last, after its label). A finding: a
   warning in its place, or no line.
9. **The hand-in**: zero or more `hand-in-again` events (expected when the
   node lags behind the bundler), then the `[shop]` line "Paid by
   transaction <hash>, included in block <n>. Receipt rcpt_ord_0001 is
   ready." A finding: the shop refusing for another reason, or ten hand-ins
   without acceptance.
10. **The checks of step 9 of the order of events**, every one PASS; the
    receipt through the agent; the ledger one order, receipt issued.
11. **The stop**: `lsof` 0 lines, the processes gone, the clone at the
    pinned commit and clean after the agent's exit. A finding: any line
    or process left, or a dirty clone.
12. **The own reading**: `[run] This run's own reading: the shop accepted
    transaction <hash> for order ord_0001, and this run's own reading of its
    receipt from the node confirms it: block <n>, status success, a Transfer
    of exactly 250000 base units ...`. A finding: anything else; and the
    hash should be looked up on a block explorer for Sepolia afterwards, by
    a person, as an outside reading.
13. **The exit code 0** and "The run with the community agent and the real
    wallet ended as expected."

A Reject on the phone at step 6 or 8 is not a finding in itself. Read at
source, not run: the wallet interface answers `{ ok: false, refusal: "The
wallet did not sign the approval: ..." }` (or "The wallet did not pay:
..."), the driver ends the scenario with an error, and the run ends with
exit code 1: the driver's check fails, and the own reading fails with "the
wallet interface recorded 0 payment(s)". Nothing is paid. The stop, lsof,
the processes and the clone must still hold; a finding would be any of
those failing, or a payment after a Reject.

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
- About the real mode (slice p32-6g): that it works with the real wallet,
  the real relay, a real node or a real bundler. It has run with
  `--dry-run` and, on stand-ins, through `runRealMode` in part B; the lines
  listed under "The offline proof" have not run at all. The waits were
  derived from the constants, and the 300-second default of Node's fetch
  was read in the binary's source, not observed with a person at the
  phone.
- That the phone shows the community agent's name. The library's handling
  of the metadata was read at source (`populateAppMetadata`), and part B
  shows only that the stand-in client is handed it.
- That the identity line will read UNVERIFIED for this connection: that is
  what Scout's passes saw for a client in Node, and the same is expected.
- That the run's own reading is independent of the shop in every respect:
  it asks the node the shop asks, through the same read-only connection,
  and judges the receipt with the same engine function. It is independent
  of the shop's code path and of what the agent reports, not of the node.
  It does not repeat the shop's check that the payment's block is later
  than the approval's.
- That a person cannot be misled by the connection's name: the name, the
  address and the description are what the run says about itself, as for
  Scout, and nothing checks them.

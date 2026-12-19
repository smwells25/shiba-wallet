# Bark & Mortar: a personal agent buys on a test network

This folder holds the shop and the buying agent of the phase 31
demonstration (the design is docs/PERSONAL_AGENT_DEMO.md). The mock company
"Shiba Supply Co." ("Much supply. Very checkout.") runs a shop called "Bark &
Mortar" that sells made-up items for test USDC. Its buying agent, "Scout",
buys one of them for the user, and the user approves the exact terms in the
wallet. A purchase completes under either of two protocols:

- **Path 1, the Personal Agent Protocol.** The shop answers the order with
  HTTP 403 and an "operation" (its exact terms). The wallet signs an
  approval of those terms, Scout hands it to the shop in the
  `Poppy-Approval` header, the wallet then pays from the smart account, and
  Scout hands the shop the transaction hash. The shop reads the transaction
  receipt itself and issues its own receipt.
- **Path 2, x402.** The shop answers the order with HTTP 402 and a
  `PAYMENT-REQUIRED` header. The wallet signs one ERC-3009 transfer
  authorisation (a signed message that lets someone else move exactly this
  amount of the token to exactly this payee, once, within a time window).
  Scout hands it to the shop in the `PAYMENT-SIGNATURE` header; the company
  submits it to the token itself ("settles" it), waits for it to be
  included, and answers with a `PAYMENT-RESPONSE` header and its receipt.

All protocol rules live in the engine's two modules
(packages/chains-evm/src/agent-payments/personal-agent.ts and
x402-exact.ts). The shop and Scout only call them.

This is a demonstration on test networks. Nothing real is sold, and nothing
here may ever hold anything of value.

## What is in this slice (6b), and what is not

In this slice everything runs on one Mac with **stand-ins**, in one
process, with no phone and no network:

- the wallet is a stand-in (stand-ins/wallet.mjs) that signs as the Kernel
  v3.3 smart account of the public BIP-39 test phrase, through the engine's
  own `signHashForSmartAccount`. It shows nothing to anyone and approves
  whatever it is asked, unless a check tells it otherwise;
- the chain is a stand-in Ethereum Sepolia held in memory
  (stand-ins/chain.mjs) that answers every read the shop and the wallet
  make and records transactions with their Transfer logs;
- the company's settlement submitter for Path 2 is a stand-in
  (stand-ins/settlement.mjs) that records the transaction on the stand-in
  chain and holds no key;
- the brain is the scripted brain: a fixed plan, no AI model.

The shop is a real HTTP server, and Scout talks to it over real HTTP, but
only on 127.0.0.1.

Not in this slice: the WalletConnect client that joins Scout to the real
app on the emulator (6c), the model brain (6d), and anything on a real test
network (steps 7 and 8).

## How to run it

From the repository root, after `npm run build` (the folder imports the
built engine, so there is no separate build and no package file):

```
node demo/agent-purchase/run.mjs                      # both paths, one Squeaky Bone each
node demo/agent-purchase/run.mjs --path 2 --item treat-bag --quantity 2
node demo/agent-purchase/run.mjs --serve --port 8402  # then open http://127.0.0.1:8402/
```

The command first prints a banner that says every part is a stand-in and
nothing is sent over any network, then, for each path, every tool Scout
calls with its input and its result, what the shop and the body did in
between (`[shop]` and `[body]` lines), Scout's final sentence, and the
balances on the stand-in chain. It exits with 0 when every purchase
completed.

With `--serve` the shop keeps running afterwards for the presenter's page
at `/`: a plain HTML page with no script and no outside resource (its
Content-Security-Policy allows none), refreshed every two seconds, which
says it is a demonstration on a test network and shows the catalogue and
every order with its state and history.

The checks:

```
node demo/agent-purchase/checks/check-agent-purchase.mjs   # the shop, end to end and every refusal
node demo/agent-purchase/checks/check-agent-body.mjs       # Scout's body, tools and wallet seam
```

`npm test` runs both offline in the runner's "repo" group.

## The folder

```
run.mjs                 the command above
engine.mjs              the one place that imports the built engine
shop/                   the shop: catalogue.mjs, shop.mjs (the HTTP server), presenter-page.mjs
agent/                  Scout: tools.mjs (the six tool definitions), body.mjs,
                        loop.mjs (the brain seam), wallet-seam.mjs, brains/scripted.mjs
stand-ins/              the stand-in chain, wallet, settlement submitter, and world.mjs,
                        which puts them together with a shop
checks/                 the two check scripts and their small harness
```

## The shop

The shop is created with everything it needs from the outside world passed
in: the chain (a JSON-RPC transport function and the chain id), the token's
address, the payee's address, the clock, and for Path 2 the settlement
submitter. Nothing is read from a file or from environment variables.

Its HTTP interface is its own design (neither protocol prescribes these
paths):

| Request | What it does |
|---|---|
| `GET /` | The presenter's page. |
| `GET /catalogue` | The catalogue: items, prices in base units and in words, the largest quantity, the paths offered, the token and the payee. |
| `POST /orders` with `{ "item_id", "quantity", "path" }` | Starts an order. Any other member (an amount, a payee, a token) is refused. Path 1 answers 403 with the operation; Path 2 answers 402 with the `PAYMENT-REQUIRED` header. |
| `POST /orders/<id>` | The order's request repeated with what its protocol asks for: Path 1 the `Poppy-Approval` header, later the body `{ "transaction": "0x..." }`; Path 2 the `PAYMENT-SIGNATURE` header. With nothing, it answers with the offer again. |
| `GET /orders`, `GET /orders/<id>` | The orders, with their states and histories. |
| `GET /orders/<id>/receipt` | The receipt of a paid order. |

An order is in one of these states: offered, approved (Path 1), settling
(Path 2), paid, receipt issued, refused, expired. An order is open for ten
minutes. Every refusal is a JSON body whose `reason` is one plain sentence.
A refusal of an approval or a payment that does not hold (HTTP 422) ends the
order; a step out of order (409) leaves it open.

The shop reads the token's EIP-712 name and version from the token itself
(`name()` and `version()`), and when the token has `DOMAIN_SEPARATOR()` it
checks that the two give the same domain. If they do not, the shop does not
offer Path 2.

### Path 1: how the shop knows the payment came after the approval

When the shop accepts an approval it reads the chain's current block number
and keeps it with the order. A payment is accepted only if its transaction
was included in a later block. It must also be a successful transaction
whose logs hold a Transfer of exactly the order's amount, of the order's
token, from the account that approved, to the payee (the module's `verify`
checks this), and it is accepted once only: a transaction already accepted
for one order is refused for every other. A node that lags behind the chain
would report an older block number at the approval and so weaken the rule
(an earlier payment could then pass); a real company would read the block
number from a node it trusts, or wait for the approval to be some blocks
old.

### Path 2: the settlement submitter

The company, not the user, sends the settlement transaction, so the shop
needs something that can send a transaction from a funded address. The
shop takes it as a plug-in:

```
settlement = {
  address,                        // the address the transaction is sent from
  async submit({ to, data, value }) -> transaction hash (0x-hex string),
}
```

The shop first runs the settlement as a trial (`eth_call` from that
address), checks that the token has not yet seen the authorisation's
nonce, then calls `submit`, waits for the receipt, and checks that it
succeeded and moved exactly the amount to the payee. The stand-in submitter
records the transaction on the stand-in chain. A real one (planned for step
8) holds a key on a test network. That key is never in this repository, and
nothing in this folder reads a key from a file or an environment variable;
where step 8 keeps it is decided in step 8.

## Scout

Scout has a **body** (agent/body.mjs), a program with exactly six tools, and
a **brain** that decides which tool to call next. The tool definitions are
in one place, agent/tools.mjs, in the shape a model is given (name,
description, input_schema), and the body checks every call against the same
schemas:

| Tool | Input |
|---|---|
| `look_at_catalogue` | none |
| `start_purchase` | `item_id`, `quantity`, `path` |
| `ask_wallet_to_approve` | `order_id` |
| `ask_wallet_to_pay` | `order_id` |
| `hand_in` | `order_id` |
| `read_receipt` | `order_id` |

No tool takes an amount, a token, a payee or an address. Those come from
the shop's answer, are read with the engine's modules, are checked against
the catalogue Scout read, and go to the wallet inside the body. The body
refuses, with one plain sentence, a call with any argument the tool does not
define, an unknown order, a step out of order, any step on an order that has
stopped, and every call after a fixed limit.

The **wallet seam** (agent/wallet-seam.mjs) is `accounts()` and
`request({ chainId, method, params })`, answering `{ ok: true, result }` or
`{ ok: false, code, message }`. It is shaped so that a WalletConnect client
fits it unchanged, and the requests are the ones the app's WalletConnect
parser accepts; check-agent-body.mjs passes each one through the app's
`parseWcRequest` to prove it.

The **brain seam** (agent/loop.mjs) is `brain.next({ task, tools, history })`,
answering a tool call or "done". The scripted brain follows a fixed plan and
stops at the first refusal. The model brain (6d) fits the same seam.

## What the shop implements of the Personal Agent Protocol, and what a real company would also need

The shop implements only the approval exchange of the Personal Agent
Protocol's Operations extension: an order answered with HTTP 403
`approval_required` and an operation, a signed approval of that exact
operation handed back in the `Poppy-Approval` header, and then the payment.
It implements no sessions, no joins and no discovery, and nothing else of
the protocol. A real company would also need, at least: those other parts if
it wants agents to find it and keep a session with it; orders kept in a
database rather than in memory; a payee address and a settlement key held
safely and funded for fees; nodes it trusts, with a rule for how many blocks
a payment must be old before goods are released; refunds, including for a
payment that arrives after an order has expired (this shop does not handle
that case); limits on how many orders a client may open; TLS and a real
host name; and everything a shop needs that has nothing to do with payment
(delivery, tax, terms, support).

## What this does not prove

That the real app shows the right card and signs the same thing (slice 6c
and step 7), that anything works on a real test network (steps 7 and 8; in
particular, x402 settlement from a smart account has only been simulated),
or that a model brain uses the tools well (6d).

## Removing it

The demonstration can be removed: delete this folder and the other places
listed in scripts/ci/check-removable-modules.mjs, and every block between
`demo:agent-purchase begin` and `demo:agent-purchase end` markers. That
check, which stays, proves that nothing else refers to it.

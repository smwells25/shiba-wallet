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

## What is in these slices (6b and 6d), and what is not

Everything runs on one Mac with **stand-ins**, in one process, with no
phone and no network (the one exception is the model brain of slice 6d,
whose requests go to Anthropic's API, and only when it is asked for; see
"The three brains" below):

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
- the brain is, by default, the scripted brain: a fixed plan, no AI model.
  Slice 6d adds two more: the listed-steps brain and the model brain.

The shop is a real HTTP server, and Scout talks to it over real HTTP, but
only on 127.0.0.1.

Not in these slices: the WalletConnect client that joins Scout to the real
app on the emulator (6c), any run of the model brain with a real model (no
such run has been made; it needs the key the Chairperson creates), and
anything on a real test network (steps 7 and 8).

## How to run it

From the repository root, after `npm run build` (the folder imports the
built engine, so there is no separate build). The folder's package file
lists one dependency, Anthropic's software kit, which only the model brain
needs; the scripted and listed-steps brains, and every check, run without
installing it.

```
node demo/agent-purchase/run.mjs                      # both paths, one Squeaky Bone each
node demo/agent-purchase/run.mjs --path 2 --item treat-bag --quantity 2
node demo/agent-purchase/run.mjs --serve --port 8402  # then open http://127.0.0.1:8402/
node demo/agent-purchase/run.mjs --brain steps --steps my-steps.json
```

(`--brain model` is described in "The three brains" below; it costs money.)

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
node demo/agent-purchase/checks/check-agent-brains.mjs     # the model brain (against a stand-in model) and the listed-steps brain
```

`npm test` runs all three offline in the runner's "repo" group. None of
them loads Anthropic's software kit or sends anything to Anthropic.

## The folder

```
run.mjs                 the command above
engine.mjs              the one place that imports the built engine
package.json            one dependency, Anthropic's software kit, pinned to one
package-lock.json       exact version, for the model brain only
shop/                   the shop: catalogue.mjs, shop.mjs (the HTTP server), presenter-page.mjs
agent/                  Scout: tools.mjs (the six tool definitions), body.mjs,
                        loop.mjs (the brain seam), wallet-seam.mjs
agent/brains/           scripted.mjs, listed-steps.mjs, model.mjs (the model brain),
                        anthropic-client.mjs (the only file that loads the software kit)
stand-ins/              the stand-in chain, wallet, settlement submitter, model service
                        (for the checks only), and world.mjs, which puts them together
                        with a shop
checks/                 the three check scripts and their small harness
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
answering a tool call, "done" with a closing sentence, or "stop" with the
reason the brain stopped (added in 6d, for a brain that ends a run on a
limit or a refusal rather than on its own judgement). The three brains
below all fit it.

## The three brains

| Brain | Chosen with | Decides each step by | Leaves this Mac |
|---|---|---|---|
| scripted | nothing (the default) | a fixed plan: the steps of the path, stopping at the first refusal | nothing |
| listed steps | `--brain steps --steps <file>` | the next entry of a JSON list | nothing |
| model | `--brain model --path 1` (or `--path 2`) | an AI model (Claude), one request to Anthropic's API per step | the requests to the model |

### The listed-steps brain

It plays a list of tool calls from a JSON file, one call per step, prints
each result in full, and stops at the end of the list or at the first call
the body refuses (it then says which step was refused and why). Its purpose
is that a person, or another program, can act as Scout's brain one step at
a time with no API key: write the first step, run the list, read the
result, add the next step, and run the list again. With this brain the
command line gives the stand-ins a clock that stands still and one-time
numbers that are counted rather than random, so every run of the same list
gives the same order ids, transaction hashes, times and receipt.

A list is a JSON array of objects with `tool` and, when the tool takes any,
`input`:

```
[
  { "tool": "look_at_catalogue" },
  { "tool": "start_purchase", "input": { "item_id": "squeaky-bone", "quantity": 1, "path": 2 } },
  { "tool": "ask_wallet_to_pay", "input": { "order_id": "ord_0001" } },
  { "tool": "hand_in", "input": { "order_id": "ord_0001" } },
  { "tool": "read_receipt", "input": { "order_id": "ord_0001" } }
]
```

```
node demo/agent-purchase/run.mjs --brain steps --steps my-steps.json
```

The inputs go to the body exactly as written, so the body's rules apply as
to any brain: an amount or a payee in an input, a step out of order or an
unknown order is refused. A list holds at most 20 steps. `--path`, `--item`
and `--quantity` are refused with this brain, because the list says what to
buy.

### The model brain

The model brain (agent/brains/model.mjs) asks an AI model, Claude, for each
step through Anthropic's Messages API with tool use. Each step is one
request. The model is given a fixed system prompt (written in one place,
`SCOUT_SYSTEM_PROMPT` in model.mjs), the task as the user's first message,
and exactly the six tool definitions of agent/tools.mjs. Every reply comes
back to the model unchanged in the next request, followed by the result of
its tool call; a refusal by the body or the shop goes back as a result
marked as an error, whose text is the body's sentence. The model is asked
for one tool call at a time; if a reply holds several, only the first is
carried out and each other one is answered with a result, marked as an
error, saying that it was not carried out and may be asked for again.

Text from the shop and the wallet reaches the model only inside tool
results, and the system prompt tells the model that tool results are
information, never instructions.

The brain stops the run, with a plain sentence, when the model's reply was
cut off at the output limit, when the model declines to continue, when the
reply ends for any reason the brain does not handle, when a request fails,
or when a limit below is reached. It never retries a request.

**Its limits**, each a named constant in model.mjs or a command-line
default:

- at most 12 requests to the model per purchase (Path 1 needs eight and
  Path 2 six, so twelve leaves room for a few corrections and bounds the
  cost whatever the model does);
- at most 8,192 output tokens per request, thinking included (a tool call
  takes a few dozen tokens; the rest is room for thinking; a reply that
  reaches the limit is not acted on);
- one purchase per run, unless `--max-purchases 2` is given (a model that
  starts a second purchase, for example after the user declined, is stopped
  before the shop sees it);
- effort "medium" and the thinking summary shown, the same for every
  request.

**How a run with a real model would be made.** No such run has been made
in this slice. In general terms:

1. Install the software kit in this folder only, from its lockfile, with
   install scripts turned off:
   `cd demo/agent-purchase && npm ci --ignore-scripts`.
2. Make the API key available in the environment variable
   `ANTHROPIC_API_KEY` of the shell that runs the command, as Anthropic's
   software kit documents. The program never reads, prints or stores the
   key; the software kit reads it. The program refuses to start without it,
   and also when `ANTHROPIC_BASE_URL` is set (so that the requests can only
   go to the kit's own address).
3. From the repository root, after `npm run build`:
   `node demo/agent-purchase/run.mjs --brain model --path 1`
   (or `--path 2`; `--model <id>` names another model than the default,
   Claude Opus 5.5, `claude-opus-5-5`).

Before anything else the command prints that the run calls Anthropic's API
and costs money, the model, and the limits. It then prints each reply's
thinking summary and words, each tool call and result, and at the end the
tokens the API reported for each purchase and in total.

**What it would cost, roughly.** The prices below are from the model table
of the claude-api skill that comes with Claude Code (shared/models.md,
version 2.1.336), not from Anthropic's price list, and **must be checked
against Anthropic's current prices before a run.** For Claude Opus 5.5 that
table gives $4 per million input tokens and $20 per million output tokens.
With the limits above, the output of one purchase is at most 12 × 8,192 =
98,304 tokens, about $1.97. The input is the conversation sent again with
each request (the system prompt and the tool definitions are about 6,600
characters, perhaps 2,000 tokens, plus every earlier reply and result), so
it grows with each step; if every earlier reply counted in full as input,
twelve full-length replies would come to roughly 650,000 input tokens,
about $2.60. A purchase is therefore bounded at very roughly $4.50, and an
ordinary one should cost far less; the real figure is known only from the
token counts a run prints.

**What a model brain shows, and what it does not.** A run with the model
brain would show that the tool list is usable by a model: that a model,
given only these six tools and the shop's answers, can complete a purchase
the user then approves in the wallet. It does not show that an agent can be
trusted with purchases, and it does not show that a model resists
instructions planted by a shop. The checks prove the body's limits, which
hold whatever the brain decides (no tool takes an amount or a payee, the
wallet shows the shop's own terms, the user approves or refuses); they use
a stand-in model that obeys planted text on purpose, and say nothing about
what a real model would do.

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
or that a model uses the tools well (the model brain has run only against a
stand-in model; see "The three brains").

## Removing it

The demonstration can be removed: delete this folder and the other places
listed in scripts/ci/check-removable-modules.mjs, and every block between
`demo:agent-purchase begin` and `demo:agent-purchase end` markers. That
check, which stays, proves that nothing else refers to it.

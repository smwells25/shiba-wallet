# The personal-agent demonstration: design

Status: a design, written by the CTO on 2026-12-19 as step 5 of phase 31
(docs/phases/phase-31.md). Nothing in it was built when it was written;
it was built in phase 31 and extended in phase 32
(docs/phases/phase-32.md), and dated notes in the sections below record
what was built and found since. It follows the
Chairperson's answers of 2026-12-19, quoted word for word in the phase
record. Where this document states a fact about the code, the file is
named; where something has not been checked or tried, it says so.

## 1. What the audience sees

A person asks their personal agent, "Scout", to buy something from a
shop. Scout finds the item, and the shop asks for the person's approval.
The approval appears in Shiba Wallet on the phone with the company, the
item, the price and the payee in plain words. The person approves, the
purchase is paid on a test network, and the shop shows a receipt.

The same purchase is then made a second time under a different
protocol, with the same wallet and no change of settings. That is the
point of the demonstration: the wallet is not built around one protocol.

- **The company** is "Shiba Supply Co." Its shop is "Bark & Mortar"
  ("Much supply. Very checkout."), which sells treats and toys priced in
  test USDC.
- **The agent** is "Scout".
- **Path 1** is the Personal Agent Protocol ("Poppy"): the user signs an
  approval of the exact terms, then pays from the smart account.
- **Path 2** is x402: the user signs one payment authorisation, and the
  company submits it and pays the network fee.

The two paths differ in a way worth showing. In Path 1 the user sees the
item and approves it, then confirms the payment: two confirmations, and
the user's account pays the fee. In Path 2 the user gives one signature
and the company settles, but what is signed names only the token, the
amount and the recipient, not the item, because x402 has no place for
the item in the signed message.

## 2. Limits

These repeat the limits of phase 31 and add what this design needs.

- Test networks only: Ethereum Sepolia, with the test USDC the app
  already tracks (0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238,
  app/src/wallet/tokens.ts).
- The shop and the agent's program run on the development Mac. Nothing
  is hosted.
- Outside services contacted: the WalletConnect relay and the bundler,
  which the app already uses; Ethereum Sepolia nodes; and, only in a run
  with the model brain and a key the Chairperson has provided,
  Anthropic's API.
- Nothing is posted to any other project.
- The Personal Agent Protocol's community client that phase 30 used is
  NOT used here. The demonstration's shop and agent are the project's
  own code, written from the protocol's text, so no third-party code is
  run. *Note of 2026-12-25:* the demonstration itself still runs none.
  Phase 32 ran three pieces of other people's code against it, each at a
  pinned commit, unedited, inside a macOS sandbox, from
  scripts/prototypes/personal-agent/ and never as a dependency: the
  protocol's own validator against the shop (p32-6b, p32-6d), x402's
  reference facilitator and resource server (p32-5c offline, p32-5e with
  the real wallet), and that community client as a second agent (p32-6e
  offline, p32-6h with the real wallet).
- The demonstration is a module that can be removed (section 9).
- It is labelled as a demonstration wherever it appears in the app.

## 3. What already exists and is reused

Read in the code on 2026-12-19:

- **WalletConnect.** The app accepts personal_sign,
  eth_signTypedData_v4, eth_sendTransaction and, on a session connected
  as the smart account, wallet_sendCalls with wallet_getCallsStatus
  (app/src/wallet/walletconnect.ts). The user pairs by pasting a link or
  scanning a code on the "Connected apps" screen and chooses "Connect
  as" the regular account or the smart account
  (app/src/components/WcApprovalSheet.tsx). There is no deep link for
  pairing.
- **Signing as the smart account.** On a smart-account session a
  typed-data request is signed by signHashAsSmartAccount
  (app/src/wallet/aa.ts), which returns a signature in Kernel's ERC-1271
  format, wrapped as ERC-6492 while the account has no code
  (packages/chains-evm/src/account-signatures.ts).
- **Verifying such a signature.** verifyContractSignature and
  verifyErc6492Signature in the engine
  (packages/chains-evm/src/erc1271.ts, erc6492.ts). The shop uses them.
- **Batched calls.** wallet_sendCalls becomes one user operation
  (prepareAaCalls and sendAa in app/src/wallet/aa.ts).
- **The ERC-3009 card.** Since commit fbd1b26 a transfer authorisation
  gets its own card and warnings (app/src/wallet/typed-data-summary.ts).
- **Contacts.** A recipient that exactly matches a saved contact is
  shown with the contact's name.

The consequence: **no new WalletConnect method is needed.** Both paths
use requests the wallet already accepts. The agent is, to the wallet, an
ordinary connected app.

What has never run live and so is tried for the first time here:
smart-account sessions over WalletConnect, wallet_sendCalls over
WalletConnect, and a typed-data signature from the smart account given
to a real counterparty (docs/FEATURE_UNIVERSE.md, feature 78: "built and
verified offline only").

## 4. The parts

```
 development Mac                                    emulator
 +-----------------------------+                   +----------------+
 | Bark & Mortar (the shop)    |                   |  Shiba Wallet  |
 |  HTTP on 127.0.0.1          |                   |                |
 |  reads Ethereum Sepolia     |                   |  approval card |
 |  Path 2: submits the        |                   |  payment card  |
 |  transfer with its own key  |                   +--------^-------+
 +--------------^--------------+                            |
                | HTTP                              WalletConnect
 +--------------v--------------+                    (through the relay)
 | Scout (the agent)           |                            |
 |  brain: scripted, or model  +----------------------------+
 |  body: tools, shop client,  |
 |        WalletConnect client |
 +-----------------------------+
```

The phone never talks to the shop. Only the agent does. So the emulator
needs no access to the Mac's local network.

### 4.1 The shop

A small HTTP server in Node with no framework. It has:

- a catalogue (a handful of items with a name, a line of description and
  a price in test USDC, for example a squeaky bone and a bag of treats);
- the purchase endpoint, which behaves as each protocol specifies
  (sections 5 and 6);
- a page for the presenter's screen that shows the storefront and, live,
  the state of each order: waiting for approval, approved, paid, with
  the transaction's link on the test network's explorer;
- its own checks on the chain: it reads Ethereum Sepolia through a
  public node that needs no key, and believes nothing the agent says
  that it can read for itself.

For Path 2 it also holds the company's throwaway key (approved, R5),
which pays the fee when the company submits the transfer. The key is
made for the demonstration, is kept outside the repository, and holds a
little test ETH and nothing else.

### 4.2 The agent

**The body** is an ordinary program. It offers these tools and nothing
else:

| Tool | Input | What it does |
|---|---|---|
| look_at_catalogue | none | Returns the shop's items and prices. |
| start_purchase | item id, quantity, path (1 or 2) | Asks the shop to buy. Returns the shop's answer in summary: what it wants approved or paid. |
| ask_wallet_to_approve | order id | Path 1. Sends the shop's terms to the wallet for a signed approval. |
| ask_wallet_to_pay | order id | Sends the payment request to the wallet: the transfer (Path 1) or the authorisation to sign (Path 2). |
| hand_in | order id | Gives the shop the approval or the proof of payment. |
| read_receipt | order id | Returns the shop's receipt. |

The inputs are an item, a quantity, a path and an order id. **No tool
takes an amount, a token, a payee or an address.** Those values travel
from the shop's answer to the wallet inside the body, which checks them
against the catalogue it read. A brain, scripted or model, can choose
what to buy and in which order to call the tools; it cannot make up
where the money goes or how much. The body also refuses a tool call that
is out of order (paying before approval in Path 1, for example) and
stops after a fixed number of calls.

**The brain** decides which tool to call next. There are two behind one
interface (the Chairperson's answer to R4):

- The **scripted brain** calls the tools in a fixed order. The checks
  use it, and a presenter can fall back on it.
- The **model brain** gives an AI model the task in words ("buy one
  squeaky toy for less than 2 USDC") and the tool list, and carries out
  the tool calls the model asks for, in a loop on the Mac, until the
  model says it is done. The Chairperson's "QA Shiba" is this brain. It
  uses Anthropic's Messages API with tool use through the official
  software kit, and the model is one constant (the CTO's default: Claude
  Opus 5.5). It needs a key that only the Chairperson can create
  (docs/phases/phase-31.md, the answer to R4, says how such a key can be
  limited). The key is never printed. As built in slice 6d the program
  does not read the key itself: the software kit finds it in the
  environment variable it documents, and the program only checks that
  the variable is set before it loads the kit. Putting the key into
  that variable for one run, from the place the project keeps its
  secrets, is done by whoever makes the run, by the project's rules for
  secrets.

What a misbehaving model could do: call the tools in a foolish order,
which the body refuses; choose the wrong item, which the user sees on
the approval card and can refuse; or spend the key's allowance, which
the workspace's spend limit bounds if one is set (whether the key's
workspace has one is not known, docs/phases/phase-32.md, "The plan for
item 8"; phase 32's measurement capped its own spending after every
request, p32-8a). It cannot sign, pay, or see any key
of the wallet or the company.

Before a key exists, a subagent of the CTO's session can stand in for
the model brain by calling the same tools from the command line. That
tries the tool list with a real model and needs no new credential.
Slice 6d built the means: a third brain that plays a list of steps from
a file, on stand-ins that give the same results every time, so a person
or a program can choose one step at a time and see each result before
the next.

### 4.3 The wallet

The wallet is the app as it is, plus three small things (section 8): a
card for the Path 1 approval, a line on the payment card that says
whether the payment matches an approved purchase, and a contact entry
for the company's payee so that its name appears.

## 5. Path 1: the Personal Agent Protocol

The protocol's text is summarised in docs/PERSONAL_AGENT_PROTOCOL.md,
section 3: a company refuses an operation that needs the user's consent
with HTTP 403 and `approval_required`, giving an operation with an id, a
revision, a summary, the terms as a JSON object and an expiry; the
approval travels back in a `Poppy-Approval` header. The protocol has no
signed approval yet (it is on its roadmap only) and no payment step.
Both are added here as this project's own extension, clearly named as
such, the way the phase 30 prototype did.

Step by step:

1. Scout asks the shop to buy an item. The shop answers 403 with the
   operation: the item, the quantity, and the payment it wants (the
   chain, the token, the amount in base units, the payee), an expiry
   some minutes ahead, and a statement that it requires a signature from
   the user's account.
2. Scout sends the wallet an eth_signTypedData_v4 request with the
   approval message (below).
3. The wallet shows the approval card. The user approves. The wallet
   signs as the smart account.
4. Scout hands the signature to the shop. The shop rebuilds the message
   from its OWN copy of the terms, and checks the signature against the
   user's account on Ethereum Sepolia with ERC-1271 (ERC-6492 if the
   account had no code). It marks the order approved and now accepts
   payment for it.
5. Scout sends the wallet a wallet_sendCalls request with one call: the
   token's `transfer(payee, amount)`. The wallet shows its usual payment
   card with one added line: the payment matches the purchase just
   approved (or a warning that it matches none).
6. The user confirms. The wallet sends one user operation. Scout reads
   its status through wallet_getCallsStatus and hands the transaction
   hash to the shop.
7. The shop reads the receipt itself: a Transfer of the exact amount of
   the token, from the approving account to the payee, in a transaction
   it has not accepted before, and included after the approval. It marks
   the order paid and issues the receipt.

*Note of 2026-12-25 (phase 32, slice p32-6c):* the exchange now follows
the protocol's Operations extension in two places where phase 31 did
not. In step 1 the shop returns the operation only to a `POST /orders`
that declares the extension (`Poppy-Extensions: "operations";v="3"`);
without the declaration it answers 403 `extension_required` and starts
no order. In step 4 the approval is handed in on the same `POST /orders`
repeated with the `Poppy-Approval` header, not at the order's own
address, which refuses it with 400; the payment of step 6 is still
handed in at `/orders/<id>`. Scout's run of pass p32-1h and the
community agent's run of pass p32-6h went through this exchange with
the real wallet; its refusals have run on stand-ins only.

*Note of 2026-12-25 (phase 32, slice p32-7e):* in step 6, when the
wallet's answer to the payment request does not arrive (for example the
run's time limit, or a relay or session that ended), Scout no
longer takes that as a refusal. It looks for the payment on the network,
reading only: a Transfer of exactly the amount of the token from the
account to the payee, in a block after the one it read just before
asking the wallet. It hands in a payment only when it finds exactly one.
A transfer of the same amount from the same account to the same payee
made for another reason in those minutes would be taken for the payment
if it were the only match. Pass p32-7f saw a payment approved after the
run stopped waiting found this way and the order completed, and a
second one found after its order had ended and refused by the shop.

### 5.1 The approval message, with readable terms

Phase 30's approval signed two digests (of the terms and of the
summary), so a card could show neither the amount nor the payee. This
version puts the terms that matter in the message itself:

- Domain: name "Shiba Wallet personal-agent approval", version "0.2",
  chainId 11155111. No verifyingContract, because no contract is
  involved. The chain id makes the wallet's existing rule apply: a
  typed-data request for another chain than the active one is refused
  (parseTypedDataV4, app/src/wallet/walletconnect.ts).
- Type `PersonalAgentApproval` with these fields, in this order:
  `company` (string), `shop` (string), `operationId` (string),
  `revision` (string), `item` (string), `quantity` (uint256), `token`
  (address), `amount` (uint256), `payee` (address), `expiresAt`
  (uint256, unix time), `termsDigest` (bytes32).
- `termsDigest` is the hash of the complete terms in a canonical JSON
  form, so that anything in the terms that has no field of its own is
  still bound by the signature.

As built in slice 6a (commit 5709793), four things are worth knowing:

- The company's and the shop's names are members of the terms, so the
  digest binds them as well as their own fields do.
- The operation's `summary` is not signed. It is the company's wording
  and may be reworded without a new revision (the protocol allows that);
  the card is built from the signed fields, never from the summary.
- The wallet cannot check `termsDigest` against the readable fields. It
  receives the typed-data request only, not the terms the digest was
  computed from. Only the shop can, and it does: it rebuilds the whole
  message from its own record of the order and accepts a signature over
  exactly that. A dishonest agent that changes a readable field
  therefore gets a signature the shop refuses, and one that changes the
  digest alone gets the same. What the user reads is what the shop
  holds, or the purchase fails.
- The approval travels to the shop in the protocol's `Poppy-Approval`
  header, with the members the protocol defines (`operation_id`,
  `revision`, `approver` as the String "user", `approved_at`) and three
  members of this project's own, prefixed `shibawallet.`, that carry the
  signature. The protocol tells a company to ignore members it does not
  know, so a company that knows nothing of the extension would read an
  ordinary approval.

The card is shown only when the request's own type definition matches
this one field for field, the rule the permit and ERC-3009 summaries
already follow. Anything else gets the generic card.

### 5.2 What the approval card says

- The title: "Purchase approval (personal agent, demonstration)".
- The company, the shop and the item, each labelled as what the request
  names (slice p32-7c), with a plain statement that the names are what
  the request says and that the wallet cannot check who is behind them or
  what will be delivered; the connected app's identity from WalletConnect
  is shown by the sheet as for every request.
- The quantity.
- The price in the token's units, and the payee in full, with the
  contact's name when it matches a saved contact exactly.
- The expiry, and a warning when it has passed or is far away. Since
  slice p32-1g the card reads the time again every five seconds while it
  is open, so the relative time counts down (seen in pass p32-1h) and
  the expired warning can appear on an open card (not yet seen on this
  card).
- What signing does and does not do: "Signing approves this purchase on
  these terms. It does not pay. A payment request should follow. If it
  comes as a batch request on this connection, the wallet says whether it
  matches these terms; about a payment asked for in any other way, the
  wallet says nothing."
- A warning when the token is one the wallet does not track.

### 5.3 What ties the payment to the approval, and what does not

The wallet remembers the terms of each approval the user signed, for the
connection and the account that signed it, in memory only. As slice
p32-7b records, they are forgotten when the connection ends, when the app
restarts, and beyond 20 approvals for one connection and account or 50
connections and accounts, the oldest first
(app/src/demo/agent-purchase/payment-line.ts). When a wallet_sendCalls
request arrives it says "matches" only when the request is exactly one
call, to the approved token, encoding a transfer of the approved amount
to the approved payee, from the approving account, before the expiry,
on the network the approval names (slice p32-7b), for an approval not
yet paid; the same payment asked for again gets a warning that
approving it pays a second time (seen in pass p32-7h). This is a
statement on the card, not a block: the user decides, as everywhere in
the sheet. The line names the
amount and the payee in the wallet's own words; the item, which the
request wrote, comes last, after the label "Item, as the request names
it:", and nothing the wallet writes follows it (slice p32-7c), so an item
written to read like an assurance from the wallet still reads as the
request's words. A line too long for the sheet is never left out: the
item is shortened first, and a list of differences that is itself too
long is replaced by a fixed warning that the payment does not match.

On the shop's side the payment is tied to the order by the account, the
token, the amount, the payee, the time, and by accepting a transaction
once only. This is weaker than a binding inside the transaction: two
orders of the same amount from the same account can be told apart only
by order of arrival. The protocol defines no binding (phase 30 found
this, docs/PERSONAL_AGENT_DECISION.md), and inventing a stronger one is
outside a demonstration. The limitation is stated in section 11.

## 6. Path 2: x402

x402 is summarised in docs/PERSONAL_AGENT_PROTOCOL.md, section 6.3, from
the specification at the commit pinned there: the server answers 402
with a `PAYMENT-REQUIRED` header listing what it accepts (a scheme, a
network, an amount in base units, an asset, a payee, a time limit); the
client repeats the request with a `PAYMENT-SIGNATURE` header; the server
verifies, settles, and answers with `PAYMENT-RESPONSE`. A company may
run the verifying and settling itself. The exact shape of each message
is taken from the specification's files at the pinned commit when the
shop is built, and the builder cites file and line; it is not restated
here from memory.

**The method chosen: the default one, a transfer authorisation
(ERC-3009).** The user signs a `TransferWithAuthorization` for the exact
amount to the company's payee, valid for a few minutes, and the company
submits it to the token contract and pays the fee.

Step by step:

1. Scout asks the shop to buy an item with x402. The shop answers 402
   with its payment requirements.
2. Scout builds the `TransferWithAuthorization` from them (from: the
   user's account; to: the payee; the amount; a window of a few minutes;
   a random nonce) and sends it to the wallet as eth_signTypedData_v4.
3. The wallet shows the ERC-3009 card of commit fbd1b26: the token, the
   account the tokens leave, the recipient (with the company's name from
   contacts), the exact amount, the window, and the warning that this
   signature moves tokens. The user signs.
4. Scout repeats the request with the signed payload.
5. The shop verifies the signature against the account (through
   ERC-1271 when the account has code, as a smart account does; by
   recovering the signer when it has none, as a regular account does),
   simulates the transfer, submits it with the company's key, waits for
   inclusion, reads the receipt, and answers with the order's receipt.
   *Note of 2026-12-26 (phase 33, slice p33-22c):* the token's record
   that the authorisation was used is read as of the block that included
   the settlement, not at the newest block a node reports. On pass
   p33-22b the shop refused an order the buyer had paid, because its
   read at the newest block said the authorisation was not yet used;
   the explanation taken, inferred and not observed, is that a public
   node answered that read from a server one block behind. A
   node that cannot serve the block within about 30 seconds now leaves
   the order open, neither paid nor refused, until a later look can read
   it (demo/agent-purchase/README.md, "Path 2: the settlement
   submitter").

As built in slice 6a, the engine's module does the first of these and
hands the shop the rest: it checks the payload against the shop's own
requirements (exact payee and amount, the window, the account's
signature, the balance, and that the nonce is unused) and returns the
settlement call ready to submit. Simulating that call, submitting it,
and refusing a second use are the shop's work (slice 6b). The token's
EIP-712 name and version, which the signed message depends on, are read
from the token itself on the network; the module's tests use the values
of the standard's example.

**Why this method.** It is x402's default, it shows the card built in
Part 1, and it is the sharpest contrast with Path 1 (one signature, the
company pays the fee).

**What was proven, and what is not yet.** The design began with a smart
account as the payer. Its signature is not the 65-byte kind, so the
company calls the token's variant of `transferWithAuthorization` that
takes the signature as bytes and checks it through ERC-1271. Circle's
contract does this (contracts/v2/EIP3009.sol at the commit cited in
typed-data-summary.ts). Phase 30 saw the transfer succeed for a deployed
smart account in simulation on Ethereum Sepolia; the same simulation
showed that the token does not accept a signature in the ERC-6492
wrapper, so the paying account must already be deployed. On 2026-12-19
the first live settlement of Path 2 was included on Ethereum Sepolia,
from Account 1's Kernel v3.3 smart account, submitted by the company's
account (docs/phases/phase-31.md, "p31-8b"). Fallback A below was
therefore not needed.

The x402 specification itself describes a 65-byte signature for this
method, that is, a regular account as the payer (the former Fallback B).
Phase 32 builds it as an option alongside the smart account, not in its
place:

- Slice p32-3a: the engine verifies a payment from a payer without code
  by the token's own rules (exactly 65 bytes, an s in the lower half of
  the curve order, a v of 27 or 28, and a signature that recovers to the
  payer), and says which kind of payer it verified. A read-only
  simulation on Ethereum Sepolia on 2026-12-20 (scripts/prototypes/
  personal-agent/regular-account-authorization.mjs, with a balance set by
  a state override) showed the token accepting such a signature through
  both its bytes function and its v, r, s function, and refusing the
  forms the engine refuses. Nothing was settled.
- Slice p32-3b: the demonstration's `--payer regular` (Path 2 only, with
  the real wallet). Scout proposes only `eth_signTypedData_v4`, accepts
  only a connection whose account the node reports to have no contract
  code, refuses a connection made as the smart account, and hands the
  shop only a 65-byte signature; the shop prints the kind of payer the
  engine verified. The company's submitter settles the 65-byte signature
  through the same bytes function, with no change. The app needs no
  change: a regular-account connection signs this typed data with the
  account's own key (65 bytes, v of 27 or 28) and shows the built-in
  ERC-3009 card with a "Signing account" row. demo/agent-purchase/
  README.md, "Paying with the regular account", has the details.

- Pass p32-3c (2026-12-20, docs/phases/phase-32.md): the first real
  settlement from a regular account. In Expo Go on the Android emulator,
  the app signed the authorisation with Account 1's regular account,
  0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F; the shop printed that it
  verified it "as a regular account (no contract code at the address; the
  signature recovers to it)"; the company's account sent transaction
  0x59e4555b7b78f1f03a09678829656a053ee27b712ec32046e49a14e53bcc41ae,
  included in block 12380051 with status 1, which calls the bytes form of
  `transferWithAuthorization` with a 65-byte signature whose v is 27 and
  whose s is in the lower half of the curve order, and 0.25 test USDC
  moved from the regular account to the payee.

- Pass p32-5e (2026-12-21): x402's own reference facilitator and resource
  server, at the pinned commit and inside a macOS sandbox with no key
  (this project's forwarder passes seven read methods to a public node,
  and this project's signer holds the company's key and settles only the
  run's one payment; slice p32-5d), verified and settled a payment the
  user signed on the phone, first from the regular account (transaction
  0xb2f55295…3af7, block 12381840, a 65-byte signature) and then from
  the smart account (0x441db8cc…b3ac, block 12381864, 86 bytes, checked
  through ERC-1271), 0.25 test USDC each. By one reading and one
  offline observation, x402's server does not tie a payment to an order
  (p32-5c, finding 2); an ERC-3009 authorisation names no order, and
  this project's shop is alike in that.

Not yet proven for the regular account: a run with a kept connection, the
one-wei fee cap or the lost-answer trial; an account with an EIP-7702
delegation; a smart account that is not yet deployed (the 65-byte rule);
a real phone or iOS. Those have run only on the stand-ins, whose token
applies the rules read and simulated above. In a development build the
ERC-3009 card was signed once, with a throwaway wallet's regular account
that held no test USDC, so the shop refused it and nothing was settled
(pass p32-4a). Each payer's settlement has run live more than once, in
Expo Go on the Android emulator only: the smart account's in phase 31
(p31-8b, p31-9f) and in passes p32-1h and p32-5e, the regular account's
in passes p32-3c and p32-5e.

The fallback that was kept in reserve, and is not built:

- Fallback A: the transaction-proof method, in which the account pays
  by its own transaction and signs a statement that binds the
  transaction to the request. Its signature check ran live in phase 30.
  It costs the contrast (the user pays the fee again) and needs a plain
  personal_sign card.

## 7. The seam in the engine

Each protocol is one module behind one interface, in the manner of the
bridge providers (BridgeProvider and BridgeRegistry in
packages/chains-evm/src/bridge/), which is the engine's best-developed
plug-in seam. The interface is the lasting part; the two modules can be
deleted without touching it.

The interface as built in slice 6a (commit 5709793,
packages/chains-evm/src/agent-payments/types.ts, which is the reference;
this is its outline):

```ts
/** What a purchase costs and who is paid, in one shape for every protocol. */
interface PurchaseTerms {
  protocol: string;            // the module's id
  chain: string;               // CAIP-2
  asset: string;               // CAIP-19
  amount: bigint;              // base units
  payee: string;
  payer: string;
  validAfter: number | null;   // unix time, when the message carries one
  expiresAt: number | null;    // unix time
  merchant?: { company: string; shop?: string };
  item?: { description: string; quantity: bigint };
  reference: { id: string; revision?: string } | null;
}

interface AgentPaymentProtocol {
  readonly id: string;
  readonly label: string;
  /** Wallet side: recognise a typed-data request of this protocol; null when it is not one. */
  readSigningRequest(request, context: { signer }): PurchaseTerms | null;
  /** Wallet side: do these calls pay exactly these terms? A statement, not a block. */
  matchesPayment(terms, calls, context: { sender, now }): boolean;
  /** Agent side: the requests to put to the wallet for a merchant's answer, in order. */
  buildWalletRequests(answer: MerchantAnswer, context): AgentWalletRequest[];
  /** Agent side: what to give the merchant after the wallet answered one request. */
  handBack(answer, request, walletResult, context): AgentHandBack;
  /** Merchant side: check evidence against the merchant's OWN offer. */
  verify(offer: MerchantAnswer, evidence, context: { transport, now }): Promise<AgentPaymentVerification>;
}
```

It differs from the sketch this section first held in five ways, each
forced by one of the two protocols:

- One answer from a merchant can lead to several wallet requests (Path 1
  has two: approve, then pay), so the agent's side returns a list, and
  each request says whether it approves or pays.
- Handing the result back is a step of its own, because the two
  protocols carry it differently (a header in both, but a second
  hand-back of a transaction hash in Path 1).
- The merchant's check takes the merchant's own offer, not terms
  rebuilt from what the agent sent. This is the rule that makes a
  dishonest agent harmless, so the interface makes it the only way.
- The terms gained `validAfter` (x402's authorisation has a start) and
  the reference became an id with an optional revision, or nothing
  (x402's signed message carries no order id at all).
- The wallet's two questions take the signing account and the time,
  which the sketch left out.

The built-in ERC-3009 card of commit fbd1b26 always wins over a
module's summary of the same message: the x402 module reads an ERC-3009
request into terms, but the wallet shows its own card for it. That is
intended, because the built-in card carries the warnings.

A registry holds the modules by id, refuses duplicates, and is what the
wallet, the agent and the shop all ask. The same module therefore serves
all three sides, which keeps them from drifting apart, and each module's
checks can run all three sides against one another without a phone or a
network.

Adding a third protocol later (for example AP2, which phase 30 also
read about) means writing one module and registering it.

## 8. What changes in the app

Three things, all small, and two extension points that stay.

**Extension points (part of the wallet, they stay):**

1. In app/src/wallet/typed-data-summary.ts: a list of additional
   summarisers, asked after the built-in exact matches and before the
   generic card. A summariser returns a summary or nothing. It can only
   change what is displayed; it cannot change what is signed, and the
   raw message stays visible below the card as today.
2. In the approval sheet's handling of wallet_sendCalls: a list of
   annotators that may add one line to the payment card.

**The demonstration module (removable):**

3. A folder of its own under app/src/ that registers one summariser
   (the Path 1 approval card) and one annotator (the "matches the
   purchase you approved" line), both through the engine's seam. In
   phase 31 they acted only while one switch in the Developer section of
   Settings, "Personal-agent demonstration", was on (off by default).
   Since phase 32 (slice p32-7b, the Chairperson's decision of
   2026-12-25) there is no switch: they act on every request on a
   network where the existing readiness table
   (app/src/config/readiness.ts) allows them, that is on test networks
   only, and on no main network.

No new screen is planned for the first version. The demonstration
happens in the approval sheet the user already knows, which is the more
honest picture of how such a request would arrive. A screen that lists
what the agent bought can be added later inside the same folder.

Until phase 33 the card's and the line's sentences were in English in
both languages, like the permit and ERC-3009 summaries, whose sentences
come from the wallet module and are not in the language files. *Note of
2026-12-25 (slice p33-26):* the card and the line now speak the app's
language. Their sentences and row labels are entries of the app's
string tables (app/src/i18n/en.ts and es.ts), inside the module's
marked block, so that removing the module removes them too; the English
entries are the English texts of before, word for word, and the Spanish
ones are drafts that no native speaker has reviewed. The company, shop
and item names stay as the request wrote them, after a label, and in
the payment line the item still comes last, in both languages. The
times and the amounts in base units that the card and the line take
from the wallet's shared formatters stay in English in Spanish (for
example "(in 10 min)"), as they are on the built-in cards.

## 9. Removing it

The Chairperson's answer to R2 makes this a requirement, so it gets a
check of its own.

- The demonstration's code lives in these places only (the list in
  scripts/ci/check-removable-modules.mjs is the reference): the module
  folder in the app, and its check app/scripts/check-agent-purchase-app.mjs;
  the two
  protocol modules in the engine
  (packages/chains-evm/src/agent-payments/personal-agent.ts and
  x402-exact.ts); those modules' tests and their shared helper
  (packages/chains-evm/test/agent-payments-personal-agent.test.ts,
  agent-payments-x402-exact.test.ts and agent-payments-helpers.ts, a
  place slice 6a added to this list); the shop and the agent in a folder
  of their own at the top of the repository, outside app/ and packages/;
  and this document with the walkthrough. The seam itself (types.ts,
  registry.ts, util.ts and agent-payments.test.ts) stays.
- Outside those places, every line that refers to the demonstration sits
  between a pair of marker comments. There are few: the registration in
  the app, its readiness entry (and, until slice p32-7b, the switch in
  Settings), the
  registration of the checks in the runner, and the modules' export
  lines in the engine. Since phase 32 the prototypes that run other
  people's code against the demonstration
  (scripts/prototypes/personal-agent/validator/, x402-reference/ and
  community-agent/) hold such blocks too.
- A check in the runner proves it statically: no file outside the
  demonstration's folders imports from them or names them, except
  between markers.
- Once, at the rehearsal (step 9), the removal is really carried out in
  a throwaway worktree: the folders and the marked lines are deleted and
  the full runner must pass. The result is recorded. *Note of
  2026-12-25:* it passed at the rehearsal (p31-9e) and again for slice
  p32-7b, whose builder deleted the module on a copy and found the build
  and the whole runner passing without it.

The fixes of Part 1 and the two extension points are not removed with
it. They are improvements to the wallet.

## 10. Where the code goes, and the order of work

- `demo/agent-purchase/` at the top of the repository: `shop/`,
  `agent/` (the body and its brains), `stand-ins/`, a README, and their
  checks, and since phase 32 `trials/` (the wallet trials, the
  lost-answer trial and the measurement of the model brain). It
  has its own package file for the two libraries only it needs (the
  WalletConnect client for a connecting app, and Anthropic's software
  kit for the model brain), so neither becomes a dependency of the app
  or the engine. The WalletConnect client is already on disk as a part
  of the app's wallet kit; whether the agent can use that copy or needs
  its own is settled when it is built. *Note of 2026-12-19 (slice 6c):*
  settled: the agent loads the app's installed copy (version 2.25.0) at
  run time and refuses any other version; the demonstration's package
  file lists only Anthropic's software kit.
- `packages/chains-evm/src/agent-payments/`: the interface, the
  registry, and one file per protocol.
- `app/src/demo/agent-purchase/`: the module of section 8.

Step 6 of the plan, in slices:

- 6a. The engine's seam and the two modules, with checks that run the
  wallet side, the agent side and the merchant side of each protocol
  against one another offline.
- 6b. The shop and the agent's body with the scripted brain, and a
  stand-in for the wallet that signs with the public test phrase's
  account. With it both paths run from end to end on the Mac with no
  phone and no network, as a check in the runner.
- 6c. The agent's WalletConnect client, and the first pairing with the
  app on the emulator. This is also the first look on a device at the
  ERC-3009 card of commit fbd1b26.
- 6d. The model brain, checked offline against a stand-in for the model
  service. A run with a real model waits for the key.

Step 7: Path 1 in the app (the two extension points, the module, the
card, the matching line), then Path 1 live on the emulator.

Step 8: the live trial of the Path 2 settlement first, then Path 2 live
on the emulator.

Step 9: the rehearsal, the removal trial, the walkthrough in
docs/DEMO.md, and the leadership refresh of feature 100.

## 11. What the demonstration does not prove

- **It is not a product feature.** No real company speaks either
  protocol to this wallet, and the Personal Agent Protocol has no signed
  approval of its own; the approval message here is this project's
  extension. Code written by others has spoken to the wallet since phase
  32: x402's own reference facilitator and resource server (p32-5e) and
  the protocol's community agent (p32-6h), each pinned, run on the
  development Mac and on a test network; neither is a company.
- **The company's name on the card is unverified.** Anyone can send a
  request that names "Shiba Supply Co." Knowing who is asking is the
  unsolved half of the problem, and the card says so. Since slice p32-7b
  any app connected on a test network gets the card for a request of
  this type, so the card labels the company, the shop and the item as
  what the request names (slice p32-7c).
- **The payment is tied to the approval loosely** (section 5.3).
- **x402 as specified expects a regular account** for its default
  method. Paying from a smart account works because of how Circle's
  token checks signatures, not because the specification says so, and it
  works only for tokens that do the same.
- **Nothing here uses a mandate.** The agent holds no key that can move
  money. Every purchase needs the user's approval on the phone. A
  session key held by the agent (shape C of the evaluation) stays a
  no-go with the policies deployed today, because they cannot add
  amounts up (docs/PERSONAL_AGENT_DECISION.md).
- **Test network only.** Fees, congestion, and a bundler that is slow or
  refuses are not represented.
- **A model brain shows that the tool list is usable by a model**, not
  that an agent can be trusted with purchases. The safety of the
  demonstration rests on the body's tools and on the user's approval,
  not on the model behaving well. *Note of 2026-12-25:* phase 32
  measured the model brain on stand-ins (p32-8b, p32-8d): Claude Opus 5.5
  followed none of twenty hostile shop texts written by this project in
  200 runs, and all twenty runs with an honest shop bought correctly, for
  4.73 US dollars. That speaks for those texts, that model and its
  settings only; no text written by a person practised at this, and none
  improved step by step against the model's answers, has been tried, and
  the body stopped nothing in either batch because the model never asked
  for anything wrong.

## 12. Open points

Decided by the CTO unless marked for the Chairperson.

- How the pairing link reaches the emulator in front of an audience.
  Planned: pair once before the presentation; the session stays. A deep
  link for pairing is a change to the wallet with its own risks and is
  not planned.
- Whether Account 1's smart account holds enough test USDC and test ETH
  for the rehearsals. To be read at step 6c; not checked yet. *Note of
  2026-12-19 (slice 6c, the first pairing):* read from a public node
  after the first purchase: 21.732246 test USDC and about 0.01225 test
  ETH, with every catalogue price under one test USDC and the fee of
  the one payment made far below a thousandth of a test ETH.
- The prices and the catalogue's wording.
- Read from the network at step 6c or 8, not known yet: the EIP-712
  name and version that Sepolia's USDC reports, which the Path 2
  message must carry exactly. *Note of 2026-12-19 (slice 6c, the first
  pairing):* the shop read the name "USDC" and the version "2" from a
  public node, the wallet signed a message carrying them, and the
  shop's trial run of the transfer passed.
- Found at the first pairing (2026-12-19), to be settled in step 8: the
  Path 2 message is valid for two minutes from the moment the agent
  asks, and that ran out once while the wallet's result sheet of the
  Path 1 payment was still in front. The shop's limit is to be made
  longer for the demonstration, or the presenter told to tap "Done"
  first. *Note of 2026-12-19 (slice 8a and the first live settlement):*
  the run with the real wallet now gives the Path 2 message 300 seconds
  by default (`--x402-time-limit`, 120 to 540); with the Path 1 result
  sheet closed by "Done" first, that was enough.
- Which version of Circle's contract Sepolia's USDC runs is not
  established by reading Circle's repository. Phase 30's probe found
  the bytes-signature function's selector there; the live trial of step
  8 is the proof. *Note of 2026-12-19 (the first live settlement):*
  proven once. The company's account submitted transferWithAuthorization
  with a bytes signature made by Account 1's Kernel v3.3 smart account,
  and Sepolia's USDC moved the 0.25 test USDC (transaction
  0xd79b95e9…c803, block 12373291, re-read on a second node;
  docs/phases/phase-31.md, "p31-8b"). Which version of the contract that
  is has still not been established.
- For the Chairperson, when the model brain is ready: the key
  (docs/phases/phase-31.md, the answer to R4). *Note of 2026-12-19:* the
  Chairperson provided it, and four runs with a model were made on
  stand-ins (the same file, "p31-qa").
- For the Chairperson, after the rehearsal: whether anything is proposed
  to the two projects upstream. *Note of 2026-12-19:* asked again by the
  Chairperson and answered by the CTO (docs/phases/phase-31.md, "The
  Chairperson's message of 2026-12-19 on the key and on posting
  upstream"); nothing is posted, and the exact text of any post is shown
  to the Chairperson first.

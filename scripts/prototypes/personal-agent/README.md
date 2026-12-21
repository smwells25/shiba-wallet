# Personal Agent Protocol prototype (phase 30)

This folder holds throwaway prototype code for phase 30, the evaluation of
the Personal Agent Protocol ("Poppy") with the wallet. It is step 3 of the
plan in `docs/PERSONAL_AGENT_PROTOCOL.md` (section 9), run under the
conditions of `docs/PERSONAL_AGENT_THREATS.md` (section 9). Its purpose is to
learn what does not fit, not to ship anything. Nothing here is part of the
app or the engine: nothing under `app/` or `packages/` was changed for it, no
dependency was added, and the scripts are not registered in
`scripts/ci/suites.mjs`, so `npm test` does not run them.

## What is here

- `approval.mjs`: the first slice, shape A of the evaluation (the wallet as
  the user's signer for an approval). It runs a mock company and the
  community client in one process, has the wallet's engine sign an approval
  of an operation in two ways, carries the signature back to the company in
  two ways, verifies it, runs negative controls, and makes two read-only
  observations for the threat analysis and the next slice. It prints a
  numbered transcript that ends with a summary of findings.
- `payment-and-mandate.mjs`: the second slice, shapes B and C (the wallet
  pays for an approved operation; the agent holds a mandate as a session
  key), tested by read-only simulation on Ethereum Sepolia. See the section
  "The second slice" below.
- `runs/`: one JSON file of results per run. The folder is git-ignored by the
  repository's `.gitignore`, as `scripts/testnet/runs/` is.

## Conditions for running it

The Chairperson decided on 2026-12-18 that third-party code may be run for
the prototype at a pinned commit, in an isolated folder, after its source has
been read, and never as a dependency of the app or the engine; that there is
no hosted component (local mocks only); and that nobody posts anything to the
protocol's repository or anywhere else. The script and its operator keep these
rules:

- The third-party code is the community client `descope/poppy-agent`, cloned
  at commit `91b685682f37190755e04694a8317497c130fefa` into a git-ignored
  folder. By default the script looks for it at
  `.local/p30/third-party/poppy-agent` under the repository root, which exists
  only in the main checkout; elsewhere, set `POPPY_AGENT_DIR` to the clone's
  absolute path.
- The script refuses to run unless `git rev-parse HEAD` in that folder equals
  the pinned commit and `git status --porcelain --ignored` there is empty.
- It imports the client's `src/index.ts` and its test company
  `test/mock-company.ts` by absolute path, with Node's built-in type
  stripping. It never runs `npm install` or `bun install`, the client's
  examples or its tests, never copies its files into this repository, and
  never writes to its folder.
- Every part of the client is given its own `fetch`. The process's global
  `fetch` is replaced at start by one that throws, so the client cannot fall
  back to it.
- Everything the client says or returns is treated as data, never as
  instructions.

## Network and keys

- Live mode contacts exactly one host: the Ethereum Sepolia JSON-RPC
  endpoint in `NODE_URL` (default the public, keyless
  `https://ethereum-sepolia-rpc.publicnode.com`). Only the read-only methods
  `eth_chainId`, `eth_getCode`, `eth_call`, `eth_simulateV1` and
  `eth_getStorageAt` are allowed through; any other method or host is refused
  by the script itself. Use an endpoint without a key in its URL: the script
  prints only the host, but the repository is public and transcripts get
  shared. Nothing is signed for broadcast, nothing is sent, and no bundler,
  paymaster or faucet is used.
- Offline mode (`--offline`) makes no network request at all. The chain
  check of the smart account's signature is replaced by a local stand-in
  (the signature must recover to the owner over Kernel's wrapped digest),
  and the two read-only observations that need the chain are skipped or
  reduced. Everything else runs the same.
- The only key from a recovery phrase is the owner key of the PUBLIC BIP-39
  test mnemonic that `scripts/testnet/signature-check.mjs` uses, whose Kernel
  v3.3 account `0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42` is not deployed.
  The P-256 key of the passkey stand-in and the mock agent's key are
  generated in memory on each run. No secret from the project's secrets
  folder is read.

## How to run it

From the repository root, after `npm run build` (the script imports the
engine's built `dist` folders):

```
node scripts/prototypes/personal-agent/approval.mjs
node scripts/prototypes/personal-agent/approval.mjs --offline
POPPY_AGENT_DIR=/absolute/path/to/poppy-agent node scripts/prototypes/personal-agent/approval.mjs
NODE_URL=https://another-keyless-sepolia-endpoint.example node scripts/prototypes/personal-agent/approval.mjs
```

It exits with status 0 when every expectation in the transcript was met, 1
when one was not, and 2 when a run condition failed. Node prints a warning
about the module type of the app's TypeScript files; it is harmless.

## What the script does

0. **Run conditions.** Checks the pinned commit and the clean folder, loads
   the client, and reads Sepolia USDC's address and decimals from the
   wallet's own token list (`app/src/wallet/tokens.ts`).
1. **The mock company.** The client's `MockCompany` (protocol version 1.0,
   with a working OAuth server) answers `example.com`, `auth.example.com`
   and `api.example.com` in memory. A router of ours forwards everything to
   it except `POST https://api.example.com/v1/purchases`, which it answers
   itself. The client accepts that address as a destination because it lies
   under the OpenAPI server URL the mock's description lists. Our endpoint
   answers `403 approval_required` with an operation whose terms name the
   chain (CAIP-2), the token address, an amount in base units and a payee,
   and on the retry checks the approval and its signature. Before anything
   else, the wallet's smart account and its passkey stand-in are registered
   with the company, out of band, because the protocol defines no
   registration.
2. **The personal agent.** The client signs in with Direct Sign-In the way
   its own tests do, asks for purchases, and receives the operations.
3. **The wallet.** Functions in the script, using only the engine's built
   packages, show a review as text (marking each line as either coming from
   the company through the agent, which the wallet cannot check, or checked
   by the wallet), and sign the approval (a) as the Kernel v3.3 smart account
   through ERC-1271, wrapped per ERC-6492, and (b) with a software P-256 key
   as a WebAuthn-style assertion. The step also shows what the app's present
   typed-data parser and summary make of the approval.
4. **Carrying the signature.** Carrier (i): the client's own `approval`
   option plus a separate header of ours, `shiba-approval-signature`.
   Carrier (ii): a hand-written `Poppy-Approval` header with extra members
   whose names start with `shibawallet.`. Carrier (ii) is also sent to the
   client's unmodified `/v1/exchanges` endpoint, and one request shows what
   the client does when given both its `approval` option and a hand-written
   header.
5. **The company verifies,** recomputing the digest from the terms it issued:
   (a) through the engine's ERC-6492 verifier against the live chain (or, if
   the node does not serve `eth_simulateV1`, through the deployless validator
   route of `signature-check.mjs`), and (b) with the registered public key,
   relying-party id and origin, without any network. It records what it had
   registered, the requests it made and the time each verification took.
6. **Negative controls,** each of which must be refused: no signature; the
   agent alters the amount between the company and the wallet; a signature
   for revision r1 presented for r2; a valid approval presented after its
   expiry; a smart-account signature made for another chain id; a flipped
   signature byte.
7. **Threat PA-A2, read-only.** Builds the ERC-3009
   `TransferWithAuthorization` typed data for Sepolia USDC, shows that the
   approval's domain separator and type hash differ from it and that the
   account rejects the approval signature for that digest, and shows what
   the app's typed-data summary would display for such a request.
8. **Probe for the next slice.** Computes the selectors of
   `transferWithAuthorization` in its `uint8 v, bytes32 r, bytes32 s` form
   and its `bytes signature` form, tells them apart with `eth_call` against
   Sepolia USDC (an unknown selector fails differently from one that reaches
   the function), and reads the proxy's implementation code for the
   selectors' four bytes.

## Design choices made for the prototype

These are inventions of this prototype, because nothing upstream defines
them. They are recorded here so that nobody mistakes them for a standard.

- **The approval message** is EIP-712 typed data with the domain name
  "Shiba Wallet personal agent approval (prototype)", version "0.1", and no
  chain id or verifying contract, so that no token, Permit2 or other
  contract computes the same domain separator. Its primary type is
  `PersonalAgentApproval(string company,string operationId,string
  revision,string expiresAt,bytes32 termsDigest,bytes32 summaryDigest)`. The
  expiry is signed exactly as the company wrote it, and the plain-language
  summary is bound as well as the terms, because the user reads both.
- **The canonical form of the terms** follows RFC 8785 (JSON
  Canonicalization Scheme) in manner: members sorted by name, no whitespace,
  strings and numbers as JavaScript's JSON serializer writes them. It was not
  checked against the RFC's test vectors. The terms digest is the keccak256
  of that text. Amounts are carried as strings of base units, because a JSON
  number above 2 to the power 53 loses precision in many readers.
- **The passkey stand-in** is a P-256 key in memory with the relying-party
  id `approval-prototype.invalid` (a reserved name, so no real domain is
  implied). The challenge is the approval digest itself, not Kernel's
  wrapper, because the company checks the key directly and not through the
  account. A real passkey needs a relying-party domain the project controls,
  which is a hosted component outside this evaluation.
- **Our endpoint does not validate the Session header or the access token.**
  It only checks that a Session header is present. The client's own mock
  company validates both on every other endpoint, but its checks are private
  to it and cannot be reused for an endpoint it does not know.

## Not verified by this prototype

- A real WebAuthn authenticator on a device: the assertion comes from a
  software key.
- Any company other than the mock: the behaviour seen at `/v1/exchanges` is
  that of the client's test company, not of any production company.
- Any main network, and any Sepolia node other than the one used.
- The approval as it would arrive in the app: no WalletConnect connection or
  deep link carries it; the hand-off from the agent to the wallet is a
  function call inside the script.

## The second slice: `payment-and-mandate.mjs`

The second slice tests shapes B and C of `docs/PERSONAL_AGENT_PROTOCOL.md`
section 7 against the real contracts on Ethereum Sepolia, without sending
anything. It loads no third-party code: the community client is not needed,
and the x402 specification files are only read.

### Technique

Every on-chain step is an `eth_simulateV1` request, the technique of
`scripts/testnet/subscription-keeper.mjs dry-run`. The simulations run
against the deployed EntryPoint v0.7, Kernel v3.3, ZeroDev's permission
modules (CallPolicy, TimestampPolicy, GasPolicy, RateLimitPolicy and
ECDSASigner) and Circle's Sepolia USDC. The account is the public test
mnemonic's undeployed Kernel v3.3 account
`0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42`; each simulation deploys it
in its first block. State overrides set the account's USDC balance (the
token's balance mapping at storage slot 9, as the keeper uses, checked
through `balanceOf` inside the simulation) and the ETH balances of the
account, the owner address and an arbitrary relayer address. Block times
are chosen per simulated block, starting 30 minutes after the latest real
block, and each block carries the latest real base fee.

Two tiny read-only contracts are placed by state override at made-up
addresses, to read an address's ETH balance and code size inside a
simulated block. Their bytecode is written out in the script's comments.

A small transport answers `eth_call` on top of a simulated prefix, so that
the engine's own readers (`readKernelPermissionState`, `readSessionSigner`,
`readSubscriptionState`) can read simulated state.

Every `handleOps` call is made by an arbitrary address with no relation to
the account, not by a bundler. That is what a key holder that submits its
own operations does. Reverts are named only when their four-byte selector
equals the keccak256 of a candidate error signature, so a wrong candidate
can produce no name, never a wrong one.

### Network, keys and the x402 files

- The script contacts only the Sepolia endpoint in `NODE_URL` (the same
  default as the first slice). It allows the first slice's read-only
  methods plus `eth_getBlockByNumber`, which it uses to read the latest
  block's time, gas limit and base fee. The process's global `fetch` throws.
- Keys: the owner key of the public test mnemonic, and session keys that
  the script generates in memory on each run, standing in for the agent's
  key. Only the session key's address is handed to the wallet's functions,
  as in the ERC-7715 pattern.
- The x402 specification files `specs/schemes/exact/scheme_exact_evm.md`
  and `specs/schemes/exact/scheme_exact_transaction_proof.md` are read from
  the clone named by `X402_DIR`. The default is
  `.local/p30/third-party/x402` under the repository root, which exists
  only in the main checkout. The script uses them only if
  `git rev-parse HEAD` there equals the pinned commit
  `60254227619f7a4e9d4462db1d40e31f23f813fa` and `git status --porcelain`
  is empty.
- Every sentence the transcript quotes from the files is checked verbatim
  against them at run time. The transaction-proof test vector (request
  object, binding bytes, EIP-191 hash, signature and recovered address) is
  parsed from the file and reproduced by the script's own canonical-JSON
  and binding functions. The vector's signature is only verified; its key is
  never used. Without the folder, these checks are skipped, and the
  transcript says so.

### How to run it

From the repository root, after `npm run build`:

```
node scripts/prototypes/personal-agent/payment-and-mandate.mjs
node scripts/prototypes/personal-agent/payment-and-mandate.mjs --offline
X402_DIR=/absolute/path/to/x402 node scripts/prototypes/personal-agent/payment-and-mandate.mjs
```

`--offline` makes no network request and runs only the parts that need no
chain: the x402 quotations and test vector, and the check of the longest
expiry the engine's ERC-7715 mapping accepts. The live run makes about 110
simulations and takes about two minutes. The exit statuses are those of the
first slice. Results go to `runs/` as with the first slice.

### What the script does

0. **Run conditions.** Checks the account, the chain, the Kernel
   deployment and the x402 folder, and reads the latest block.
1. **B1, a plain payment.** One owner-signed user operation deploys the
   account and transfers 1.5 USDC to the made-up payee. The step prints the
   USDC `Transfer` log and what a company needs to find it.
2. **B2, x402 `transaction-proof` in `signature` mode.** The step quotes
   what the payer must sign and send, and reproduces the test vector. It
   then builds the binding for an invented request, signs it as the
   account, and verifies it the way the specification tells a facilitator
   to: `ecrecover` first, then ERC-1271 in a simulated block after the
   deployment. The binding's transaction id is B1's user operation hash,
   standing in for a bundle transaction hash that a simulation does not
   have. The step ends with each requirement of the method that a smart
   account paying through a bundler has to meet, quoted.
3. **B3, ERC-3009 with a smart-account signature.** Sepolia USDC's
   `transferWithAuthorization` is called with the signatures the engine
   produces for the account: the deployed (validator-prefixed) form, the
   ERC-6492-wrapped form, a replay, the owner's raw signature in the
   `v, r, s` form, and a hostile authorization of 9,000 USDC to another
   address. A separate simulation tries the account while it is undeployed.
4. **B4, the same operation paid twice.**
5. **C1, a mandate.** The agent's key requests a grant through
   `grantToErc7715Request`, and the wallet maps it with
   `grantFromErc7715Request`. The grant allows USDC `transfer` only, to the
   payee only, at most 2 USDC a transfer, with one operation an hour, three
   operations, an expiry six hours after install, and the wallet's default
   fee budget for three payments at a review fee of 1 gwei. The step
   installs the grant and makes one payment with the agent's key.
6. **C2, each on-chain limit refusing:** over the cap, another recipient,
   another token, a second operation in the same period, an operation after
   the expiry, an operation beyond the count, a call to the account itself,
   and an operation after revocation.
7. **C3, batches.** The step searches for the smallest workable gas limits
   for batches of 1 to 100 transfers and fits a line. It then sweeps batches
   of 2 to thousands of 5 USDC transfers in one operation, under section
   7.6's example grant at a fee of 1 wei, until something refuses. It also
   checks by simulation how many transfers the wallet's default fee budget
   admits in one operation at the review fee.
8. **C4, the fee.** With a fee budget, the step submits operations at fees
   of 0 and 1 wei, an operation whose declared fee exceeds the remaining
   budget, and the same calls at a lower fee. Without a fee budget, one
   operation from an arbitrary submitter with a very high declared fee sends
   the account's ETH and its EntryPoint deposit to the submitter's
   beneficiary.
9. **C5, the session key and ERC-1271.** `isValidSignature` is tried with
   session-key signatures in four envelope forms, over an arbitrary digest
   and over B2's binding hash, with the owner's signature as a control.
10. **C6, revocation,** by owner-signed user operation and by a direct call
    from the owner address. The permission state is read back after each.
11. **C7,** a grant with no argument rules and no fee budget, which lets the
    whole balance go to an arbitrary address. The step also finds the
    largest expiry the engine's ERC-7715 mapping accepts.
12. **Summary.** For each item of section 11 of
    `docs/PERSONAL_AGENT_THREATS.md`, the step says whether this run settled
    it, partly settled it or did not touch it. It ends with a list of what
    only a live run with funds could add.

### Not verified by the second slice

- Anything a bundler does. No bundler was contacted, so its fee floor, its
  preVerificationGas, its size limits and its validation rules are unknown
  here. The preVerificationGas figure for a large batch is an estimate from
  calldata at EIP-2028 rates.
- Real inclusion, real balances and real block times.
- Whether a per-transaction gas cap applies to real Sepolia transactions:
  the node's `eth_simulateV1` accepted transactions far above 2 to the
  power 24 gas.
- Batches larger than the endpoint's request size allows. The public
  endpoint refused requests of about one megabyte, so the largest batch
  simulated is well below what the block gas limit would allow.
- Any facilitator implementation, any network other than Ethereum
  Sepolia, and any endpoint other than the one used.

## The third slice: `live-run.mjs`

The third slice runs shapes B and C for real, on Ethereum Sepolia, with a
throwaway wallet and small amounts of native test ETH. It shows what the
second slice's simulations could not: what ZeroDev's bundler accepts and
refuses, its fee floor, real inclusion and real transaction hashes, and
whether a public node serves the call traces that x402 needs for a payment
made by a smart account.

### The parties

- The user's account is the Kernel v3.3 smart account at index 0 of a
  throwaway BIP-39 phrase.
- The owner is the regular address at index 0 of the same phrase. It signs
  the account's own operations and sends the direct revoke of step 7.
- The company's payee is the regular address at index 1 of the same phrase,
  so every payment stays inside the throwaway wallet.
- The "other address" of step 5 is the regular address at index 2. It must
  receive nothing.
- The agent's session key is generated in memory when step 3 starts. Only
  its address reaches the wallet's functions. The key is never written to
  any file, the results or the transcript, so it ends with the process.
  Nobody can use the grant after the process ends, even though it stays
  installed until it is revoked or expires.

### The modes

The first argument chooses the mode. Without one, the mode is `plan`.

- `plan` reads the phrase file named by `MNEMONIC_FILE`. It prints the
  addresses, what the account and the owner must hold and why, what they
  hold now, and the funding commands for any shortfall. It reads the node's
  current fee. It contacts no bundler, signs nothing and sends nothing. With
  the public test phrase it prints a warning not to fund those addresses.
- `dry-run` runs the whole sequence of the live mode for the public test
  phrase, through the same code, against a simulated chain. Every node read
  and every bundler call is answered by `eth_simulateV1` on the public
  Sepolia node, with state overrides that give the account and the owner
  exactly what `plan` says they need. The bundler is a stand-in: its
  estimate and its inclusion are `handleOps` simulations, and the transcript
  marks each such replacement with `[SIMULATED IN THE DRY RUN]`. The public
  phrase's addresses at index 0 to 2 carry an EIP-7702 delegation on Sepolia,
  set by someone else, so the dry run removes their code by override. The
  dry run takes several minutes, because each read replays every simulated
  block so far.
- `live` runs the real sequence. It sends real operations.
- `revoke-only <permission id>` sends only the owner's direct revoke of
  step 7, for clean-up after an interrupted run. It needs no bundler.
- `sweep-only` runs only the sweep of step 8, for clean-up after an
  interrupted run. It needs the bundler and `SWEEP_TO`, and refuses an
  undeployed account.
- `new-phrase` writes a fresh random 12-word phrase to `MNEMONIC_FILE` with
  mode 0600. It refuses an existing file, and it never prints the phrase.
- `self-test` runs offline checks of the gates, the caps, the masking and
  the classification of bundler refusals, with stub transports. It uses no
  network, and the only files it writes are temporary ones that it deletes.

### The gates

`live`, `revoke-only` and `sweep-only` run only when both of these hold:
the mode is given as the first argument, and `PERSONAL_AGENT_LIVE=1` is set.
Any other value of `PERSONAL_AGENT_LIVE` except `0` is refused. Before
anything is signed, these modes also refuse:

- a `MNEMONIC_FILE` that is unset or missing; that lies in a folder named
  `.dev-wallet`, before or after links are resolved; that lies inside this
  repository or any other git work tree; that is not a regular file; or that
  other users can read (it must be 0600);
- a phrase that is not valid BIP-39 (its words are never printed);
- the public test phrase (`abandon ... about`);
- a phrase that derives one of the project's own wallets (the dev EOA, the
  dev Kernel account, the subscriber, the emulator's Account 1 Kernel and
  Account 4), so the dev phrase can never be used here;
- an owner, payee or other address that has code;
- a node, a second node or a bundler whose `eth_chainId` is not 11155111,
  and a bundler that does not list EntryPoint v0.7;
- a missing or malformed `SWEEP_TO`, the zero address, or the account
  itself as `SWEEP_TO` (live and sweep-only);
- a missing bundler (live and sweep-only).

`plan` applies the same file checks. It allows the public test phrase, with
the warning above.

### The caps

The script enforces these with its own arithmetic before every send. It
refuses to sign anything that would break them.

- **Value.** At most 0.0005 test ETH may leave the account other than to
  `SWEEP_TO`. Only executed operations count. The run plans to move 0.00025:
  0.0001 in step 2, 0.00005 in step 4, and 0.0001 in step 6 if the batch is
  accepted. A forbidden operation that the bundler accepts stops the run, so
  the most any path can move is 0.0003.
- **Fee per gas.** No operation or transaction is signed with a
  `maxFeePerGas` above 0.1 gwei.
- **Gas per send.** The sum of an operation's signed gas limits may not
  exceed: 2,000,000 for the payment that deploys the account, 6,000,000 for
  the install, 1,500,000 for a session-key operation, 1,000,000 for the
  sweep. The owner's revoke transaction may not exceed a gas limit of
  500,000.
- **Fee allowance.** Fees paid so far plus the new send's worst case (the
  EntryPoint v0.7 required prefund for an operation; gas limit times
  `maxFeePerGas` for a transaction) may not exceed 0.00185 test ETH. That
  is every planned send at its gas cap and the fee ceiling.
- **Funding.** From these, `plan` asks for 0.0023 test ETH in the account
  (balance plus EntryPoint deposit) and 0.0001 in the owner address (two
  revokes, one of them spare for `revoke-only`). Step 1 refuses to start
  with less.

### How the fee of a signed operation is held to the printed quote

Each operation is built, estimated and signed in memory by the engine's
`SmartAccountClient.sendCalls`. The caps run in its `beforeSign` hook, on
the complete operation, before the signature. Its `beforeSend` hook
captures the signed operation and stops the engine before submission, and
the transport the engine is given refuses `eth_sendUserOperation` as a
second guard. The script then:

1. prints the operation's gas limits, its fee fields and its worst case;
2. recomputes its userOpHash and checks that the signed fee fields equal
   the quote;
3. submits exactly that signed operation with `eth_sendUserOperation`;
4. checks that the bundler answers the same userOpHash.

Any change to a fee field would change the hash, so the fee fields of what
is sent are the printed ones. The fee quote is the app's: the node's
suggestion raised to twice the bundler's standard tier
(`pimlico_getUserOperationGasPrice`), as `quoteFeesOverFloor` in
`app/src/wallet/aa.ts` does. The owner's revoke is an EIP-1559 transaction
at the node's suggestion. Its signed bytes are the bytes sent, and the
node's answer must equal their hash.

### Refusals, stops and records

- A bundler's refusal is recorded word for word (masked), with its stage:
  `estimate` for `eth_estimateUserOperationGas` and `send` for
  `eth_sendUserOperation`. It is never retried with other parameters.
- A node's "rate limit exceeded" answer to a read is retried with the same
  parameters, up to five times with a growing wait. Sends and bundler calls
  are never retried.
- Anything unexpected stops the run and prints its state: what was sent,
  whether the permission is installed, the account's and the owner's
  balances, and the exact revoke and sweep commands. Examples: an operation
  that does not execute; a forbidden operation that the bundler accepts; a
  receipt that the second node does not confirm; a submission that gets no
  answer, whose outcome is then unknown.
- The nonce is read fresh for each operation, and each receipt is awaited
  and re-read on the second node before the next step.
- The results file in `runs/` is written after every step. It holds only
  public facts: addresses, hashes, amounts, gas and the bundler's answers.
  It never holds the phrase, a private key, the project id or the bundler's
  address. Every printed and recorded text is masked: the project id, the
  bundler URL, uuid-shaped strings and the path of every URL. Hashes and
  addresses are kept, because the slice exists to record them.

### The live sequence

1. **Pre-flight.** Checks the chain ids of both nodes and the bundler, and
   the Kernel v3.3 deployment. Checks that the factory's address for the
   owner equals the local prediction and that no party address has code.
   Reads the balances and checks them against what `plan` said. Records the
   bundler's answers to `pimlico_getUserOperationGasPrice` and
   `eth_maxPriorityFeePerGas`.
2. **Shape B.**
   - The step makes a mock operation with the first slice's schema
     (operation id, revision, terms, summary) and the EIP-712 approval
     digest. It signs the approval as the account (ERC-6492-wrapped,
     because the account is not deployed yet).
   - It checks that the payment matches the terms. One owner-signed
     operation then deploys the account and pays 0.0001 test ETH to the
     payee.
   - After the payment, it checks the approval through ERC-1271.
   - It builds x402's `transaction-proof` binding with the real bundle
     transaction hash and signs it as the account. It verifies the
     signature the facilitator's way: `ecrecover` (which cannot match a
     contract), then `isValidSignature` at the latest block. A binding with
     ten times the amount is refused.
   - For the facilitator's third step, it looks for the payment in the
     receipt alone. Since the Glamsterdam upgrade (on Ethereum Sepolia
     since 2026-10-06) every nonzero native transfer, internal calls
     included, emits a `Transfer`-shaped log from the system address
     `0xff…fe` (EIP-7708), so the receipt holds one log for the payment,
     from the account to the payee, of the exact amount. The script
     expects exactly that log and no token `Transfer` log. The x402
     specification read here says that internal ETH transfers leave no
     log and gives no rule for this one, so its third step is still the
     call trace: the script asks both nodes for `debug_traceTransaction`
     (callTracer) and `trace_transaction` and records their answers word
     for word. When a trace is served, it runs the specification's frame
     rule on it. (The first version of the script expected no log and
     dropped these logs from its simulated receipts as if they were a
     simulation artefact. The live run of 2026-12-19 showed the mistake;
     its transcript records the expectation as not met.)
   - The specification's sentences on internal native transfers are quoted
     and checked verbatim when the pinned x402 folder is present. Without
     the folder they are printed unchecked, and the live run does not
     depend on it.
3. **Shape C.**
   - The agent's key is made in memory. The agent's ERC-7715 request goes
     through `grantToErc7715Request`, and the wallet maps it with
     `grantFromErc7715Request`.
   - The grant allows a plain native transfer to the payee only, at most
     0.0001 test ETH per transfer. It allows one operation per 60 seconds,
     three operations, and expires two hours after the install. Its fee
     budget is `defaultFeeBudgetWei(3, fee)` of
     `app/src/wallet/subscriptions.ts`, at the quoted fee.
   - The first slot opens 120 seconds after the install is quoted. One
     owner-signed operation installs the grant, and the step reads it back:
     the four policies, the signer, the count, the next slot and the
     budget.
   - The step prints the `revoke-only` command for this permission before
     the install is sent.
4. **The agent pays 0.00005 test ETH** with a session-key operation, signed
   without the wallet's local grant checks, so only the account enforces
   the mandate. The step checks the payee's balance and the rate limit's
   count.
5. **Three forbidden attempts through the real bundler.**
   - A second operation in the same period. It is attempted only when the
     next slot is more than 25 seconds away; otherwise it is skipped with a
     note.
   - A transfer of 0.0001 test ETH plus 1 wei.
   - A transfer to the other address.

   Each must be refused at the estimate or at submission, and the answer is
   recorded. The session nonce and the payee's and the other address's
   balances must be unchanged afterwards.
6. **After the period, one session operation with two transfers of 0.00005
   test ETH.** The outcome is recorded either way. If it is included, the
   transcript says that two transfers left in one operation under a
   one-operation-per-period rule.
7. **The direct revoke.** An ordinary transaction from the owner address
   calls `uninstallValidation` on the account. The permission is read back
   as not installed. One more session-key operation must then be refused.
   It is attempted only after the slot that the rate limit would have
   opened next, so that the rate limit's timing ("AA22 expired or not
   due") cannot be the reason for the refusal.
8. **The sweep.**
   - One owner-signed operation withdraws the EntryPoint deposit (less a
     bound on this operation's prefund and a margin) to `SWEEP_TO`, and
     sends the balance (less the same) to `SWEEP_TO`.
   - The margin is 10,000,000 gas at the quoted fee, so the bundler's
     estimate still passes. The step prints what is left in the account
     and in its deposit.
   - If the sweep cannot be quoted, the step says how much is left and
     where.
9. **Summary.** Totals against the caps, and what was observed: the
   bundler's answer to the batch, its fee floor, its refusals and their
   stage, inclusion times, and trace support.

The owner address keeps what it was funded with, less the revoke's fee.
The script does not sweep the owner address. Its remainder is at most
0.0001 test ETH.

### How the CTO starts a live run

The live run needs the bundler, which comes from `ZERODEV_PROJECT_ID` in
`.dev-wallet/env`. So it runs from the main checkout's root, with the
engine built at HEAD and `app/src` unedited, in the subshell of way 3 of
`docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md`.

The phrase is NOT the dev phrase and needs no copy of it, so way 4's copy
is not used. The script refuses the dev phrase in any case. The phrase is a
throwaway made by `new-phrase` in the session scratchpad, deleted after the
run like way 4's copy.

Replace `<scratchpad>` with the session scratchpad's absolute path. First
prefix `PATH` as AGENTS.md says. Then:

```
mkdir -m 700 <scratchpad>/p30-live
MNEMONIC_FILE=<scratchpad>/p30-live/phrase node scripts/prototypes/personal-agent/live-run.mjs new-phrase
node scripts/prototypes/personal-agent/live-run.mjs self-test
node scripts/prototypes/personal-agent/live-run.mjs dry-run
MNEMONIC_FILE=<scratchpad>/p30-live/phrase node scripts/prototypes/personal-agent/live-run.mjs plan
```

`plan` prints the two funding commands. Each one uses
`scripts/testnet/fund.mjs`, which reads the dev phrase itself (way 2). Run
each first with `FUND_DRY_RUN=1`, then without it, and run `plan` again
until both shortfalls are 0:

```
TO=<the account> ETH=0.0023 FUND_DRY_RUN=1 node scripts/testnet/fund.mjs
TO=<the account> ETH=0.0023 node scripts/testnet/fund.mjs
TO=<the owner> ETH=0.0001 node scripts/testnet/fund.mjs
```

Then start the live run in ONE subshell that runs only this script and
echoes no variable:

```
( set -a; . .dev-wallet/env; set +a; NODE_URL=https://ethereum-sepolia-rpc.publicnode.com NODE_URL_2=https://sepolia.gateway.tenderly.co PERSONAL_AGENT_LIVE=1 MNEMONIC_FILE=<scratchpad>/p30-live/phrase SWEEP_TO=<the dev EOA or another address of the project's> node scripts/prototypes/personal-agent/live-run.mjs live )
```

The node URLs are set after the environment file is read on purpose, so a
keyed endpoint from that file cannot become a node here. `NODE_URL_2` must
be a keyless public endpoint: the script prints its host and records it in
the results. The bundler is taken exactly as `subscription-keeper.mjs`
takes it: `BUNDLER_URL` if set, otherwise ZeroDev's Sepolia URL for
`ZERODEV_PROJECT_ID`. A `BUNDLER_URL` for another chain is refused at
step 1.

The run waits about four minutes in all for rate-limit slots (120 seconds
before the first, and one period of 60 seconds before each of steps 6 and
7). On top of that comes the inclusion of seven user operations and one
transaction. The dry run could not measure how long inclusion takes. When it ends, delete the phrase file:

```
rm <scratchpad>/p30-live/phrase
```

Keep the results file from `runs/`. It is git-ignored, and it holds only
public facts.

### How to clean up after an interrupted run

The stop message prints the state and the exact commands.

1. If the permission is installed, revoke it. The permission id is printed
   in step 3, in the stop message and in the results file. This needs no
   bundler, so no subshell:

   ```
   PERSONAL_AGENT_LIVE=1 MNEMONIC_FILE=<scratchpad>/p30-live/phrase node scripts/prototypes/personal-agent/live-run.mjs revoke-only <permission id>
   ```

   The agent's key ended with the interrupted process, so nobody can use
   the grant meanwhile. It also expires by itself two hours after the
   install. The revoke is tidiness, not a rescue.
2. Sweep the account in the way-3 subshell:

   ```
   ( set -a; . .dev-wallet/env; set +a; NODE_URL=https://ethereum-sepolia-rpc.publicnode.com NODE_URL_2=https://sepolia.gateway.tenderly.co PERSONAL_AGENT_LIVE=1 MNEMONIC_FILE=<scratchpad>/p30-live/phrase SWEEP_TO=<address> node scripts/prototypes/personal-agent/live-run.mjs sweep-only )
   ```

3. If a submission got no answer, its outcome is unknown. Look up the
   printed userOpHash or transaction hash on a block explorer before
   anything else is sent.
4. Delete the phrase file only when nothing is left to revoke or sweep.
   Until then, it is the only key to the account.

### Not verified by the third slice before its first live run

The dry run exercises the script's own code paths, the engine, and the real
contracts through simulation. It cannot show anything about the bundler:
its estimate and submission rules, its fee floor, whether it accepts the
batch of step 6, at which stage it refuses each forbidden operation, its
inclusion times, and the real bundle transaction hash. It also cannot show
whether a public node serves call traces for that real transaction: the dry
run asks each node with someone else's recent transaction, and only learns
whether each method is served at all. These are what the live run is for.

## A phase 32 question to the chain: `regular-account-authorization.mjs`

One question, asked by read-only simulation: does Ethereum Sepolia's test
USDC accept an ERC-3009 authorization signed by a regular account (an address
without code) through the bytes form of `transferWithAuthorization`, the only
settlement call the engine's x402 module builds? The source of the token says
so (the module comment of
`packages/chains-evm/src/agent-payments/x402-exact.ts` gives the lines), but
reading a repository does not show which version a network's token runs.

The script makes one `eth_simulateV1` request against the real token, through
the endpoint in `NODE_URL` (by default the public, keyless publicnode
endpoint), and sends only `eth_chainId`, `eth_call`, `eth_getBlockByNumber`
and `eth_simulateV1`. The payer is the first account of the public BIP-39
test phrase; state overrides set its code to empty and give it 10 test USDC,
so the answer is about a signer without code and needs no funded account.
Nothing is signed for broadcast, nothing is sent, and nothing is read from
the project's secrets folder. It runs no third-party code.

Run from the repository root after `npm run build`:

```
node scripts/prototypes/personal-agent/regular-account-authorization.mjs
```

It prints each simulated call with its result and exits with 0 when every
expectation held. On 2026-12-20 all held: the bytes form and the v, r, s form
each accepted the 65-byte signature and moved exactly 0.25 test USDC; a
repeated authorization, a flipped v, an amount changed after signing, the
high-s twin of a valid signature, a v of 0 or 1, and a 64-byte signature each
reverted, with the token's own messages (docs/phases/phase-32.md, entry
p32-3a).

What it does not show: a real settlement. The balance and the empty code are
simulated, and no transaction was sent.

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

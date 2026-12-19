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

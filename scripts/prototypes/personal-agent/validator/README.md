# The Personal Agent Protocol's own validator against the mock company (phase 32, slice p32-6b)

This folder holds what was needed to run the Personal Agent Protocol's own
Company validator against the phase 31 demonstration's mock company, "Shiba
Supply Co." and its shop "Bark & Mortar" (`demo/agent-purchase/`), entirely on
the development Mac, on stand-ins: no emulator, no wallet, no test network, no
key of this project. It is item 6 of the phase 32 plan
(`docs/phases/phase-32.md`). Like the rest of `scripts/prototypes/`, nothing
here is part of the app or the engine, no dependency was added, nothing is
registered in `scripts/ci/suites.mjs`, and `npm test` does not run it. The shop
itself was not changed in this slice: it is imported read-only. (Slice p32-6c
changed it later, on Path 1 only; see "Since slice p32-6c" at the end of
"What the reading found that the validator does not test".) Because `start-shop.mjs`
and `edge.mjs` import from the removable demonstration, each of them is one
`demo:agent-purchase` marked block from its first line to its last, as
`scripts/ci/check-removable-modules.mjs` requires; removing the
demonstration empties them, and this folder should then be deleted with it.

The validator has no check of the Operations extension's approval exchange: no
check sends or expects `approval_required` or a `Poppy-Approval` header. The
runs below therefore say nothing about Path 1 of the demonstration (the
signed approval and the payment). They test the layers around it, most of
which the mock company deliberately does not have.

## What is here

- `start-shop.mjs`: starts the unchanged shop on `127.0.0.1` over plain HTTP,
  on the stand-in chain (`demo/agent-purchase/stand-ins/world.mjs`), with the
  wall clock, and keeps it running until it is stopped. No agent runs and no
  order is started.
- `edge.mjs`: the outside layer. A TLS listener on `127.0.0.1` that answers
  four paths itself (the discovery document, an OpenAPI description, and the
  validator's two public test-identity files) and forwards every other
  request to the shop unchanged. See "What the layer serves, and why each
  document is true of the shop".
- `loopback-only.sb`: a macOS `sandbox-exec` profile that refuses every
  outbound network connection except to the loopback address, and every file
  write except in the run folder, `/dev` and the per-user temporary folders.
  The validator, the shop and the layer were all run under it.
- `summarize.mjs`: reads the validator's `check --json` output and prints the
  counts by check group and verdict, and one line per check. It contacts
  nothing.

## Conditions for running it

- The third-party code is the validator only, in the protocol's own
  repository cloned at commit `b34f347ff3db8d9403cde67292febe4699620a71`
  into the git-ignored `.local/p30/third-party/personal-agent-protocol`
  (main checkout only). Before every run, `git rev-parse HEAD` there must
  print that commit and `git status --porcelain --ignored` there must print
  nothing. The validator is `kit/company/validate/index.ts`, plain
  TypeScript with no dependencies and no install step (its own README,
  `kit/company/validate/README.md`, line 17). It is run by absolute path with
  Node 24's built-in type stripping, from outside its folder. Nothing is
  installed, built or written in the clone, and its tests, `skills/` and the
  website are not run.
- The validator writes a `.poppy/` folder in the current folder (the test
  identity, including two private keys with mode 0600, and the last results)
  and, when the current folder is inside a git work tree, appends `.poppy/`
  to a `.gitignore` there (`kit/company/validate/identity.ts`, lines 173-199).
  So every validator command is run from a new folder outside any git work
  tree (the "run folder"): `git rev-parse --is-inside-work-tree` there must
  fail. The TLS certificate and its private key are made there at run time.
  Nothing in the run folder is ever copied into the repository.
- The validator connects only to `https://` URLs and refuses loopback and
  private addresses unless `--allow-private-addresses` is given
  (`kit/company/validate/http.ts`). It is only ever given `127.0.0.1` targets.
  On top of that, every process is run under `loopback-only.sb`, so that a
  connection anywhere else is refused by the operating system.

## How to repeat the runs

From the root of a checkout or worktree in which `npm run build` has been run
(the shop imports the built engine). In a worktree, set `CLONE` to the clone's
absolute path in the main checkout. The commands work in zsh and bash.

```
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
REPO=$(git rev-parse --show-toplevel)
HERE=$REPO/scripts/prototypes/personal-agent/validator
CLONE=$REPO/.local/p30/third-party/personal-agent-protocol
V=$CLONE/kit/company/validate/index.ts
RUN=/path/to/a/new/folder/outside/any/git/work/tree
mkdir -p "$RUN"

git -C "$CLONE" rev-parse HEAD                     # must print b34f347ff3db8d9403cde67292febe4699620a71
git -C "$CLONE" status --porcelain --ignored       # must print nothing
(cd "$RUN" && git rev-parse --is-inside-work-tree) # must fail: "not a git repository"

sbx() { sandbox-exec -f "$HERE/loopback-only.sb" -D RUN_DIR="$RUN" "$@"; }
```

**Run 1, the shop as it is.** Start the shop in one terminal, then run the
validator from the run folder in another (with the same variables set):

```
sbx node "$HERE/start-shop.mjs" --port 18402

cd "$RUN"
sbx node "$V" survey 127.0.0.1:18402
sbx node "$V" survey http://127.0.0.1:18402 --allow-private-addresses
sbx node "$V" check http://127.0.0.1:18402 --probe http://127.0.0.1:18402/catalogue --allow-private-addresses
sbx node "$V" check http://127.0.0.1:18402 --allow-private-addresses --json > run1-check.json
node "$HERE/summarize.mjs" run1-check.json
```

**Run 2, with the outside layer.** Keep the shop running. Make the
certificate (the recipe of the validator's README, lines 83-87), start the
layer, make the test identity, and run the validator:

```
cd "$RUN"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 30 \
  -keyout local-key.pem -out local-cert.pem -subj "/CN=127.0.0.1" \
  -addext "subjectAltName=IP:127.0.0.1"
chmod 600 local-key.pem

sbx node "$HERE/edge.mjs" --port 18443 --shop http://127.0.0.1:18402 \
  --cert "$RUN/local-cert.pem" --key "$RUN/local-key.pem" --identity-dir "$RUN/.poppy"

cd "$RUN"
export NODE_EXTRA_CA_CERTS="$RUN/local-cert.pem"
sbx node "$V" keygen --base-url https://127.0.0.1:18443/validator-agent
sbx node "$V" survey 127.0.0.1:18443 --allow-private-addresses
sbx node "$V" check https://127.0.0.1:18443 --probe https://127.0.0.1:18443/catalogue \
  --allow-private-addresses --json > run2-check.json
node "$HERE/summarize.mjs" run2-check.json
```

Stop the shop and the layer with Ctrl-C. Delete the run folder afterwards; it
holds the certificate's private key and the test identity's private keys.

The macOS `curl` (8.7.1 with LibreSSL 3.3.6) could not complete a TLS 1.3
handshake with the layer ("tlsv1 alert decode error"); Node's own client,
which is what the validator uses, could. Use Node, not that `curl`, to look at
the layer by hand.

## What the layer serves, and why each document is true of the shop

The layer answers these four paths itself, to GET only (any other method gets
405 from the layer). Section and line numbers are those of the clone at
`b34f347`: "spec" is `content/versions/1.0/spec.mdx`, "Operations" is
`content/versions/1.0/extensions/operations.mdx`.

**`/.well-known/poppy.json`.** The simplest discovery document the
specification allows that is true of the shop:

```json
{
  "protocol_version": "1.0",
  "organization": { "name": "Shiba Supply Co.", "domain": "127.0.0.1:18443" },
  "apis": [
    { "type": "openapi", "url": "https://127.0.0.1:18443/openapi.json",
      "description": "Bark & Mortar, a demonstration shop on a test network: ..." }
  ],
  "extensions": { "operations": [{ "version": "3" }] }
}
```

- `protocol_version` "1.0": the version of the specification whose
  Operations extension the engine's module follows
  (`packages/chains-evm/src/agent-payments/personal-agent.ts`, lines 52-71);
  spec line 180 ("This version is `1.0`").
- `organization`: the company's name from the shop's own catalogue
  (`demo/agent-purchase/shop/catalogue.mjs`, line 8). `domain` is the host
  and port that serve the document, as spec line 182 requires ("with its port
  when that isn't 443"; "Personal Agents use a Company on another port only
  when configured to on purpose, such as for testing").
- No `auth`: the shop has no OAuth issuer and offers no sign-in. A company
  without an issuer "can offer signed-out Sessions ... without running an
  authorization server" (spec lines 198-200). Its protected resource metadata
  URL answers 404 (the shop's own catch-all, `shop.mjs` line 766, forwarded
  unchanged), which "means the Company has no issuer. This is valid only when
  `auth.issuer` is absent and the Company offers no sign-in" (spec lines
  213-214). Both hold.
- `apis`, one OpenAPI entry: the shop's interface is an HTTP API (spec lines
  188-189 require at least one of `agent`, `apis` or `web`; line 1406
  defines the `openapi` type). Every listed API "MUST accept the Session
  header" and "an API that uses no Session claims can ... serve signed-out
  requests without verifying Sessions" (spec lines 1410-1413). The shop does
  not refuse a request that carries the header; it does not read it at all.
- No `agent` (there is no conversation endpoint), no `tasks`, no `web` (there
  is no browser-session endpoint; without `web`, Personal Agents treat the
  website as any visitor would, spec line 190).
- `extensions.operations`, one entry with `version` "3" and no `endpoint`:
  Operations line 23 ("This page defines version 3 of the `operations`
  extension"), lines 35-45 (the entry; `endpoint` is listed only by a company
  that returns operations on its website, which the shop does not). The shop
  answers a Path 1 order with HTTP 403 `approval_required` and an operation of
  the version 3 shape (`shop.mjs` lines 276-297; Operations lines 152-158 and
  98-104), and takes the approval in a `Poppy-Approval` header that the
  engine reads as an RFC 9651 Dictionary (`shop.mjs` lines 637-642;
  Operations lines 426-431). The declaration names the version whose shapes
  the shop follows. It is NOT a claim that the shop meets every requirement
  of that version: see "What the reading found that the validator does not
  test" below. In these runs the declaration changes one result only,
  `discovery.extension-names`, which passes with it and would be skipped
  without it; no check of the validator exercises the extension.

**`/openapi.json`.** An OpenAPI 3.1.0 description of the shop's API paths and
nothing else, written from `shop.mjs`'s `route()` (lines 720-767) and the
refusals it throws: `GET /catalogue`, `GET` and `POST /orders`, `GET` and
`POST /orders/{order_id}`, `GET /orders/{order_id}/receipt`, with the status
codes the shop really answers on each (the list in `edge.mjs`). It describes
no security scheme, because the shop has none, and no `Poppy-Session` or
`Poppy-Version` header, because the shop reads neither. (In the runs of this
slice it described no `Poppy-Extensions` header either; since slice p32-6c
the shop reads that header on Path 1, and the description names it and the
approval on the repeated `POST /orders`.) The presenter's HTML page at `/` is a web page, not an API, and is left
out.

**`/validator-agent/agent.json` and `/validator-agent/jwks.json`.** The
bytes of `.poppy/agent.json` and `.poppy/jwks.json` in the run folder,
unchanged, as the validator's README asks (lines 62-64 and 99-101). They are
the validator's test Personal Agent, not anything of the shop's; serving them
from the same origin is the README's own recipe for a local run. The shop
never fetches them. The two private key files beside them are never served:
the layer serves exactly these two names.

**Everything else** is forwarded to the shop: the method, the target, the
body and every request header except the hop-by-hop ones (`connection`,
`keep-alive`, `proxy-*`, `te`, `trailer`, `transfer-encoding`, `upgrade`); the
shop's answer comes back with its status code, status text, body and every
header except the hop-by-hop ones. On 2026-12-20, six requests sent both
directly to the shop and through the layer (`GET /catalogue`, `GET
/.well-known/oauth-protected-resource`, `POST /nothing`, a refused `POST
/orders`, `GET /orders`, `PUT /catalogue`) gave identical status codes,
identical bodies and identical headers other than `Date` and the framing
headers. The layer does not verify the Session header, does not add or
remove anything else, and does not change a status code or a body.

## What the runs showed (2026-12-20, Node v24.21.0, macOS)

Every validator command, the shop and the layer ran under
`loopback-only.sb`. The validator's own record of the hosts it contacted
(`hosts` in `.poppy/last-results.json`) was `127.0.0.1:18402` for run 1 and
`127.0.0.1:18443` for run 2. The shop's log shows that the validator started
no order.

**Run 1, the shop as it is.**

- `survey 127.0.0.1:18402` without `--allow-private-addresses`: "poppy.json:
  not found"; the request was not sent ("127.0.0.1 is a loopback address ...
  run with --allow-private-addresses").
- `survey http://127.0.0.1:18402 --allow-private-addresses`: the validator
  rewrote the target to `https://127.0.0.1:18402` and the TLS handshake
  against the plain-HTTP shop failed ("write EPROTO ... wrong version
  number"); "poppy.json: not found".
- `check` with `--probe http://127.0.0.1:18402/catalogue`: refused before any
  request, exit status 2, "Error: --probe must be an HTTPS URL."
- `check http://127.0.0.1:18402 --allow-private-addresses --json`: exit
  status 1. 133 checks: 1 pass, 1 fail, 0 warnings, 131 skipped. The failure
  is `discovery.https` (MUST), the same TLS error. The pass is
  `discovery.redirects-https` ("No redirects."), which the validator records
  before it looks at the error (`checks/discovery.ts` lines 99-120). All 131
  skips give one reason: "poppy.json couldn't be loaded (see
  discovery.https)."

**Run 2, with the outside layer.** `keygen` wrote `.poppy/` and no
`.gitignore`. `survey 127.0.0.1:18443 --allow-private-addresses` found the
document, "issuer none found", the OpenAPI description (3.1.0, 4 paths), and
"No problems found in poppy.json or the OAuth server metadata."
`check ... --probe https://127.0.0.1:18443/catalogue
--allow-private-addresses --json`: exit status 0 (no MUST failure).

| Group (check id prefix) | Pass | Fail | Warn | Skip | Total |
|---|---|---|---|---|---|
| discovery | 12 | 0 | 0 | 2 | 14 |
| metadata | 1 | 0 | 0 | 16 | 17 |
| mediated | 0 | 0 | 0 | 1 | 1 |
| session | 5 | 0 | 18 | 2 | 25 |
| assertion | 0 | 0 | 0 | 8 | 8 |
| token | 1 | 0 | 0 | 1 | 2 |
| openapi | 2 | 0 | 0 | 0 | 2 |
| mcp | 0 | 0 | 0 | 4 | 4 |
| tasks | 0 | 0 | 0 | 3 | 3 |
| feedback | 0 | 0 | 0 | 4 | 4 |
| web | 0 | 0 | 0 | 12 | 12 |
| conversations | 0 | 0 | 0 | 40 | 40 |
| extensions | 0 | 0 | 0 | 1 | 1 |
| all | 21 | 0 | 18 | 94 | 133 |

By the validator's own milestones: foundation 19 pass, 18 warnings, 28
skipped; interfaces 2 pass, 63 skipped; sign-in 2 skipped; extensions 1
skipped.

- Passed: 12 discovery checks (the two `supported_versions` checks were
  skipped: none listed); `metadata.issuer-required` ("Signed-out only;
  Session audience https://127.0.0.1:18443."); `session.start`,
  `session.continue`, `session.new-key`, `session.new-session` and
  `session.delegation-ps384` (the probe answers 200 to a valid Session
  header, as it does to anything); `token.in-url`; `openapi.loads` and
  `openapi.version`.
- The 18 warnings are the 16 forged Session JWTs (`session.typ`,
  `unknown-key`, `kid-thumbprint`, `without-delegation`,
  `delegation-signature`, `delegation-expired`, `delegation-lifetime`,
  `delegation-typ`, `delegation-iss`, `delegation-kid`, `claims`, `aud`,
  `htm`, `htu`, `iat`, `ath-without-token`) and the two version checks
  (`session.version-missing`, `session.version-unsupported`): the shop
  answered 200 to each, where a company that verifies the Session header
  answers 400 `invalid_session` or `version_unsupported`. They are warnings
  and not failures because `--probe` was given without `--probe-session`, so
  the validator treats them as the SHOULD of spec line 1075 ("Companies
  SHOULD verify the Session header on every request that carries it";
  `checks/types.ts` lines 350-364 and 384). All 18 come from one missing subsystem,
  Session verification, which the mock company does not have.
- Skipped: `session.missing` (the probe answers without a Session header,
  which an API that uses no Session claims may do), `session.invalid-everywhere`
  (no conversation, feedback or browser-session endpoint), `token.invented`
  (no account access), 16 metadata checks and `mediated.unknown-sign-in` and
  the 8 `assertion.*` checks (no OAuth issuer), and every MCP, tasks,
  feedback, web, conversations and extensions check (none listed).

No failure or warning in run 2 came from the layer, so the layer was not
changed and run 2 was made once. The validator found no defect in what the
shop does implement: every warning is the absence of Session verification.

## What the reading found that the validator does not test

While the Operations extension was read to write the discovery document, four
places were found where the shop's approval exchange differs from version 3
of the extension. The validator cannot see any of them. The first two were
confirmed against the running stand-in shop on 2026-12-20; the last two are
from reading only. None was changed.

1. The shop returns an operation to a request that does not declare the
   extension. Operations lines 62-65: "A Company MUST NOT return operations in
   response to a request that doesn't declare it." A `POST /orders` for Path 1
   with no `Poppy-Extensions` header got HTTP 403 `approval_required` with an
   operation (the shop reads no `Poppy-Extensions` header: `startOrder` and
   `personalAgentOffer`, `shop.mjs` lines 276-297, 331-377, 741-742).
2. The approval is taken at a different request from the one that returned the
   operation. Operations lines 426-431: "The Personal Agent sends the same
   request again, with the same method, target URI ..., and content, and the
   approval in the `Poppy-Approval` header." The shop returns the operation to
   `POST /orders` and takes the approval only at `POST /orders/<id>`
   (`shop.mjs` lines 637-642, 744-752). The same `POST /orders`, repeated with
   the same body and a `Poppy-Approval` header for the first order, started a
   second order and got a second operation (`ord_0002`). A Personal Agent that
   follows the extension to the letter therefore never gets its approval to
   the shop. Scout and the phase 30 prototype send it to `POST /orders/<id>`
   by design.
3. An approval that does not hold is answered with HTTP 422 `{"error":
   "refused"}` and ends the order (`shop.mjs` lines 222-227, 393). The
   extension answers a declined approval with HTTP 403 `approval_declined`
   (Operations line 592), and an approval whose revision does not match or has
   expired with the operation again, with a new revision (Operations lines
   563-573); the shop answers an expired order with 410 (`shop.mjs` line
   629). Which of these the shop's signature check corresponds to is a
   judgement, because the signature is this project's own extension.
4. A repeated approval after the first was accepted gets 409 "an approval is
   accepted once" (`shop.mjs` lines 384-386). Operations lines 627-628 give a
   repeated approval "the response the Company gave the first time" for an
   operation already performed. In the shop the approval does not itself
   perform the purchase (the payment does), so whether this rule applies at
   that step is also a judgement.

**Since slice p32-6c (2026-12-20).** Points 1 and 2 were removed in the shop
and in Scout (`demo/agent-purchase/README.md`, "Path 1 and the Operations
extension"): a Path 1 `POST /orders` that does not declare
`Poppy-Extensions: "operations";v="3"` is answered 403 `extension_required`
with no operation, and the approval is taken on the same `POST /orders`
repeated with the same body and the `Poppy-Approval` header, and refused at
`POST /orders/<id>`. Of point 4, the approval's step now follows the
extension's section 7 (a repeated approval gets the first answer again).
Point 3 is unchanged: an approval whose signature does not verify still gets
the shop's own 422 and ends the order, and a refused order 409; an expired
order's approval, on the repeated request, now gets a new operation (403
`approval_required`). The line numbers of `shop.mjs` quoted above are those
of commit b82260b. The validator has not been run again: none of its checks
sends a `POST /orders`, so its results above should not change, except that
the OpenAPI description it loads (`openapi.loads`, `openapi.version`) is now
a longer document.

## What the runs do not show

- Anything about Path 1. The validator has no check of the Operations
  extension's approval exchange: no check sends or expects `approval_required`
  or a `Poppy-Approval` header, and `extensions.not-returned` looks only at
  conversation responses. The signed approval, its verification by the shop
  and the payment were not exercised at all, and the four differences above
  were found by reading, not by the validator.
- Session verification as a requirement. `--probe-session` was not used,
  because `GET /catalogue` uses no Session claims and saying otherwise would
  be untrue; with it, the 18 warnings would be failures.
- Anything about sign-in, MCP, conversations, tasks, feedback or browser
  join: the mock company has none of them, so those checks were skipped.
- A deployment that is not on this Mac, a real certificate, a host name, or
  port 443.
- Path 2 (x402): the validator does not know it.
- That the second witness of the network bound was thorough: besides the
  sandbox, `lsof -nP -i -a -p <pid>` was sampled while `check` ran in run 2,
  but the run finished after three samples; the one connection seen was to
  `127.0.0.1:18443`.

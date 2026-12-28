# Phase index — what each closed phase delivered

One bullet per phase; those of phases 1 to 27 were moved verbatim from
AGENTS.md on 2026-11-20. Full
records: docs/HISTORY.md (phases 1 to 12) and docs/HISTORY-phases-13-27.md
(phases 13 to 27; grep it, never read it whole); from phase 28 on,
docs/phases/phase-NN.md. Many commit hashes
recorded there are pre-rewrite: look every hash up in the git-ignored
.local/history-rewrite-2026-11-03-commit-map.tsv before checking
anything out (the rule is in AGENTS.md, under the read-first table).

- Phase 1 (2026-09-27): engine packages with official test vectors,
  FEATURE_UNIVERSE.md and ARCHITECTURE.md, the Expo app shell.
- Phase 2: send flows on all four chains, EIP-1559, SPL transfers,
  eth_call pre-flight, biometric gating; testnet smoke runs on Sepolia,
  Bitcoin testnet3 and Solana devnet; the first ERC-4337 account through
  a bundler.
- Phase 3: ERC-20 balances and token management, Activity, the
  smart-account send path, WalletConnect v2 (proven live with Uniswap).
- Phase 4: transaction history via an indexer, token sends, QR
  rendering and scanning, app lock, Sepolia developer mode, swap
  groundwork; the full emulator validation incl. the biometric cycle.
- Phase 5: the Swap screen on 0x, ERC-7677 sponsorship, Dogecoin via
  Blockbook, token history, the session-keys evaluation, EAS readiness.
- Phase 6: eth_simulateV1 balance previews, fiat prices, multi-account,
  contacts with anti-poisoning rules, the global WalletConnect sheet.
- Phase 7: Kernel v3.3 (ERC-7579) accounts, ERC-5792 batching,
  ERC-1271/6492/7739 signatures, the NFT gallery and send, risk warnings
  and the approvals manager, docs/AA_FRAMEWORKS.md, RPC fallbacks.
- Phase 8: EIP-7702 upgrade and revoke, session keys, passkeys (engine
  + app, device test pending), guardians and social recovery, bundler
  vendor selection (ZeroDev accepts Kernel deployments); the burn-down.
- Phase 9: the owner-change fix, docs/THREAT_MODEL.md, CI with the
  offline runner and the secret scan, endpoint failover, the readiness
  switchboard, biometric-protected storage (opt-in), https-only
  endpoints, EAS profiles and store documents, the Dogecoin mainnet
  demonstration broadcast.
- Phase 10: session keys and guardians proven live in-app, the Base
  Sepolia profile, the leadership status matrix and DEMO.md, hardening.
- Phase 11: the spending-limit engine (and the finding that no deployed
  hook can enforce limits on Kernel v3.3), in-app counterfactual
  deployment, SIWE and proof of ownership, activity sentences, Base
  follow-ups, the emulator pass with its fixes.
- Phase 12: the Kernel deployment and the in-app leg on Base Sepolia,
  subscriptions on session keys (proven live), app-enforced spending
  limits, contrast and accessibility, the leadership refresh.

- Phase 13 (2026-10-04): tokens on every EVM profile with discovery, gas
  paid in USDC (Circle's paymaster), single private-key import.
- Phase 14: payment requests, ENS names in Send, the second USDC-fee
  paymaster (Pimlico), the Arbitrum Sepolia profile, watch-only accounts,
  the inheritance demonstration, the scheduled-payments design.
- Phase 15: Arbitrum Sepolia live, recurring payments sent by the phone,
  the multisig engine, the zero-estimate guard, the Glamsterdam fork
  decoding, endpoint freshness, the dApp browser design.
- Phase 16: the in-app browser (allowlisted sites), the private findings
  document, the first local development build on the emulator.
- Phase 17: app-wide screen protection, multisig in the app, local
  reminders, custom EVM networks, transaction notes and the CSV export,
  the staking research.
- Phase 18: Hoodi and OP Sepolia profiles, staking (Lido, Rocket Pool),
  the multisig in the switcher, the smart account's history in Activity.
- Phase 19: OP Sepolia and Hoodi staking live, multisig by QR and files
  on Base Sepolia, DCA on a session key, stuck transactions by script.
- Phase 20: the portfolio layer, profit and loss, price alerts, the lock
  on launch, the duress-wallet and bridging designs, the TalkBack and
  dark-mode slice.
- Phase 21: bridging through LayerZero (Stargate), the storage seam, the
  app PIN and duress PIN with BIP-85, Speed up and Cancel in-app.
- Phase 22: the audit scope, the native scrypt, cold signing, the
  encrypted records backup, the inbox and deep links, localisation
  groundwork, the lock passphrase, the fiat off-ramp research.
- Phase 23: the audit pack (verify-pins.mjs), the release-candidate
  configuration, the first iOS Simulator build, CCTP V2 live, cold
  signing for smart accounts, the wallet handle (ENS), the bounded
  broadcast, five localisation passes, Tropic Square Stage 1, the history
  rewrite of 2026-11-03.
- Phase 24: Solana tokens on devnet (SPL Token and Token-2022), the Max
  estimate fixes, the iOS second pass, Tropic Square Stage 2.
- Phase 25: NFTs live, the risk overview, the gains report, the Solana
  send finished, the lending, address-screening and token-bound-account
  research.
- Phase 26: ENS renewal, lending on Aave v3 (Arbitrum Sepolia), the
  Token-2022 fee mint, the Solana spending-limit scope, the Bitcoin
  assets research.
- Phase 27: the Activity follow-ups, the pre-prompt guard on every
  smart-account confirm, the Bitcoin inscriptions warning, the Aave pins
  in verify-pins.mjs. Its status section is the last section of
  docs/HISTORY-phases-13-27.md.
- Phase 28: the pre-prompt estimate on the remaining smart-account paths
  and cold signing, a Bitcoin signet switch, CCTP from and to the smart
  account and the first OP Sepolia route, an Ethereum spending limit
  proven on a real send (feature 19, 64 of 99 proven live), the Bridge
  and keyboard form fixes, more Spanish drafts, the iOS third pass. Full
  record and closing status: docs/phases/phase-28.md.
- Phase 29: the fee guard's stated one percent margin and an "Approved"
  line after the device prompt, parallel smart-account sends on four
  nonce lanes with a guard on the other paths (feature 26) and seed
  import seen on a device (feature 2), both to proven live (66 of 99),
  the iOS keyboard and "Passwords" fixes, the Android keyboard fix, one
  Spanish sweep of 1,400 strings walked twice on the emulator, three
  emulator passes. Full record and closing status:
  docs/phases/phase-29.md.
- Phase 30: an evaluation of the Personal Agent Protocol ("Poppy") with
  the wallet, opened and closed on 2026-12-19: the protocol read at
  source, a threat analysis of three shapes (eighteen threats), a
  prototype outside the app in three slices with one live run on
  Ethereum Sepolia, and the go or no-go document. Approved by the
  Chairperson: signing approvals is a go as a proposal with no product
  feature yet, paying for an operation a no-go for now, a session-key
  mandate not beyond the prototype, because no deployed policy adds
  amounts up (the bundler included a batch live). Feature 100 added. No
  code under app/ or packages/ changed. Full record and closing status:
  docs/phases/phase-30.md.
- Phase 31 (2026-12-19 to 2026-12-20): the fixes the phase 30 evaluation
  found (a summary and a warning for an ERC-3009 authorisation; minimum
  terms for a dApp's ERC-7715 grant; refusals of a dApp's call to the
  account itself and, on a regular-account connection, of a 32-byte
  personal_sign and of Kernel typed data; a revocation on a free lane or
  by the owner's direct transaction) and a demonstration that can be
  removed again, in which the personal agent "Scout", with a script or
  an AI model as its brain, buys from the mock company "Shiba Supply
  Co." under the Personal Agent Protocol with this project's signed
  approval or under x402, and the user approves the exact terms in the
  wallet. Both paths completed on Ethereum Sepolia with the emulator's
  real wallet; x402's settlement from a smart-account signature settled
  live. Feature 100 to proven live, partial (67 of 100). At the close,
  an error answer to a broadcast stopped being taken as "not sent"
  without asking the node by hash (p31-10). Full record and closing
  status: docs/phases/phase-31.md.
- Phase 32 (2026-12-20 to 2026-12-26): from the demonstration to an MVP
  of agent payments. The wallet's regular account and its smart account
  each paid x402's own, unedited reference facilitator and resource
  server on Ethereum Sepolia, settled for real; the Personal Agent
  Protocol's own validator found no failure in the mock company's shop
  and a second, independent agent bought from it with the real wallet.
  The warning forms and the failure paths were seen on the emulator;
  the approval sheet's buttons stay at the bottom; the purchase card
  and the payment line left the Developer switch on test networks; the
  model brain followed none of twenty hostile shop texts in 200 runs
  (4.73 dollars). Not validated: the smart account in a development
  build. Full record and closing status: docs/phases/phase-32.md.
- Phase 33 (2026-12-25 to 2026-12-26): a spending limit for an agent
  that the chain enforces, by reading and simulation only
  (docs/AGENT_MANDATE.md: two deployed families of contracts keep a
  total on a Kernel v3.3 account; a go for a prototype, a no-go for a
  feature now; a dApp's typed data of two kinds to be refused), with
  the prototype and the refusal approved at the close and not started;
  from the backlog, a network fee paid in USDC completed on the
  emulator, a double payment through "Send again" closed, the lane
  guard on the session-key paths, the broadcast rule on two more
  transactions; a regular account paid from a development build; the
  request sheets repaired for a screen reader; the purchase card in
  Spanish. Closed with ten items not started, carried into phase 34.
  Full record and closing status: docs/phases/phase-33.md.
- Phase 34 (2026-12-26): the evidence for an agent's mandate, and the
  mandate itself outside the app. The app refuses the two kinds of
  typed data by which a dApp could have a smart account sign a spending
  module into place; a prototype under scripts/prototypes/agent-mandate
  ran a whole mandate on Ethereum Sepolia (granted, paid within, every
  way of exceeding it refused, ended, recovered from the chain by a
  restored wallet, ended against a racing payment); the five deployed
  contracts it rests on matched to published source by a compilation
  of our own; a local forwarding program for a throwaway wallet's
  bundler, on stand-ins only; the threat model's findings register
  continued to F-121; the secret scan's rule on runs of word-list words
  changed at the Chairperson's question; and the design of a mandate
  feature as a document (docs/AGENT_MANDATE_FEATURE.md), with a
  conditional go for one test network put to the Chairperson. One
  finding on third-party code is kept private. Closed with what phase
  33 carried not started, and with two document items taken over by
  phase 35. Full record and closing status: docs/phases/phase-34.md.
- Phase 35 (2026-12-26 to 2026-12-28): the first iteration of a cleanup
  of the technical debt, with a review of the user experience by four
  reviewers and an architect, and no new feature. One register of what
  is open (docs/OPEN_ITEMS.md) and AGENTS.md cut back to rules; a shared
  harness and checks that ask about structure and behaviour instead of
  source text; the secret scan, the offline guard and the runner
  repaired; six defects the census found repaired. Of the architect's
  twenty slices nineteen done: one transport that keeps a node's error,
  one reader for inclusion, the lane guard in one function, the
  smart-account module, Settings, the WalletConnect provider and Swap
  split behind records of what they did before, a type scale and shared
  pieces for screens, cards, rows, badges, switches and text fields, and
  the sentences of the wallet modules done moved into the string table.
  Two of the Chairperson's ten decisions on the user experience built (a
  device check before the wipe; a banner that names its scope); the
  mandate feature approved for Ethereum Sepolia and not built. Six
  emulator passes. Closed with a second iteration prepared as phase 36.
  Full record and closing status: docs/phases/phase-35.md.

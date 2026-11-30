# Phase 28 — full progress record

The full record of each phase 28 slice and pass, in order. AGENTS.md keeps
a summary of at most five lines per entry and points here. The first four
entries were moved verbatim from AGENTS.md on 2026-11-20.

- [x] Item 1 — THE PRE-PROMPT ESTIMATE ON THE REMAINING SMART-ACCOUNT PATHS,
      AND A TRUTHFUL BUSY LINE FOR COLD SIGNING (commit 2af4bc5; 29 files,
      +1,153 / −118, no new file, no new dependency; engine 1,441 → 1,447
      (chains-evm 971; smart-account.test 55 → 61), check-aa 479 (was 467),
      check-passkeys 162 (153), check-token-gas 270 (264), check-recovery 282
      (276), check-sessions 153 (149), check-recurring 218 (215), check-dca
      175 (172), check-subscriptions 203 (199), check-cold-aa 131 (127),
      check-i18n 215; offline runner ALL GREEN in the CTO's isolated worktree
      on HEAD 924cdfb with --skip-bundle: checkout 0 / apply 0 / 29 files,
      the staged patch id a57507b35329 equal to the verified worktree's and
      the agent's, the engine rebuilt, app 12,256 across 68 suites, lint 0/0,
      tsc clean; the pre-commit scan clean; 17 hand mutants and the new
      in-suite mutants caught by the agent; the CTO read the sessions.ts
      hunk; not seen on a device, nothing live). ENGINE: the first half of
      buildUnsignedOperation extracted unchanged into estimationStub, and
      SmartAccountClient.estimateBeforeSigning(owner, calls, fees) — refuses
      an EIP-7702 spec before any request (building its operation signs an
      authorization), builds the same stub sendCalls builds, runs one checked
      estimate under the client's retry policy and returns a
      PreCheckedGasEstimate; signs and sends nothing; works with an
      address-only owner. (a) PASSKEY: the passkey quote is a copy of a
      prepareAaCalls quote, so aa.ts carryPrePromptEstimate gives the copy
      the original's check; sendPasskeyCalls hands the kept estimate to
      sendCalls; the Passkey screen's test operation runs under the guard
      with the check before the prompt. (b) USDC FEE: CIRCLE — NOTHING BUILT
      AND NONE CAN BE HONEST: its estimation stub carries a real EIP-2612
      permit signed by the owner (token-paymaster.ts
      createCirclePaymasterTransport), i.e. an owner signature before the
      device prompt, and a placeholder permit grants no allowance while the
      paymaster pulls during validation; the stage stays "final" there;
      ERC-7677 (Pimlico) — built: one estimate of the exact calls with the
      paymaster's stub data before the prompt, never the final data, and NO
      stand-in reuse (a paymaster takes part). (c) GUARDIAN RECOVERY: a
      shared guardianSubmitClient serves the check and the submission, which
      hands over the kept estimate. (d) SESSIONS: the subscription, recurring
      and DCA Start handlers run checkAaQuoteBeforeApproval after the
      re-quote and before the device check; sendSessionCalls (pay now, swap
      now, session operations) is reordered — chain id, spec, FEES, client,
      the estimate with the session key's ADDRESS only, THEN the vault read
      (the key's system prompt), then sendCalls with the stand-in —
      BEHAVIOUR CHANGE: the fees are read before the key, not after; the
      session paths still never read the recovery phrase. NOT COVERED: the
      Sessions screen's manual test operation asks its device check before
      sendSessionCalls (the estimate still precedes the key read); pay-now
      and swap-now show no busy line (the in-app dialog precedes them and
      "before asking you to approve" would be untrue for an unprotected
      key). (e) COLD SIGNING: coldSign.prePrompt.show "Checking the spending
      limits, the bundler's minimum fee and its gas estimate before the
      request for the off-line signer is shown. This can take up to about a
      minute; nothing has been signed or sent." and coldSign.prePrompt.submit
      "Checking the signature, the account's nonce and deployment and the
      bundler's minimum fee, then handing the signed operation to the
      bundler. This phone signs nothing here." (Spanish drafts; "about a
      minute" because Show runs two estimates); check-cold-aa requires them
      and still forbids the confirm's line on that screen. COST: one more
      bundler estimate per approval on the ERC-7677, guardian and passkey
      paths and one per session send. UNVERIFIED: every layout and spoken
      line; ZeroDev's answer to an ERC-7677 stub estimate from an
      address-only owner; any live run. Slip: one build log written to /tmp
      and deleted at once.
- [x] Item 2 — A BITCOIN SIGNET SWITCH, AND THE BITCOIN MAINNET SEND FORM
      NAMING ITS NETWORK (commit d3a79be; 44 files, +1,517 / −87, three new
      — app/src/wallet/bitcoin-signet.ts, components/BitcoinSignetBanner.tsx,
      app/scripts/check-btc-signet.mjs (65 checks, 10 in-suite mutants)
      registered in suites.mjs; engine +5 (core +3, chains-utxo +2);
      check-pnl 208, check-devmode 478, check-home 145, check-doge 112,
      check-notes 229, check-insights 144, check-portfolio 75; the agent's
      patch (id 1472d74be606, cut against 924cdfb) REBASED onto f5e3adc by
      the CTO with a three-way apply — conflicts only in the two string
      tables' and the fixture's appended tails (both blocks kept, item 1
      first) and in check-i18n (both id lists, the new-entries rule naming
      both); the rebased patch id 0309909b5377 equals what was committed; the
      offline runner ALL GREEN on the merged tree with --skip-bundle after an
      engine rebuild: engine 1,452, app 12,338 across 69 suites (= 12,256
      plus this slice's 82), lint 0/0, tsc clean; the pre-commit scan clean;
      ten hand mutants caught by the agent; not seen on a device; nothing
      signed or broadcast; network use read-only). FACTS (read 2026-11-16):
      signet's genesis hash 00000008819873e925422c1ff0f99f7cc9bbb232af63a077a480a3633bee1ef6,
      base58 versions 0x6f / 0xc4 and bech32 HRP "tb" from bitcoin/bitcoin
      src/kernel/chainparams.cpp at 8130b3b8 (SigNetParams); the CAIP-2 id
      bip122:00000008819873e925422c1ff0f99f7c (the first 32 hex characters,
      per the bip122 namespace at 2a9193da) — every signet, custom ones
      included, shares that genesis, so the id cannot tell the default signet
      from a custom one; coin type 1 for test networks (BIP-44, SLIP-44; the
      repository's own testnet scripts already use it); endpoints
      mempool.space/signet/api then blockstream.info/signet/api, each from
      its provider's own documentation and read live (tip 331153 on both, the
      genesis, a header, an address query, fee estimates; a mainnet address
      refused HTTP 400) and through the app's own probe (fresh; a mainnet
      Esplora and testnet4 reported wrong-chain). DESIGN: Settings →
      Developer "Use Bitcoin signet", off by default, only a stored explicit
      true reads as on; DERIVATION m/84'/1'/N'/0/0 — the signet address is
      NOT the mainnet address re-encoded, and the on-note says so; the
      address is cached as public data, and an EXISTING wallet needs the
      phrase once — Home shows a pending card "Work out the signet address"
      (one device prompt "Work out your Bitcoin signet addresses" when the
      phrase is protected, nothing signed) and until then the Bitcoin row is
      LEFT OUT on signet, never the mainnet address on a signet endpoint; the
      whole slot moves (Home, Receive, Send, Max, Activity, the CSV name and
      note key, the pending network id) as "Bitcoin signet" / "test BTC"; a
      bc1 recipient refused on signet and a tb1 one on mainnet; the UTXO
      network and the signing chain come from the endpoint that quoted, so a
      signet quote can only be signed with the signet key; NEVER VALUED (no
      fiat, no profit and loss while the switch is on, the F-94 rule); the
      Ordinals and Runes warning stays mainnet-only (pinned); contacts not
      offered on signet (the store does not take the id); no explorer link
      (none verified); NO readiness row (an ordinary send of valueless coins,
      as the devnet SOL send has none — CTO accepted); Dogecoin and Solana
      untouched. FINDING 9 of pass p27-emu2: the Ethereum TESTNET banner is
      app-wide by design, so it is unchanged and the Bitcoin mainnet Send
      form instead says "This send is on Bitcoin mainnet, with real funds.
      The TESTNET banner at the bottom of the screen is about the Ethereum
      network chosen in Settings → Developer, not about this send." Twelve
      ids with Spanish drafts. KNOWN GAP: the import-check derivePublic call
      in WalletContext still derives without signet (the launch, activate and
      ensureDerived paths add the entry). INPUT for a live send: signet coins
      at Account 1's signet address (a faucet). UNVERIFIED: everything on a
      device; any signet transaction; the endpoints' rate limits. Agent
      slips: a first run red on a check-names pin and two lint warnings
      (fixed); a peek script truncated four files, each restored from its
      copy and confirmed byte-identical.
- [x] EMULATOR PASS p28-emu1 — THE FIRST CCTP BURN FROM A SMART ACCOUNT AND
      MINT TO ONE, THE FIRST OP SEPOLIA CCTP ROUTE, AN EVM SPENDING LIMIT
      REFUSING A REAL SEND, THE f146133 FIXES HEARD (2026-11-16 ~17:10–18:35
      UTC; Expo Go on emulator 37.1.11, Metro moved to wt-app at 924cdfb
      (node 20303 on 8081) — BEFORE items 1 and 2 landed, so neither was
      under test; the REAL wallet; 14 prompts, 13 titles read from the prompt
      window (the first, the C1 burn's, was answered before its title was in
      the dump — a helper slip, fixed for the rest), 2 cancelled on purpose;
      no repository file touched; .dev-wallet never read; nothing from the
      dev EOA; no renewal approved; THE CTO RE-READ all ten receipts on two
      RPCs per network (identical status, block, gas, log count) and the
      three changed USDC balances; the report with dumps and the arithmetic
      in the session scratchpad p28-emu1/REPORT.md; CI green on 71ebda5).
      (C1) BASE SEPOLIA → ARBITRUM SEPOLIA, 0.3 USDC, the Kernel as sender
      AND recipient: the confirm's one-operation sentence, "…Paying it in
      USDC through Circle's paymaster is not offered for bridging in this
      version.", the pinned TokenMessengerV2 risk line; ONE prompt; burn
      bundle 0x0df063e9edce08c4c6e32e42c0c3b341980275da466bbcdcd6d5366b72ac5e51,
      Base block 59643047 (17:34:38 UTC), 227,327 gas, userOp 0x66865c99…2a69
      nonce 11, DepositForBurn 300,000 with depositor and mintRecipient the
      Kernel, destination domain 3; Circle's attestation complete 976–997 s
      after the burn block; "Switch to Arbitrum Sepolia" then the mint FROM
      ACCOUNT 1'S REGULAR ACCOUNT TO THE KERNEL (prompt "Mint the bridged USDC
      on Arbitrum Sepolia") — tx
      0xcda2e049bdc9648f13f35c7070034090173398eb0166e2cdc4be82738af26ab6,
      block 329850783, 154,152 gas, MintAndWithdraw to the Kernel 300,000,
      usedNonces 0 → 1, the Kernel's Arbitrum USDC 745,442 → 1,045,442 and
      its Base USDC 21,466,350 → 21,166,350 (the CTO re-read both),
      "Delivered on Arbitrum Sepolia". (C2) ARBITRUM SEPOLIA → OP SEPOLIA,
      0.2 USDC from Account 1: approve 0xf65a6c36…f220 (block 329851895; the
      approval view's new "Total (worst case)" row and note seen), burn
      0x3555ba54722bbf0cdd7974de830b3229e6740934c28ba1348f6b1f00657b4244
      (block 329852244, 18:05:35 UTC, destination domain 2), the attestation
      complete 1,006–1,026 s after the burn block (THE FIRST MEASUREMENT OF
      THIS ROUTE), "Switch to OP Sepolia", the mint confirm with a separate
      "Layer 1 data fee (estimate)" row (first seen live) and "You receive
      0.2 USDC", mint
      0x7ececa1eb934e4b9d8bab6c1cead55233727ca39cf3e9129b6a42bf45dad13c3, OP
      block 51525470, 171,240 gas, l1Fee 902, Account 1's OP USDC 0 →
      200,000, "Delivered on OP Sepolia". (B) THE EVM SPENDING LIMIT (row
      19): 0.0001 test ETH per 1 hour, "Send anyway" and fee counting off; a
      0.0002 send warned at Review and REFUSED with NO prompt ("Over your
      spending limit" / "…Already spent in this window: 0 test ETH; this
      send: 0.0002 test ETH…"); 0.00005 sent with one prompt (tx
      0x0cfb620eacf0ddab47e733bb0f1da2c0a462ac588905dd0ce2aa24f8a80af255,
      block 12148896, 21,000 gas), the card "Spent in the current window:
      0.00005 of 0.0001 test ETH"; 0.00006 refused before any prompt; the
      limit removed behind its prompt. (A) f146133: four Lend sends from the
      Kernel on Arbitrum Sepolia (two supply-and-withdraw rounds of 0.1 USDC;
      bundles 0xda13fa0e…3a97, 0xebb50269…87ae, 0x34e7a4b6…d5a9,
      0x8cc6ca3d…fc02, blocks 329853341 / 329853903 / 329854998 / 329855515),
      one prompt each and NO refusal after a prompt, three Reviews refused at
      Review during a burst — but nothing shows whether a send-time estimate
      answered zero, so THE STAND-IN IS NOT SHOWN TO HAVE BEEN EXERCISED;
      TalkBack spoke the busy line ONCE and in full, the button's "disabled"
      queued behind it, then "Running the last checks before asking you to
      approve; nothing has been signed." once (the first time that stage was
      heard); the handle's cancel alert reads "Not sent". FINDINGS (fix slice
      dispatched for 2–5): (1) the Mac's screen was locked for the whole
      pass, so the emulator window could not be brought forward, qemu sat at
      PRI 4 for long stretches and dumps took 6–20 s — every timing is
      coarse; (2) the CCTP confirm's "Circle's USDC fee paymaster cannot pay
      for the first mint…" sentence shows for an OP Sepolia destination,
      where that paymaster has no code; (3) a mint sent from the regular
      account to the Kernel previews "No balance changes for your address…"
      and never says the USDC arrives at the smart account; (4) the CCTP
      smart-account burn confirm has no "Total (worst case)" row; (5) the EVM
      over-limit alert lacks the closing "Nothing was signed." the Solana one
      has; (6) the USDC renewal confirm shows the test-ETH limit box
      (harmless); (7) uiautomator drops the measured-time sentence (straight
      quotes; read from a screenshot). NOTED: the Kernel's Base Sepolia USDC
      was 21.466350 at the start, 20 more than the record — untraced, most
      likely a faucet deposit by the Chairperson (not confirmed). SPEND: 0.2
      USDC through Aave and back, 0.5 USDC bridged, 0.00005 test ETH. END
      STATE: Home, Ethereum Sepolia, Account 1, devnet OFF, language System,
      light mode, TalkBack OFF (level 6), protection OFF, IME ADBKeyboard, no
      limit, no Aave position; Metro node 20303 on 8081 from wt-app at
      924cdfb; qemu 86708 with caffeinate 86986.
- [x] Item 5 and the pass p28-emu1 findings — THE SPANISH GAPS, THE CCTP
      CONFIRM LINES, THE OVER-LIMIT ALERT (commit 8ea90f5; 36 files, +3,844
      / −270, one new — the golden fixture
      app/scripts/fixtures/i18n-sixth-pass-golden.json (83 cases over 22
      module functions); no packages/ change; check-bridge 446 (was 433),
      check-i18n 234 (216; mutants 43 → 49), check-spending-policy 202 (196),
      pins changed in place in check-aa, check-spl-tokens, check-devmode and
      check-home, none loosened; offline runner ALL GREEN in the CTO's
      isolated worktree on HEAD df6926b with --skip-bundle: checkout 0 /
      apply 0 / 36 files, the staged patch id c976165cf5ab equal to the
      verified worktree's and the agent's, engine 1,452, app 12,375 across 69
      suites, lint 0/0, tsc clean; the pre-commit scan clean; ten hand
      mutants caught by the agent (one survived first and its check was
      tightened); the agent was cut once by the session limit and resumed;
      not seen on a device). FINDINGS: (2) cctpPaymasterOfferedOn(caip2) =
      tokenGasPaymasterFor(caip2) !== null — the first-mint paymaster
      sentence shows only where Circle's paymaster is offered on the
      RECEIVING network (Base and Arbitrum Sepolia), nothing for an OP or
      Ethereum Sepolia destination; (3) the mint confirm, when the recipient
      written into the burn is not the sending account, says
      (bridge.mint.recipientOther, the one new id) "This mint pays {amount}
      USDC to {recipient}, the recipient written into the burn, not to the
      account sending it ({sender}). The balance-change preview below is
      simulated for the sending account only, so it does not show the USDC
      arriving.", accounts named by label, short addresses in speech; (4) the
      CCTP smart-account burn confirm gains Send's "Total {symbol} (worst
      case)" row (the fee in the network's coin; a burn carries no value);
      (5) spendingBlockAlertText ends "Nothing was signed." only when no
      "Send anyway" is offered — every caller runs the gate before the device
      check (Send, Swap, Staking, Bridge, Lend, Handle, WalletConnect, the
      pending card, cold signing); (6) NOT BUILT: filtering the limit notice
      by the sent asset could hide a limit the gate then applies (a test-ETH
      limit can count fees on a token send). SPANISH: 132 ids in one
      delimited block — 131 migrated from df6926b (86 literals, 33 templates,
      12 composites, each checked against the base commit; the golden replay
      0 differences) and the one new id; covered: both halves of Spending
      limits with the window chips through period-text.ts
      spendingWindowText (the mixed "…durante 1 hour…" sentence now "…durante
      1 hora…"), "Authentication cancelled." and every "Not sent" alert
      title, the balance-change preview's and the risk card's own headings
      and notes, the ENS risk lines, Home's Solana devnet card and token
      lines, the app-built Solana token-send sentences and confirm row
      labels, the "<coin> address" placeholders, the "Use Solana devnet"
      switch and notes. STAYS ENGLISH: prompt titles and the prompt's Cancel,
      header titles registered in App.tsx, engine-built sentences (the SPL
      quote notes, the preview rows "You send …", risk lines other than the
      ENS ones), the DCA and recurring over-limit texts, share texts.
      UNVERIFIED: everything on a device; the Spanish drafts (the reviewer on
      hold). Agent slips: its baseline run overlapped its edits (the brief's
      counts used); a mutant restore reverted a lint fix, caught and
      re-applied before the green run.
A NOTE ON THE HASHES BELOW (2026-11-30): the records from pass p28-emu2 on
were first committed locally as five separate record commits between the
three code commits. Before the push they were combined into one record
commit placed after the code commits, at the Chairperson's choice, so the
code commits were rebuilt and their hashes changed. Every hash below is a
commit on main; where a pass ran on a tree that held a since-combined
record commit, the hash named is the code commit with the same app and
engine code.

- [x] EMULATOR PASS p28-emu2 — THE SIGNET SWITCH, THE OVER-LIMIT ALERT, THE
      SPANISH SCREENS AND THE PRE-PROMPT BUSY LINES SEEN; THE BRIDGE NEVER
      REACHED A CONFIRM (reported as a hang, CORRECTED by pass p28-emu3: no
      provider was chosen); NOTHING SIGNED (2026-11-23 18:09–19:50 UTC; Expo Go on emulator
      37.1.11, a cold boot (the quick-boot snapshot did not load under
      swangle), Metro from wt-app at 41b489d, 2,468 modules; the Mac's screen
      was not locked; the REAL wallet; 6 prompts, every title read before it
      was answered, 4 cancelled on purpose; NO transaction on any network; no
      repository file touched; .dev-wallet never read; the driver's report
      was returned as a message, its screenshots and masked dumps are in the
      session scratchpad p28-emu2/). STATE ON ARRIVAL differed from the
      p28-emu1 end state: the language was Español, "Use Bitcoin signet" was
      already on, and Accounts 1 to 3 already had signet addresses in the
      public cache — the emulator was used with item 2's code after
      p28-emu1 and that use is not recorded (the Chairperson was asked).
      (A) ITEM 2, SEEN: the on-note and off-note as written; the Bitcoin row
      "Bitcoin signet" / "Bitcoin signet: test BTC, no value" / "Balance 0
      test BTC" with no fiat value; Receive "Receive test BTC" with the
      banner "TESTNET — Bitcoin signet is on. Amounts are test BTC, not real
      funds." and Account 1's address
      tb1qa5ppugvt2d2x66wtcrvdgpacz5gq490l2yatmw (m/84'/1'/0'/0/0); Activity
      "Bitcoin signet activity" / "No transactions found for this address.";
      Max refusing without a recipient and then with "No spendable coins on
      this address."; a bc1 recipient refused on signet ("Bitcoin signet:
      segwit address "bc1q…" is not valid on this network", read from a
      screenshot) and a tb1 recipient refused on mainnet; with the switch off
      the mainnet row back and the Bitcoin mainnet Send form's sentence
      exactly as written, the Ordinals and Runes warning below it. NOT SEEN:
      off by default, the pending card "Work out the signet address" and its
      prompt (the addresses were already derived), any signet transaction
      (the balance is 0: the CTO read the address on blockstream.info/signet,
      tx_count 0, on 2026-11-23; the driver read the same on
      mempool.space/signet). (B) ITEM 5, SEEN: with a limit of 0.0001 test
      ETH per 1 hour a 0.0002 send was refused with NO prompt and the alert
      ends "Nothing was signed." ("No se firmó nada." in Spanish); the limit
      removed behind its prompt; in Spanish the Spending limits screen ("El
      intervalo es móvil: un envío cuenta durante 1 hora después de
      enviarse.", the chips 1 hora / 24 horas / 7 días / 30 días /
      Personalizado), "No se envió" / "Autenticación cancelada.", the preview
      and risk headings, Home's Solana devnet card and the two developer
      switch rows. NOT SEEN: all three CCTP confirm lines (finding 1). (C)
      ITEM 1, SEEN: on the ERC-7677 USDC-fee confirm (Ethereum Sepolia, a
      0.00001 test ETH send from the Kernel) "Bundler gas estimate passed
      with Pimlico’s paymaster terms.", and after the tap, in order,
      "Checking the bundler’s gas estimate before asking you to approve. This
      can take up to about half a minute; nothing has been signed.", then
      "Running the last checks before asking you to approve; nothing has been
      signed.", then the device prompt (about 7 to 11 s after the tap; a
      screen recording with a variable frame rate); the prompt was cancelled
      because the fee's worst case, 3.22095 USDC, was above the pass's 1 USDC
      bound, so no bundle exists; a new recurring payment's Start showed
      "Starting the clock now and asking the bundler again…" and the busy
      line before its prompt, cancelled, nothing started. NOT REACHABLE on
      this wallet: cold signing (no watch-only account), guardian recovery
      (no guardians), passkeys (Expo Go). NOT RUN: TalkBack. (D) ITEM 0 —
      NOTHING OBSERVABLE: when the send-time estimate throws
      ImpossibleGasEstimateError, packages/chains-evm/src/smart-account.ts
      (about lines 597–610, read by the CTO) uses the pre-checked estimate
      without recording it; sendCalls returns only the hash and the
      operation, nothing is logged and the chain cannot tell the two cases
      apart, so no burst was attempted and nothing was spent. FINDINGS: (1)
      AS REPORTED, AND WRONG (see pass p28-emu3 below: the driver's own dumps
      show the provider row unchecked and the buttons reading "Get quotes",
      so no quote was ever requested; the CTO passed the report on without
      checking those dumps): THE BRIDGE REVIEW HANGS with no message — Base Sepolia, USDC, Circle
      CCTP, 0.1 USDC, three runs (the Kernel to Arbitrum Sepolia over 6 and
      over 4 minutes, the regular account to OP Sepolia over 3), both
      buttons disabled, no error and no timeout, while a Send Review on Base
      answered in 7 s; the same routes worked in p28-emu1 at 924cdfb; not
      diagnosed in this pass (pass p28-emu3 dispatched); (2) the unrecorded
      use above; (3) on the recurring payment's Start the busy line sits
      below the fold, its second half under the TESTNET banner; (4) English
      left on Spanish screens outside the "stays English" list: the Settings
      → Tokens hint sentence and "Find my tokens", the chip "test ETH
      (network coin)", "SAVED CONTACT" / "Saved contact", Home's account-card
      accessibility label (from a dump, not heard); (5) uiautomator again
      drops text that contains straight quotes; (6) Expo Go's floating Tools
      button covers the "Use Solana devnet" switch at some scroll positions
      (Expo's overlay, not the app); (7) the quick boot did not load; (8) a
      note: the ERC-7677 worst-case fee for a 0.00001 test ETH send is
      3.22095 USDC. A fix slice for (3), (4) and the item 0 signal was
      dispatched. Driver slips: one BACK closed the Send form, an amount
      typed into the recipient field once (refused by the form), text typed
      once with no field focused; nothing was sent. END STATE: Home, Ethereum
      Sepolia, Account 1, devnet OFF, signet OFF, language System, light
      mode, TalkBack OFF, IME ADBKeyboard, no limit, nothing recurring;
      screen protection OFF by inference only (adb screenshots worked).
- [x] The pass p28-emu2 fixes — THE ESTIMATE STAND-IN REPORTS ITSELF, THE
      START BUSY LINE STAYS IN VIEW, TEN MORE SPANISH IDS (commit 5caf6f6; 41
      files, +1,008 / −92, one new — the golden fixture
      app/scripts/fixtures/i18n-seventh-pass-golden.json; no new dependency;
      engine 1,452 → 1,453 (smart-account.test 61 → 62), check-aa 479 → 496,
      check-i18n 234 → 254, check-pending 391 → 399, check-subscriptions 203
      → 206, check-dca 175 → 177; offline runner ALL GREEN in the CTO's
      isolated worktree on 41b489d plus this record, with --skip-bundle,
      after an engine
      rebuild: engine 1,453, app 12,425 across 69 suites, lint 0/0, tsc
      clean; the staged patch id f4e512f5aff9 equal to the verified
      worktree's; eleven hand mutants and the in-suite mutants caught by the
      agent; the CTO read the engine hunk; not seen on a device). (a) ITEM 0:
      SmartAccountClient.sendCalls returns gasEstimateSource, 'pre-checked'
      only when the pre-checked estimate replaced an impossible send-time
      answer, otherwise 'send-time'; it only reports — a new engine test pins
      that the stand-in and a fresh answer with the same numbers give the
      same signed operation, hash and requests; cold signing never passes a
      pre-checked estimate. The app carries the value through sendAa,
      sendSessionCalls, submitGuardianRecovery and sendPasskeyCalls, keeps it
      with the pending record as one optional key (gasEstimate:
      'pre-checked'; old records parse unchanged) and, only when the stand-in
      was used, shows aa.gasStandIn.sent — "The bundler’s gas estimate at
      send time was unusable, so the estimate checked before you approved was
      used for this operation’s gas limits. Nothing else changed." — under
      the hash on 13 result views and on Activity's pending card. NOT
      COVERED: the Bridge result view (the Bridge screen was being changed
      separately; its pending card still shows the sentence); the result
      views read an in-memory set of 64 hashes that an app restart empties,
      after which only the pending card shows it. (b) FINDING 3: on the
      subscription, recurring payment and recurring swap reviews Start stays
      in place, disabled, with the busy line directly under it, as on the
      Send screen's smart-account confirm; no scroll-into-view was added, so
      a Start tapped at the very bottom edge could still leave the line below
      the fold. (c) FINDING 4: ten ids migrated with Spanish drafts —
      settings.tokens.fee and feeUsdc, tokens.find.title and again,
      limits.token.native ("{symbol} (moneda de la red)"), contacts.saved,
      and the four account-switcher accessibility labels; the "Find my
      tokens" left inside the Spanish settings.tokens.perNetwork draft now
      reads “Buscar mis tokens”. THE SECRET SCAN REFUSED THE FIRST COMMIT:
      one line of the new golden fixture (the Ethereum Sepolia token list,
      which prints Circle's public Sepolia USDC address) equalled a line of
      a local private file; the scan and its allow list were left alone, the
      CTO removed that one case (13 → 12; the Base Sepolia, Arbitrum Sepolia
      and mainnet cases cover the same function), the scan then passed and
      the runner was repeated on the revised patch (the agent's patch id was
      5a4bb46ab879). UNVERIFIED: everything on a device; that the stand-in
      fires on a real send; the Spanish drafts.
- [x] EMULATOR PASS p28-emu3 — NO BRIDGE HANG; THE THREE CCTP CONFIRM LINES
      SEEN; A BURN FROM THE KERNEL AND A MINT TO IT (2026-11-23 about
      19:55–20:45 UTC; Expo Go, Metro from wt-app at 41b489d and, after a
      reload, 41b489d plus the bridge fix; the REAL wallet; 3 prompts, each
      title read first, none cancelled; .dev-wallet not read by the driver;
      THE CTO RE-READ both receipts on two RPCs per network and the p28-emu2
      dumps). THE "HANG" OF p28-emu2 WAS NOT A HANG: on the same code every
      Review answered within about 6 s (the regular account to OP Sepolia,
      the Kernel to Arbitrum Sepolia and to OP Sepolia); the earlier pass's
      own dumps show the CCTP row with checked=false, the hint "One provider
      serves this route; choose it to continue." and the buttons reading
      "Get quotes", and the buttons are disabled while no provider is
      chosen, so no quote was requested. REPRODUCED: with the amount field's
      keyboard open, one tap on the provider row only closed the keyboard and
      chose nothing. Not a regression (924cdfb gates the buttons the same
      way). The choice is also cleared, by design since 8110b7b, when the
      destination, asset or network changes or the screen is reopened.
      Reachability from inside the emulator was normal. THE CONFIRM LINES OF
      ITEM 5: (i) the Kernel's burn confirm on Base Sepolia shows the row
      "Total test ETH (worst case)" (0.0000048628482 test ETH); (ii) no
      first-mint paymaster sentence for an OP Sepolia destination where the
      Kernel holds 0 USDC; (iii) the mint confirm reads "This mint pays 0.1
      USDC to Account 1’s smart account
      (0xD31c2C54F21684eE2026a6C41e391130BdEeD8FA), the recipient written
      into the burn, not to the account sending it (Account 1
      (0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F)). The balance-change
      preview below is simulated for the sending account only, so it does
      not show the USDC arriving." TRANSACTIONS: the burn of 0.1 USDC from
      the Kernel on Base Sepolia, bundle
      0xe57849bd57ac93bc118b3435b6aa15db9771d7eb5bdb30f7a7accccef129327a,
      block 62715479, 227,327 gas, 9 logs; Circle's attestation first seen
      complete about 1,344–1,374 s after the burn block; the mint from
      Account 1 on Arbitrum Sepolia,
      0x5dab1a47acce36cc40fc0bcddba69577fa2338c5d655ac2d53e53786a589fa51,
      block 332079637, 154,169 gas, 4 logs; the Kernel's Base USDC
      21,166,350 → 21,066,350 and its Arbitrum USDC 1,045,442 → 1,145,442
      (the driver's reads). A FINDING WITHDRAWN: the driver first reported
      that "Running the last checks before asking you to approve; nothing has
      been signed." stays on screen while the operation is signed and sent.
      Asked for its evidence, it had one uiautomator dump, not kept, taken
      5 to 11 s after the fingerprint and 2 to 8 s before the app recorded
      the send: it shows the confirm view with that line and the disabled
      button, and no "Signing and submitting to the bundler…". The Bridge
      confirm draws the line only while the phase is not 'aa-sending' and
      sets that phase as soon as the device check returns, so the dump shows
      at most that the prompt's result had not yet reached the app on a slow
      emulator (or a stale accessibility tree); nothing had been signed, so
      the sentence was not untrue. No defect is recorded. Driver slips: it ran the repository's secret scan in its
      worktree unasked (it printed no value); a filtered dump line printed
      Account 1's public address. END STATE: Home, Ethereum Sepolia, Account
      1, devnet and signet OFF, IME ADBKeyboard, TalkBack OFF; language,
      theme, screen protection and limits not re-read; Metro still serves
      41b489d plus the first bridge patch, not HEAD.
- [x] The Bridge form fix — A PROVIDER TAP LANDS WITH THE KEYBOARD OPEN, THE
      DISABLED BUTTONS SAY WHY, QUOTES ARE BOUNDED (commit 3b359a7; 7 files,
      +301 / −14, app only; check-bridge 446 → 463, check-i18n 254 → 256; the
      driver's patch, cut against 41b489d, was rebased by the driver onto
      5caf6f6 keeping both string blocks; offline runner ALL GREEN in the
      CTO's isolated worktree on 5caf6f6 with --skip-bundle: engine 1,453,
      app 12,444 across 69 suites, lint 0/0, tsc clean; the staged patch id
      70ca08766dff equal to the verified worktree's and the driver's; six
      scripted and six hand mutants caught; the pre-commit scan clean). The
      form's scroll view takes keyboardShouldPersistTaps "handled" (as the
      Swap form does); bridge.form.chooseProviderFirst — "Get quotes and
      Review stay off until you choose a provider under “Choose a provider”
      above." — is drawn right above the disabled buttons while a provider
      could be chosen and none is; Review on both paths and each Get quotes
      row run under withBridgeQuoteDeadline (60 s, the size of the Activity
      page bound), which ends with bridge.quote.timeout — "The quote was
      stopped: no answer came within {seconds} seconds. Nothing was signed or
      sent. Try again in a moment." — and drops a late answer; ordinary
      JSON-RPC reads had no bound (the engine's transport bounds broadcasts
      only). SEEN ON THE EMULATOR (on 41b489d plus the first patch): one tap
      on the provider row with the keyboard up selects it; the new line
      shows and goes. UNVERIFIED: the timeout sentence on a device, the
      Spanish drafts, TalkBack's reading of the new line.
- [x] Emulator pass p28-emu4 — THE BRIDGE FORM FIX AND THE P28-EMU2 FIXES
      SEEN AT HEAD; THE STAND-IN DID NOT FIRE IN FOUR SENDS; THE ERC-7677
      SEND COMPLETED (2026-11-23, about 21:07–22:17 UTC; one driver; Expo Go
      on the AVD "shiba"; Metro's worktree removed and rebuilt at 3b359a7,
      2,468 modules; the real wallet; seven device prompts, each title read
      before it was answered, one cancelled on purpose; no repository file
      changed). The CTO checked each claim below against the pass's numbered
      dumps and screenshots and re-read the five receipts and the end
      balances on two public RPCs each; what it did not check is marked.
      THE BRIDGE FORM (3b359a7), ENGLISH AND SPANISH: with no provider chosen
      on Base Sepolia → Arbitrum Sepolia, the line "Get quotes and Review
      stay off until you choose a provider under “Choose a provider” above."
      sits directly above Get quotes and Review, both disabled; with the
      amount field focused and the keyboard shown, ONE tap on "Circle CCTP
      (USDC)" checks the row and leaves the field focused; the line is then
      gone and both buttons are enabled; Review reached "Step 1 of 2 —
      Approve exactly the amount" within about 2 to 5 s (nothing approved).
      In Spanish the line reads "Obtener cotizaciones y Revisar siguen
      desactivados hasta que elijas un proveedor en «Elige un proveedor»,
      más arriba." with both buttons disabled, and it goes when the provider
      is chosen. The 60-second timeout sentence was not provoked. THE
      RECURRING START (5caf6f6): on a recurring payment review (Base
      Sepolia, 0.00001 test ETH, every 2 minutes, 3 payments) the Start
      button stays in place, disabled, with "Checking the bundler’s gas
      estimate before asking you to approve. This can take up to about half
      a minute; nothing has been signed." directly under it and fully above
      the test-network banner (screenshot and a screen recording); "Running
      the last checks…" and "Starting the clock now…" were not caught (the
      recording has gaps of up to about 0.5 s). The prompt was cancelled:
      "Not granted" / "Authentication cancelled.", and Sessions lists
      nothing. The subscription and recurring-swap reviews were not run.
      THE SPANISH IDS OF 5caf6f6: the Settings → Tokens hint with its USDC
      fee sentence, "Buscar mis tokens" as a heading, the limit chip "✓ test
      ETH (moneda de la red)", "Contacto guardado" on the Send form, and
      TalkBack's "Cuenta activa: Account 1. Cambiar de cuenta. Button" on
      the account card. STILL ENGLISH UNDER ESPAÑOL (seen): the account
      card's "Switch ▾"; the account sheet ("What is backed up?", "More
      accounts below — scroll the list.", "Import a private key", "Manage
      accounts", "Close", the multisig line, "On Ethereum Sepolia"; the
      driver's reading of a screenshot, not re-read by the CTO); most of the
      Tokens screen ("Tracked tokens on Base Sepolia", the intro, "USDC · 6
      decimals", the two paragraphs under "Buscar mis tokens", the
      accessibility labels "Send USDC" and "Remove USDC from tracked
      tokens"; "Add a token" and its form are the driver's reading); the
      contacts picker ("Base Sepolia contacts", "The picked address is
      checked exactly like a typed one…", "Close"); the Bridge provider
      card's "There is no refund…" and "Circle documents…" paragraphs (the
      driver's reading). ITEM 0, THE ESTIMATE STAND-IN: four Lend
      operations of 0.1 USDC from the Kernel
      (0xD31c2C54F21684eE2026a6C41e391130BdEeD8FA) on Arbitrum Sepolia,
      about 2.5 to 3 minutes apart (supply, withdraw, supply, withdraw
      all). The stand-in sentence is in no result view and on no Activity
      card: in these four sends the bundler's send-time estimate was usable
      every time, so the stand-in was not exercised. Item 0 stays open; a
      run under heavier bundler load was not tried. The four, each status 1
      with its UserOperationEvent success 1 on sepolia-rollup.arbitrum.io
      and publicnode: userOp 0xd55a16bc…080e71be in transaction
      0x2583f1b6f919ac52a03b44915fe82040361a94e8e79a34bff529ffce5abaea7f
      (block 332093671, 316,046 gas, nonce 12); 0x6014c4cb…1b9b40d0 in
      0x651e4df51bf256cef27ec186216f43bd59e4cf3b6a637bb09265dde34428e698
      (block 332094508, 292,527 gas, nonce 13); 0xdc70de6d…25004b5d in
      0x6830adc42cbc52e4f6427883a6b4963970257a3693ef7430e86f58d5214bd9bb
      (block 332095095, 316,034 gas, nonce 14); 0x813cd6ae…42b19e1e in
      0xadc896f557331e3055d04ecf080a8b3ecce32bbeb22a22f9288c2f3c2f5b943c
      (block 332095680, 292,868 gas, nonce 15); fees 0.000026293832944 test
      ETH in all. Afterwards the Kernel holds 1,145,442 USDC base units and
      0 of the aToken, as before the pass. THE ERC-7677 USDC-FEE SEND
      (Ethereum Sepolia, 0.00001 test ETH to the burn address): the confirm
      read "up to 3.197854 USDC" and "Bundler gas estimate passed with
      Pimlico’s paymaster terms."; TalkBack spoke "Checking the bundler’s
      gas estimate before asking you to approve. This can take up to about
      half a minute; nothing has been signed." once and "Running the last
      checks before asking you to approve; nothing has been signed." once
      (the second about 8 s after the prompt window had taken focus; the
      speech log shows it right after the first, long line and a usage
      hint, so it was probably waiting in TalkBack's queue, which was not
      tested; the driver's own dump then suspended TalkBack for about
      10 s); the result view read "Included
      on-chain — succeeded." and "Network fee charged: 1.702806 USDC" (the
      driver's reading of a screenshot; the Activity row's "−1.702806 USDC"
      is in a dump). Transaction
      0xf885c46449ca2d205a557c471f68087c171936ac2be7bed442c7ad713f6f03a5,
      block 12198473, status 1, 335,488 gas, 7 logs, userOp
      0xff152ca8f9bead1963437e7f1d1f6f2d039bc819ffac828b6c49c3d4d6f657af,
      nonce 42, success 1 (publicnode and Tenderly); the Kernel's USDC
      23,685,052 → 21,982,246. No stand-in sentence there either.
      FINDINGS: (1) THE LEND FORM SWALLOWS THE FIRST TAP ON REVIEW WHILE THE
      AMOUNT KEYBOARD IS OPEN (three of three): the tap closes the keyboard
      and moves the button, and a second tap opens the review. LendScreen's
      form scroll view does not set keyboardShouldPersistTaps, the same
      cause the Bridge form had; the Send form took one tap. (2) ON THE LEND
      SMART-ACCOUNT CONFIRM, "RUNNING THE LAST CHECKS BEFORE ASKING YOU TO
      APPROVE; NOTHING HAS BEEN SIGNED." IS STILL DRAWN 6 TO 10 S AFTER THE
      FINGERPRINT (a screenshot on each of the four sends, this time kept),
      before "Signing and submitting to the bundler…" replaces it. The
      screen draws the line until the device check returns to the app, so
      nothing has been signed while it shows and "nothing has been signed"
      is true; "before asking you to approve" is out of date once the
      prompt is up or answered. This is the observation withdrawn for want
      of evidence in pass p28-emu3, now with evidence, and it is a wording
      defect, not a signing one. (3) The Spanish leftovers above. (4)
      uiautomator again dropped a paragraph that contains straight quotes.
      TOOLING: with TalkBack on, adb taps activate at once, so focus was
      moved with a uinput keyboard; a uiautomator dump suspends TalkBack
      while it runs. NOT REACHABLE WITHOUT THE CHAIRPERSON: the signet
      pending card (needs a new account), the cold-signing line (needs a
      watch-only account), guardian recovery (no guardians are set up).
      Driver slips: two taps meant to focus the account card opened the
      account sheet (closed; Account 1 stayed active); its masking helper
      left the first six characters of what it reports as the app's
      built-in WalletConnect project id (a constant in
      app/src/wallet/walletconnect.ts) in nine scratch dumps and once in
      its own output, since fully masked; it read nothing under
      .dev-wallet. END STATE (each read): Home, Ethereum Sepolia, Account 1,
      devnet and signet OFF, language System ("In use now: English."),
      TalkBack OFF, screen protection OFF (the switch), no limit on Base or
      Ethereum Sepolia, nothing recurring on Base Sepolia, no Aave
      position; Metro serves the worktree at 3b359a7.
- [x] The p28-emu4 fixes — FORMS TAKE ONE TAP WITH THE KEYBOARD OPEN; THE
      LAST PRE-PROMPT LINE STAYS TRUE WHILE THE PROMPT IS UP (commit
      886738f; 12 files, +76 / −12, app only; written by the CTO in the main
      checkout; offline runner ALL GREEN with --skip-bundle: engine 1,453,
      app 12,453 across 69 suites, lint 0/0, tsc clean; check-notes 229 →
      238; the pre-commit scan clean). FINDING 1: the form scroll views of
      Lend, Staking and the Solana token send, the Tokens and Solana tokens
      screens and Settings take keyboardShouldPersistTaps "handled" (React
      Native's default swallows the first tap outside a focused field to
      close the keyboard). check-notes now sweeps every file under
      src/screens and src/components: a ScrollView whose own JSX holds a
      <TextInput must pass taps through; Settings is pinned by name (its
      fields are inside child components); six mutants, one per changed
      screen, are caught. The sweep is lexical: a field inside a child
      component of some other screen is not seen by it. FINDING 2:
      aa.prePrompt.final now reads "Running the last checks, then waiting
      for your approval on this device; nothing has been signed." (Spanish
      draft: "Haciendo las últimas comprobaciones y esperando después tu
      aprobación en este dispositivo; no se ha firmado nada."). No stage or
      timing changed. NOT DONE: the Spanish leftovers of pass p28-emu4 (the
      account sheet, the Tokens screen, the contacts picker, the Bridge
      provider card, "Switch ▾"). UNVERIFIED: everything on a device,
      including that a button tapped on these screens now leaves the
      keyboard open where it used to close it; the Spanish draft.
- [x] Pass p28-ios3 — THE P28-EMU4 FIXES SEEN ON ANDROID; THE iOS SIMULATOR
      THIRD PASS (ITEM 6) WITHOUT ITS SMART-ACCOUNT SEND (2026-11-23,
      22:38–23:45 UTC; one driver; Metro's worktree rebuilt at 886738f,
      2,468 modules; nothing signed or sent on either device; no
      transaction; no repository file changed). The CTO checked the claims
      below against the pass's dumps, screenshots and text captures; what
      it did not check is marked. ANDROID (the real wallet, two prompts:
      the unlock, and "Supply 0.1 USDC to Aave from your smart account",
      cancelled): the bundle holds the new sentence once and the old ending
      not at all. (A1) On the Lend form on Arbitrum Sepolia, with the
      amount field focused and the keyboard shown, ONE tap on Review opened
      the review ("YOU SUPPLY 0.1 USDC"); pass p28-emu4 needed two, three
      times of three. (A2) On the confirm, a recording shows "Checking the
      bundler’s gas estimate before asking you to approve. This can take up
      to about half a minute; nothing has been signed." for about 0.7 s,
      then "Running the last checks, then waiting for your approval on this
      device; nothing has been signed." until the prompt's secure window
      blanked the recording; after the cancel that line was drawn for
      about another 0.3 to 0.5 s (the driver's frame times), then "Not
      sent" / "Authentication cancelled.". How long it stays after an
      ACCEPTED prompt was not looked at again. (A3) On the Tokens screen
      (Base Sepolia), with "abc" typed and the keyboard open, one tap on
      "Look up token" produced "An Ethereum address is 0x followed by
      exactly 40 hex characters." with the field still focused; no token
      was added. The button sat partly under the test-network banner. END
      STATE (each read by the driver; the switches, the language and Home
      re-read by the CTO in the dumps): Home, Ethereum Sepolia, Account 1,
      devnet and signet OFF, language System, screen protection OFF,
      TalkBack OFF, no Aave position, nothing recurring; Metro serves the
      worktree at 886738f. iOS (a Debug Simulator build from 886738f in the
      worktree wt-ios3: prebuild 3.5 s, pod install 59 s with "[QuickCrypto]
      ✅ Static OpenSSL ready", xcodebuild "BUILD SUCCEEDED" in about 11
      minutes, the app 138 MB x86_64, all as the driver reports; a new
      device "shiba-ios3", iPhone 17 on iOS 26.5, because the second pass's
      device no longer exists; its own Metro on 8083; a THROWAWAY wallet
      with a new phrase, captured only into a 0700 folder, never printed,
      removed with rm -P after the in-app wipe; driven by screenshots, text
      recognition and synthetic clicks). (B1) THE NAME FIELD'S TAG DOES NOT
      DO WHAT cfb9f39 HOPED: on Import a private key, with "Account name
      (optional)" focused, iOS still shows its "Passwords" bar above the
      keyboard (a screenshot; the driver typed one letter and saw it land in
      the name field). The private-key field shows the bar too (that it was
      the focused field is the driver's inference from the keyboard
      layout). The source comment already called the tag an inference.
      Simulator only. (B2) BITCOIN: the mainnet Send form's header reads
      "Bitcoin • Mainnet • from Account 1 (bc1q…)" with the full Ordinals
      and Runes warning; with Ethereum Sepolia chosen it adds "This send is
      on Bitcoin mainnet, with real funds. The TESTNET banner at the bottom
      of the screen is about the Ethereum network chosen in Settings →
      Developer, not about this send." and the Sepolia banner is still
      drawn (the plan's wording was "no longer shown"; item 2 built the
      sentence instead). With "Use Bitcoin signet" on: the banner "TESTNET
      — Bitcoin signet is on. Amounts are test BTC, not real funds.", the
      header "Bitcoin signet • TESTNET • from Account 1 (tb1q…)", and no
      Ordinals warning; Home's signet row and the switch's notes are the
      driver's reading. Signet was turned off again. No Bitcoin
      transaction. (B3) THE BUSY LINES ON iOS: NOT DONE. A new wallet has no
      bundler endpoint, so its Send form offers no smart-account option
      (seen), and the only bundler endpoints on this Mac are in the dev
      wallet's files and in the real wallet's Settings, which a driver may
      not read. The driver did not choose a public bundler on its own and
      did not fund the throwaway wallet. This needs the Chairperson: a
      bundler endpoint for a throwaway wallet. FINDINGS ON iOS: (1) the
      Passwords bar, above. (2) THE KEYBOARD COVERS THE FOCUSED FIELD: on
      Import a private key the focused field stays under the keyboard, and
      on the Tokens screen the address field and "Look up token" are both
      under it and a drag does not bring them up (screenshots). Import a
      private key already wraps its scroll view in a KeyboardAvoidingView
      with "padding" on iOS, so that alone is not enough there; the Tokens
      screen has nothing. No fix was written: it needs the Simulator to
      try it. (3) With the keyboard open, one tap on the visible "Find my
      tokens" button landed (the 886738f change on iOS). Not fixed in this
      pass: any of the three. ALSO FOUND: a Simulator device "shiba-ios-p28"
      with the app installed, made on 2026-11-16 or 17, that no record
      mentions; it was left alone. KEPT: the worktree wt-ios3 (2.5 GB) and
      its derived data (3.2 GB) in the scratchpad, the device shiba-ios3
      shut down, "Connect Hardware Keyboard" ticked again. Driver slips: a
      mistyped tap coordinate and a Back tap under an alert on Android, no
      visible effect; one tool call (a scroll to show the empty bundler
      field) was refused by the permission check and nothing was captured.
      NOT VERIFIED: everything in B3; a real iPhone; any spoken line.
- [x] Emulator pass p28-emu5 — THE SIGNET PENDING CARD CANNOT BE REACHED
      WITH A NEW ACCOUNT; THE COLD-SIGNING BUSY LINE SEEN AND HEARD; ONE LEND
      SEND REFUSED AFTER AN ACCEPTED PROMPT; STARGATE ETH DELIVERED TO AN
      EIP-7702-UPGRADED ACCOUNT (2026-11-30 19:40–21:06 UTC; the last pass
      of phase 28; Expo Go on the emulator, cold-booted after the Mac's
      reboot; Metro from the scratchpad worktree wt-app at 24ae937; the REAL
      wallet; ten device prompts, none cancelled; no repository file
      touched; nothing under .dev-wallet read, no scripts/testnet script
      run; the evidence, numbered 001 to 149 with captures.log, in the
      session scratchpad p28-emu5/, which a reboot clears. THE CTO re-read
      all eight receipts on two public RPCs per network (identical status,
      block, sender, value, gas and log count), decoded the delivery
      transaction's three logs, re-read Account 4's code on Ethereum,
      Arbitrum and OP Sepolia (none, two RPCs each), the Kernel's USDC and
      aToken balances on Arbitrum Sepolia, and the cited code lines; and
      looked at the refusal alert, the tracking panel and Home's signet
      row in the screenshots, and read the spoken log and the cold-sign
      and revoke dumps). APPROVED BY THE CHAIRPERSON ON 2026-11-30 for this
      pass: adding an Account 4 and one watch-only account to the real
      emulator wallet. BASELINE: Account 1 active on Ethereum Sepolia;
      Accounts 1 to 3, Multisig 2 and Multisig 3; the language was set to
      Español and "Use Bitcoin signet" was ON, neither set by a recorded
      pass (the Chairperson said on 2026-11-30 that unexplained device state
      was probably their own clicks); both were put back (System, OFF).
      (A) THE SIGNET PENDING CARD NEVER APPEARED. "Add account" (one prompt,
      "Unlock your recovery phrase to create the account") made Account 4,
      0x0C66dA7a001fae566dfd21155A36a84770695268, derivation index 3, and
      made it active. Turning "Use Bitcoin signet" on raised no prompt and
      Home went straight to a "Bitcoin signet" row (tb1q2en6jp…6q0ep8hn,
      "Bitcoin signet: test BTC, no value", 0 test BTC); Receive shows
      tb1q2en6jpw58sy6l399a0a4c2jr3dp9w36q0ep8hn and the path
      m/84'/1'/3'/0/0. The reason is in the code: adding an account derives
      its signet address under the add-account prompt itself (derivePublic
      in app/src/wallet/WalletContext.tsx, whose comment reads "so the
      switch never needs a prompt for an account derived from now on"). So
      the card "Work out the signet address" and its prompt can only show
      for an account whose cached public data was written before d3a79be,
      and Accounts 1 to 3 were already derived for signet before pass
      p28-emu2. On this wallet the card is unreachable (the last step is an
      inference from the code and from what was seen); the offline checks
      of d3a79be remain its only verification. Signet OFF again. (B) THE
      COLD-SIGNING BUSY LINE (item 1). One watch-only account, "Dev EOA
      watch", was added for the dev EOA's public address
      0x16DA2CAeaDa26516F919C6872F6C38AB378CaC5C (taken from docs/DEMO.md;
      no prompt, no key). On Ethereum Sepolia, "Send with an off-line
      signer" with "Send from the smart account" on showed the watched
      owner's Kernel 0xc995E49acA5C888F4FF1E50E8467E9fFc31CC5AC,
      "Deployed.". Review of 0.00001 test ETH to the 0x…dEaD address passed
      ("Bundler gas estimate passed"). On "Show for the off-line signer"
      the line read, word for word, "Checking the spending limits, the
      bundler’s minimum fee and its gas estimate before the request for the
      off-line signer is shown. This can take up to about a minute; nothing
      has been signed or sent." It appeared about 0.25 s after the tap and
      stayed about 5.25 s; both buttons ("Show for the off-line signer" and
      "Back") are REPLACED meanwhile by a spinner labelled "Preparing the
      request for the off-line signer" with the line below it, so no frame
      shows a disabled button. Then the request view "For the off-line
      signer" in two QR parts; "Submit to the bundler" stayed disabled; no
      signature was entered and nothing was submitted. With TalkBack on,
      the line was spoken ONCE and in full as an announcement, about 2.5 s
      after the tap (the spoken log); the arrival of the request view was
      not announced. TalkBack OFF afterwards. Not seen:
      coldSign.prePrompt.submit, because nothing was submitted. (C) THE
      LAST PRE-PROMPT LINE AFTER AN ACCEPTED PROMPT, three Lend sends from
      Account 1's Kernel (0xd31c2c54f21684ee2026a6c41e391130bdeed8fa) on
      Arbitrum Sepolia. Timings are from 4-frames-per-second screen
      recordings whose start time was estimated from the log, so they are
      good to about half a second. Supply 0.1 USDC, first try: the line
      "Running the last checks, then waiting for your approval on this
      device; nothing has been signed." stayed about 18 s after the
      fingerprint touch, then "Signing and submitting to the bundler…" for
      about 3 s, then an alert: "The gas estimate grew. Please review
      again." / "The gas estimate grew: the bundler's fresh gas estimate
      makes the worst-case fee 21670460718480 wei, above the 21670308475200
      wei you reviewed. Nothing was signed or sent. Review the operation
      again: the new quote shows the higher fee, and the wallet never signs
      more than the worst-case fee you approved." The chain agrees: the
      Kernel's USDC and its EntryPoint nonce (16) were unchanged. The growth
      was 152,243,280 wei, about 0.0007 %. Supply, second try: the line
      stayed about 17.5 to 18 s after the touch, the submitting line about
      2.5 s, then "Supplied 0.1 USDC; your position is now 0.1 USDC"
      (bundle 0xff09891fed6197dc55096825f0612d89fa11ec6f24b418401b845fd8a28a76a4,
      block 333987223, userOp 0xa3fbb4f2…4722, nonce 16, success, actual
      cost 7,033,872,636,000 wei). Withdraw all: about 17 s, then about
      3.5 s, then "Withdrawn 0.1 USDC to this account; your position is now
      0 USDC" (bundle
      0x1257a4447314ea19fd88f64e98de53110053d2302343b9574d43554ae72f57ed,
      block 333988098, userOp 0x51208ea3…c01c, nonce 17, success, actual
      cost 6,149,076,478,000 wei). The Kernel holds 1,145,442 base units of
      USDC again and 0 of the aToken. THE ESTIMATE STAND-IN SENTENCE was on
      neither result view and on neither "Pending on this phone" card;
      after the cards settled, Activity lists no smart-account operations
      on Arbitrum Sepolia (no history indexer is configured there), so a
      settled Activity card could not be checked. Item 0 stays open: the
      stand-in has still not been seen firing. (D) STARGATE INTO AN
      EIP-7702-UPGRADED ACCOUNT, wholly through the app, with Account 4
      only. The upgrade is offered on Ethereum, Base, Arbitrum and OP
      Sepolia and Stargate serves Ethereum, Arbitrum and OP Sepolia (the
      driver's reading of app/src/config/evm-chain.ts and
      app/src/wallet/delegation.ts); the route chosen was Ethereum Sepolia
      to Arbitrum Sepolia. Funding from Account 1's regular account: 0.001
      test ETH on Sepolia (tx
      0x1124a4b0926279c3bc3f4f102b6a82b25efb9aa9b4111cc8b75912371975ba14,
      block 12245675, 204,600 gas and one Transfer-shaped log from the
      system address; the confirm's worst case was 207,391 gas; Account 4
      had never been used on Sepolia, which fits the state-creation
      repricing of docs/THREAT_MODEL.md F-65, though the cause was not
      separately established) and 0.0001 on Arbitrum Sepolia (tx
      0x687871c023a39a3076bd4b18542839354daa72f2c8d2826da3e997f424136cc7,
      block 333988991, 21,005 gas). Upgrade on Arbitrum Sepolia with
      "Upgrade now with a transaction" (prompt "Approve upgrading this
      account"; tx
      0x935964afcad4649f4fb74db2868397c81c952435e066273ca45aa37ce30b179c,
      block 333989272, type 0x04, authorization for
      0xd6CEDDe84be40893d153Be9d467CD6aD37875b28); Account 4's code at the
      delivery block was 0xef0100d6cedde84be40893d153be9d467cd6ad37875b28
      (the CTO, on the one RPC that still served that state). Bridge of
      0.0005 test ETH from Account 4 on Sepolia through LayerZero
      (Stargate) (prompt "Bridge 0.0005 test ETH to Arbitrum Sepolia
      through LayerZero (Stargate)"; tx
      0xc2e3ee85f91ade018659da280c808d2a5dfa1df61a1650a543a2f6c22c9e3e6f,
      block 12245813, 20:48:00 UTC, value 0.000608479814372558: the amount
      plus a messaging fee of 0.000108479814372558; pool fee 0.000001). The
      confirm carried the warning "Your regular account has contract code
      on Arbitrum Sepolia (an account upgrade, for example). Stargate’s
      2,300-gas delivery may not be accepted there; the ETH would then wait
      in Stargate’s pool, and the tracking below offers the transaction
      that delivers it." THE ETH WAS DELIVERED DIRECTLY, NO RETRY NEEDED:
      the tracking panel went from "On its way" to "Delivered on Arbitrum
      Sepolia" and offered no retry; the delivery transaction
      0x2b456441b705ca8762e7cf82ca0bf0e76253de07279a3a0ea050812ed23684ec
      (block 333990675, 20:49:26 UTC, 86 s after the source block) has
      three logs: OFTReceived for GUID 0xbaa43f31…e958 with
      499,000,000,000,000 wei to Account 4, a LayerZero endpoint event, and
      Received(address,uint256) emitted BY ACCOUNT 4 ITSELF, that is, by
      the Kernel code it delegates to, for the same amount from the pool.
      No UnreceivedTokenCached. docs/BRIDGING.md section 15.8 had listed
      this case as not tested; it is now tested once, with one amount, on
      one route, and the section says so. The stranded case and its retry
      were therefore NOT exercised and stay unseen live. Revoke on
      Arbitrum Sepolia (prompt "Approve undoing the upgrade"; tx
      0x7e92ee4ad20246e35ce21fbc0820ac59335e291bd5a40408beeb34ba245a0e54,
      block 333991933, authorization for the zero address); Account 4
      holds no code on any of the three networks. SPEND: 0.0011 test ETH
      moved from Account 1 to Account 4 (0.001 on Sepolia, 0.0001 on
      Arbitrum Sepolia), of which 0.0005 was bridged, plus fees; 0.1 USDC
      through Aave and back. Account 4 holds 0.000391520182406332 test ETH
      on Sepolia and 0.00059750546 on Arbitrum Sepolia. THE TEN PROMPTS, in
      order: Unlock Shiba Wallet; Unlock your recovery phrase to create the
      account; Approve sending 0.001 test ETH; Supply 0.1 USDC to Aave from
      your smart account (then refused); the same again; Withdraw all your
      USDC from Aave from your smart account; Approve sending 0.0001 test
      ETH; Approve upgrading this account; the bridge; Approve undoing the
      upgrade. None came for the signet switch, the watch-only account,
      cold signing or the language. FINDINGS, none fixed in phase 28:
      (1) IMPORTANT: A SEND REFUSED AFTER THE FINGERPRINT WAS ACCEPTED,
      one of the three smart-account sends. signedFeeGuard
      (app/src/wallet/aa.ts) refuses ANY growth of the worst-case fee over
      the reviewed one, and here the growth was 0.0007 % about 18 s after
      the touch; the user had approved, saw "Signing and submitting to the
      bundler…", and was sent back to review and approve again. The guard
      runs before the signature (the engine's beforeSign), so "Nothing was
      signed or sent" is true, but the submitting line was on screen before
      it. Whether a small tolerance, a margin on the reviewed fee, or
      reusing the pre-prompt estimate is right is a design decision that
      touches what the user approved, so it goes to the phase 29 plan.
      (2) THE REWORDED LAST LINE IS STILL STALE AFTER AN ACCEPTED PROMPT:
      "…then waiting for your approval on this device…" stays 17 to 18 s
      after the touch, about 15 to 16 s of it after the prompt has closed.
      The 886738f rewording made the line true while the prompt is up; it
      is not true after approval. A third stage shown once the prompt has
      returned is the likely fix (not written). (3) The signet pending card
      is unreachable for any account added since d3a79be (above). (4) A
      7702-delegated Kernel EOA accepted Stargate's 2,300-gas transfer
      once; the confirm's warning is conservative for that case, and was
      left as it is because one run does not establish it for every delegate
      or amount. (5) COPY: the revoke confirm reuses the upgrade's
      sentence, "No pre-flight simulation: this transaction installs code
      at your address, and a simulation would run against the code that is
      there now, so it could not show what the upgrade does.", which is
      not accurate for a revoke (the CTO read it in the dump). (6) Low:
      three older "Pending on this phone" smart-account cards from Lend on
      Arbitrum Sepolia, and the two new ones, stayed listed until "Check
      status" or a refresh cleared them (that the old ones date from
      earlier passes is the driver's inference). (7) Low: the account
      switcher's hint "More accounts below — scroll the list." still shows
      at the end of the list. END STATE (each read by the driver from the
      screen or a dump): Home, Ethereum Sepolia, Account 1 active, devnet
      and signet OFF, language System ("In use now: English"), TalkBack
      OFF, screen protection OFF, input method ADBKeyboard, no Aave
      position, no recurring payment or recurring swap, Account 4 and "Dev
      EOA watch (watch-only)" present, Account 4 with no code. The
      emulator, its caffeinate and Metro were left running. Driver slips:
      an amount typed into the recipient field on the cold-sign form
      (cleared and retyped); a mask helper that broke the XML of seven
      kept dumps (still masked); a screenshot poll that ran at about 3 s
      per capture instead of 0.5 s. NOT VERIFIED: the signet card and its
      prompt; the Stargate retry; the stand-in sentence on a settled
      Activity card; TalkBack on the Lend sends.

## Phase 28 closing status (2026-11-30)

Phase 28 closed on 2026-11-30 after pass p28-emu5 and the leadership
refresh of the same day (item 7). The plan as approved on 2026-11-16, and
what became of each item:

0. The emulator re-check of f146133. DONE IN PART: the busy line was heard
   once and the handle's "Not sent" alert was seen (p28-emu1). The estimate
   stand-in now reports when it was used (5caf6f6), but it was never seen
   firing: not in four Lend sends and one USDC-fee send (p28-emu4), nor in
   two more Lend sends (p28-emu5). CARRIED.
1. The pre-prompt estimate on the remaining smart-account paths and the
   cold-signing busy line. BUILT (2af4bc5). Seen on a device: the Lend,
   USDC-fee (ERC-7677) and cold-signing "show" lines. Not seen: the
   passkey and guardian-recovery paths, the subscription and DCA Start
   handlers (a recurring payment's Start line was seen in p28-emu4), and
   the cold-signing "submit" line. CARRIED.
2. The Bitcoin signet switch. BUILT (d3a79be) and seen on Android and in
   the iOS Simulator. No signet transaction (it needs signet coins, the
   Chairperson's input). The pending card and its prompt are unreachable
   on this wallet (p28-emu5). The Ethereum test banner is still drawn on
   the Bitcoin mainnet Send form, with a sentence that says what it is
   about; the plan's wording was "no longer shown". CARRIED.
3. Bridging gaps. DONE: a CCTP burn from the smart account and a mint to
   it, twice, and the first OP Sepolia CCTP route (p28-emu1, p28-emu3).
   The Stargate stranded-transfer retry was NOT exercised: the one
   transfer sent to an EIP-7702-upgraded account was delivered directly
   (p28-emu5). CARRIED as unseen live.
4. An EVM spending limit refusing a real send before any prompt and
   allowing a smaller one. DONE (p28-emu1); feature row 19 moved to proven
   live at the refresh.
5. The Spanish gaps. DONE as drafts (8ea90f5, 5caf6f6). Leftovers found in
   p28-emu4 (the account sheet, most of the Tokens screen, the contacts
   picker, the Bridge provider card paragraphs, "Switch ▾"). CARRIED; the
   reviewer stays on hold.
6. The iOS Simulator third pass. DONE IN PART (p28-ios3): the Bitcoin
   warning and signet seen. The busy lines were not seen, because a
   throwaway wallet has no bundler endpoint; on 2026-11-30 the Chairperson
   chose to carry this to phase 29. Two iOS findings are not fixed: the
   keyboard covers the focused field, and the name field on Import a
   private key still shows the "Passwords" bar. CARRIED.
7. The leadership refresh. DONE on 2026-11-30: docs/FEATURE_UNIVERSE.md
   section 15 (row 19 to proven live, 64 of 99 features; rows 11, 13, 16,
   23, 30, 35 and 91 extended), docs/BRIDGING.md section 15.8, and the
   shareable page, rebuilt from that table and republished as its
   version 30 after the CTO had read every line of version 29.

Also carried: the Bridge quote's timeout sentence has not been seen on a
device; findings 1, 2, 5, 6 and 7 of pass p28-emu5. The real emulator
wallet gained two lasting entries on 2026-11-30, both approved by the
Chairperson: Account 4 and the watch-only account "Dev EOA watch".

Counts at the close (the offline runner with --skip-bundle in the main
checkout on 2026-11-30, ALL GREEN): engine 1,453, app 12,453 across 69
suites, lint 0 errors and 0 warnings, tsc clean. The last code commit of
the phase is 886738f; the closing commit changes documents only. CI was
green on 24ae937.

## The phase 28 plan, moved verbatim from AGENTS.md at the close (approved 2026-11-16 "everything else approved for phase 28"): the loose ends closed, a Bitcoin test-network switch, the bridging gaps, built rows proven

Proposed by the CTO and approved by the Chairperson with one item struck:
the Across live leg is SKIPPED ("BUSL license seems high risk, skip for
now") — no Across code, script or transfer in this phase. Every item needs
no outside input; the holds and the input-gated items stay as they are.

0. An emulator re-check of f146133 (the estimate stand-in during a real
   ZeroDev burst on Arbitrum Sepolia, the busy line spoken once, the
   handle's "Not sent" alert).
1. The pre-prompt estimate coverage finished: the passkey, USDC-fee and
   guardian-recovery quotes and the subscription, recurring and DCA Start
   handlers checked before the device prompt where an honest check exists;
   a truthful busy line for cold signing (one new string id).
2. A Bitcoin test-network switch (signet) under Settings → Developer,
   modelled on "Use Solana devnet": the whole Bitcoin slot (balance, send,
   history, receive) moves; endpoints verified from the providers' own
   pages and live; the inscriptions warning stays mainnet-only; the
   Ethereum test banner no longer shown on the Bitcoin mainnet Send form.
   The prerequisite for the protect-only slice of docs/BITCOIN_ASSETS.md;
   the index and the test coins stay the Chairperson's inputs.
3. Bridging gaps, in-app: a CCTP burn from the smart account and a mint
   to the smart account, one OP Sepolia CCTP route; the Stargate
   stranded-transfer retry live only if it can be done without an agent
   reading the dev wallet (else recorded as still open).
4. Built rows proven: an EVM spending limit refusing a real send before
   any prompt and allowing a smaller one (row 19).
5. The Spanish gaps of passes p27-emu1 and p27-emu2 (drafts; the reviewer
   stays on hold).
6. An iOS Simulator third pass (the worktree rebuilt first): the import
   screen's name-field tag, the Bitcoin warning, the busy line.
7. Leadership refresh at the end; the shareable page only if a status
   changes.

Waves: 1 — (A) item 1, (B) item 2, in parallel worktrees (the CTO rebases
the string-table tails), and one emulator driver for items 0, 3 and 4; 2 —
item 5, the fixes from the pass, item 6; 7 last. Subagents on Opus.

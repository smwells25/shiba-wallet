# Device state: the emulator, the simulators and the test accounts' coins

This file holds what the devices and the test accounts were last
recorded to be: the Android emulator and the wallets on it, the iOS
Simulator devices, which Metro served the app, the development build
and its throwaway wallet, and what the project's test accounts hold.
Read it before any task that touches the emulator or moves test coins,
together with docs/agent-rules/EMULATOR.md (how to drive the device) or
docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md (anything that needs a
key).

Every fact here is copied from a phase record and was true when that
record was written; the source is named. It is not observed afresh
when this file is edited. Other agents use the emulator between
records (and the Chairperson may touch it), so check the device itself
before relying on a running process, a process id or a screen. The
pass that changes the device's lasting state, or moves test coins,
updates this file: the first part is rewritten to the new state, and
the old state moves into the history below.

## The state as last recorded

### The Android emulator (AVD "shiba") and its real wallet

- The emulator's REAL wallet lives in Expo Go on the AVD "shiba". It
  must not be cleared: nothing that removes Expo Go's stored data or
  the wallet itself. The AVD is never wiped, its fingerprint is never
  added or removed, and no app PIN is set on the real wallet (AGENTS.md,
  Standing rules).
- Accounts on the real wallet: Accounts 1 to 3 and the two multisigs
  (Multisig 2 and Multisig 3); Account 4 (derivation index 3,
  0x0C66dA7a001fae566dfd21155A36a84770695268, no code on any network);
  and the watch-only account "Dev EOA watch", which watches the dev
  EOA's public address 0x16DA2CAeaDa26516F919C6872F6C38AB378CaC5C.
  Account 4 and "Dev EOA watch" were added on 2026-11-30 with the
  Chairperson's approval (docs/phases/phase-28.md, p28-emu5).
- Account 2 was upgraded with EIP-7702 and revoked again on Ethereum
  Sepolia on 2026-12-19 and has no code (docs/phases/phase-29.md,
  p29-emu1).
- Account 1's smart account on Ethereum Sepolia has used root lanes 0
  and 1 (lane 1 first in phase 29, docs/phases/phase-29.md, closing
  status item 2); its EntryPoint nonce for key 0 is 72, read on two
  public nodes after the one payment of pass p35-emu6 (it was 71 after
  the one send of pass p35-emu4; docs/phases/phase-35.md, p35-emu4 and
  p35-emu6).
- Guardians are not set up on this wallet, and setting them up is not
  approved. No mandate module is installed on any of its accounts.
- Settings as last left: English in use (the language setting is
  "System"), Account 1, Ethereum Sepolia, Home in front, TalkBack off,
  every accessibility setting as found, the Google keyboard, no
  WalletConnect connection listed (docs/phases/phase-33.md, p33-25e and
  p33-22d). Expo Go's Home is 136 px short until a reload
  (docs/OPEN_ITEMS.md, C-17).
- The last recorded processes (2026-12-29, 01:59 UTC): the emulator
  41599 and its caffeinate 41881, started by pass p33-22b after a
  graceful close; Metro on port 8081 from the scratchpad worktree
  wt-app51 at 43e62d4 (one node process, 56073, started at 23:34 UTC on
  2026-12-28 with EXPO_NO_METRO_LAZY=1 and --clear; the app served has
  phase 36 up to slice 36-5), left by pass p36-emu2. That pass is the
  last recorded one (docs/phases/phase-36.md, p36-emu2); the CTO found
  these processes, the forwarding and the keyguard as it reported them.
  It left Expo Go in front on the real wallet's Home, Account 1,
  Ethereum Sepolia, the language "System" (English), Hide amounts off,
  every accessibility setting as found, the Google keyboard, only port
  8081 forwarded, and no WalletConnect connection; by its account the
  lists of Android's secure, system and global settings are as it found
  them. It signed nothing, sent nothing and stored nothing: it compared
  the screens of the real wallet under the old and the new code, in
  English and in Spanish, changed the language and the active account
  for that and set both back. Pass p36-emu1 before it did the same for
  the commits before it (docs/phases/phase-36.md, p36-emu1). Pass
  p35-emu6 before it approved two connections to the demonstration's
  agent Scout on the real wallet, signed one purchase approval and made
  one payment of 0.25 test USDC from Account 1's smart account to the
  dev EOA (docs/phases/phase-35.md, p35-emu6). The development build was
  not touched and still holds no wallet; nothing listens on port 8082.
- PASS p36-emu3 IS OVER (2026-12-29, 03:32 to 08:36 UTC;
  docs/phases/phase-36.md, p36-emu3). It drove the development build,
  served by a second Metro on port 8082 from a scratchpad worktree at
  b9814fc, with a NEW THROWAWAY WALLET made at 03:38 UTC (regular
  account 0xBc79b8a898a066354768a3c0E41b04b76a6719eC; no smart account,
  a new wallet having no bundler address). It ended by sending that
  wallet's test ETH back to the dev EOA and by a completed wipe at
  08:26:31 UTC. As the CTO found the device afterwards: the emulator
  41599 and its caffeinate 41881 as before; Metro 56073 on port 8081
  untouched and the only Metro; only port 8081 forwarded; nothing on
  port 8082, its Metro stopped and its worktree removed; the keyguard
  not showing; EXPO GO IN FRONT ON THE REAL WALLET, WHICH SHOWS ITS LOCK
  SCREEN ("Shiba Wallet is locked") AND WAS LEFT LOCKED, the pass never
  having opened it; the Google keyboard the default input method again
  (the ADBKeyboard input method stays installed and enabled, as it was
  before the pass); every accessibility setting as found; by the agent's
  account the lists of Android's secure, system and global settings at
  the end equal those at the start. The development build shows its
  first-run screen and keeps the settings a wipe keeps: the language
  "System", Ethereum Sepolia, the built-in WalletConnect project id,
  screen protection off.
- THE ANDROID SYSTEM OF THE AVD RESTARTED BY ITSELF on 2026-12-27 at
  01:42 UTC, before that pass and while nobody drove the emulator (its
  system process failed; a stable start followed at about 02:30 UTC).
  The emulator's process kept running and the real wallet was intact.
  After such a restart the keyguard asks for the device PIN ("PIN is
  required after device restarts") and Expo Go has to be opened again;
  the rule on keyguard input applies (AGENTS.md, Standing rules). The
  cause is not known (docs/OPEN_ITEMS.md, C-87).
- The emulator's snapshot is of 2026-12-26 06:09 UTC. A snapshot is
  renewed only by a graceful close: after a crash or a restart of the
  Mac the device returns to the last one.

### The development build and its throwaway wallet

- The kept development build (732cec2) is installed on the emulator
  beside Expo Go (installed again by pass p33-22b; the APK is kept in
  .local/builds).
- IT HOLDS NO WALLET: it shows its first-run screen ("Create a new
  wallet" / "Import an existing wallet"). Its throwaway wallet
  (regular account 0x6a4A70e6E77F203a1A144169642D400B126D1F3b) was
  deleted by the completed wipe of pass p35-emu2 on 2026-12-27 at
  08:20:55 UTC; it held no test coins, so nothing was sent back. The
  throwaway wallet of pass p36-emu3 after it (regular account
  0xBc79b8a898a066354768a3c0E41b04b76a6719eC) was deleted by that
  pass's completed wipe on 2026-12-29 at 08:26:31 UTC, after its test
  ETH had gone back to the dev EOA; the agent reports that its phrase
  reached no output, no log and no kept file. THAT FIRST
  WALLET'S PHRASE APPEARED IN AN AGENT'S TOOL OUTPUT
  (docs/THREAT_MODEL.md, F-116): the address is exposed and is not
  funded again. A pass that needs a throwaway wallet makes a new one
  in this build.

### The iOS Simulator

- Simulator devices "shiba-ios3" and "shiba-ios-p28" exist, shut down.

### What survives a restart of the Mac

- A reboot clears the session scratchpad under /private/tmp, and with
  it Metro's worktrees and everything else kept only there. The pass
  evidence under .local/ survives (for example .local/p32 and the
  development build's APK in .local/builds).

### The test accounts' coins (Ethereum Sepolia)

| Account | Holds | As of |
|---|---|---|
| The dev EOA | 23.372600 test USDC (as after p35-emu6, not read again) and 0.031106 test ETH (31106331270150305 wei; nonce 69) | the ETH and the nonce on two public nodes at block 12435549, after the throwaway wallet of pass p36-emu3 sent back 0.003999964555654 test ETH of the 0.004 it had been sent in block 12434156 |
| Account 1's smart account | 16.884804 test USDC; an EntryPoint deposit of 0.000470469279622900 test ETH | after p35-emu6; the USDC, the deposit and the nonce (72) read on two public nodes |
| Account 1's regular account 0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F | 57.852201 test USDC; no code | after p33-22b |
| The mock company 0x3C62e97A58Ffd2937eC9f5f17C05022C99907dDb | a little under 0.005 test ETH; 0.80 test USDC | after p33-22d; the USDC as recorded in phase 34's running status |
| The development build's former throwaway account 0x6a4A70e6E77F203a1A144169642D400B126D1F3b | nothing; its wallet was wiped | p35-emu2 |
| The throwaway account of pass p36-emu3, 0xBc79b8a898a066354768a3c0E41b04b76a6719eC (its wallet was wiped) | 0.000000016093749 test ETH (16093749000 wei), dust below one transfer's fee, NOT RECOVERED; nonce 1 | 2026-12-29, two public nodes at block 12435549. It received 0.004 test ETH from the dev EOA in block 12434156 (scripts/testnet/fund.mjs; fee 0.000000230449368600 test ETH for 204,600 gas: the 21,000 of a transfer and the 183,600 that a new account costs on Ethereum Sepolia since Glamsterdam, EIP-8037's 120 state bytes at 1,530 gas each, the constants of packages/chains-evm/src/eip7702.ts) and sent 0.003999964555654 test ETH back with Max in one transaction; the dev EOA's balance rose by exactly that amount. |
| The mandate prototype's owner 0x815a818355b8E6395Fe141eFbb363b2241a27D8a and agent 0x0bE9150C1e3BfDB2094907c1fAE2C48f8D85d6b3 | less than 0.000001 test ETH each; they can no longer sign (their key files were deleted) | 2026-12-26 |
| The mandate accounts of index 0, 1 and 2 (index 2: 0xe7b7bf9D3647FB79aB80333915aA5a60eEB79D19) | empty; no executor installed | 2026-12-26 |

## History

### The restart of 2026-12-24 and the Metro worktrees since

THE MAC WAS RESTARTED on 2026-12-24: on 2026-12-25 the emulator and
both Metros were not running and the session scratchpad was empty, so
the worktrees that served Metro (wt-app35, wt-dev32), x402's reference
build (to be made again as .local/p32/x402-ref/REPEAT.md says) and the
node-address file of the passes are gone; the pass evidence in
.local/p32 and the development build's APK in .local/builds are still
there.

Pass p32-7d started the emulator again on 2026-12-25 and left it
running with its caffeinate, Metro on 8081 from the scratchpad worktree
wt-app36 at b1d60f7, and Expo Go in front: the real wallet in English
on Home, Account 1, Ethereum Sepolia, no WalletConnect connection, the
Google keyboard, the app as of 1db7ef2 (no demonstration switch). After
that, each pass that changed Metro left the same state otherwise:

| Pass | Metro from | At commit | Notes |
|---|---|---|---|
| p32-7d (2026-12-25) | wt-app36 | b1d60f7 | the app as of 1db7ef2 |
| p32-7f | wt-app37 | 8b5b14e | p32-7h left the same Metro |
| p33-1a (2026-12-26 UTC) | wt-app38 | fe14882 | the app served has p32-7g, p32-7i and p33-13 |
| p33-1b | wt-app39 | 124dd15 | |
| p33-1c | wt-app40 | 8f8418c | |
| p33-26a | wt-app41 | d1b56c0 | process ids 96671 and 96698; the app served has p33-26; the language setting "System", English in use, as that pass found it. Pass p33-25a left that Metro and one WalletConnect connection to Scout listed on the phone |
| p33-25c | wt-app42 | bef115d | the leftover WalletConnect connection went after a force-stop and start of Expo Go |
| p33-25e | wt-app43 | 7e36fab | process ids 42946 and 42992; the app served has p33-25d and p33-15d; NO WalletConnect CONNECTION IS LISTED; TalkBack off and every accessibility setting as found |
| p35-emu1 (2026-12-27 UTC) | wt-app44 | 444783e | process ids 16373 and 16394; the app served is the code of fe18288; found after the Android system had restarted by itself (C-87); no WalletConnect connection; TalkBack off and every accessibility setting as found |
| p35-emu2 (2026-12-27 UTC) | wt-app45 | 3f72057 | process ids 77602 and 77634; a second Metro on 8082 served the development build during the pass and was stopped; the development build's throwaway wallet was wiped; no WalletConnect connection; TalkBack off and every accessibility setting as found |
| p35-emu3 (2026-12-27 UTC) | wt-app46 | 980123f | process ids 22414 and 22461; a second Metro on 8082 served the development build with the old and then the new code and was stopped; nothing signed, no coin moved; no WalletConnect connection; TalkBack off and every accessibility setting as found |
| p35-emu4 (2026-12-27 UTC) | wt-app47 | 8657107 | process ids 37002 and 37027; the Metro of wt-app46 was stopped and that worktree removed; one send of 0.000001 test USDC from Account 1's smart account; the development build not touched; no WalletConnect connection; TalkBack off and every accessibility setting as found |
| p35-emu5 (2026-12-27 UTC) | wt-app48 | 07d8888 | process ids 38714 and 38735; the Metro of wt-app47 was stopped; nothing signed, no coin moved, no WalletConnect connection; the development build not touched; TalkBack off and every accessibility setting as found |
| p35-emu6 (2026-12-28 UTC) | wt-app49 | 7040fd0 | process id 39719; the Metro of wt-app48 was stopped; two connections to Scout approved and ended, one purchase approval signed, one payment of 0.25 test USDC from Account 1's smart account; the development build not touched; no WalletConnect connection left; TalkBack off and every accessibility setting as found |
| p36-emu1 (2026-12-28 UTC) | wt-app50 | d6da7af | process id 89595; the Metro of wt-app49 was stopped; nothing signed, no coin moved, nothing stored; the language was set to Spanish and back to "System"; the development build not touched; no WalletConnect connection; TalkBack off and every accessibility setting as found |

The older Metro worktrees were removed (wt-app47, wt-app48 and
wt-app49 by the CTO on 2026-12-28).

### The development build of p32-4a, and the one of p33-22b

The development build of p32-4a and its throwaway wallet were found
gone on 2026-12-26 (p33-22a; inferred, not confirmed: the quick boot
of 2026-12-25 brought the device back as of its snapshot of
2026-12-21, so what Expo Go stored between then and the restart may be
gone too; keys and accounts are older and are there). Pass p33-22b
installed the kept build (732cec2) again and made a NEW THROWAWAY
wallet in it (the first part of this file). The same pass closed the
emulator gracefully and started it again: the snapshot of 2026-12-26
06:09 UTC, the emulator's process id 41599 and its caffeinate's 41881.

### The ledger of test coins moved by the agent-payment runs

- The runs with Scout have paid 4.25 test USDC in all from Account 1's
  smart account to the dev EOA (1.75 in phase 31, 0.50 in p32-1e, 0.50
  in p32-1h, 0.25 in p32-1l, 0.25 in p32-5e, 0.25 in p32-7d, 0.50 in
  p32-7f, 0.25 in p32-7h), and the community agent's run of p32-6h
  paid 0.25 more (the smart account held 17.482246 after p32-7h).
- Pass p33-1a paid 0.25 more to the dev EOA by Scout (17.232246
  afterwards); pass p33-1c paid a network fee of 0.09744 test USDC from
  it (17.134806 afterwards; its EntryPoint nonce for key 0 is 69).
- Pass p35-emu2 sent 0.000001 test USDC from it to the dev EOA, the
  fee of 0.000000073080504136 test ETH taken from its EntryPoint
  deposit (17.134805 afterwards; the nonce for key 0 is 70).
- Pass p35-emu4 sent 0.000001 test USDC from it to the dev EOA, the
  fee of 0.000000003131782906 test ETH taken from its EntryPoint
  deposit (17.134804 afterwards; the nonce for key 0 is 71).
- Pass p35-emu6 paid 0.25 test USDC from it to the dev EOA by Scout, the
  fee of 0.000000048879065136 test ETH taken from its EntryPoint deposit
  (16.884804 afterwards; the nonce for key 0 is 72). The runs with Scout
  have then paid 4.75 test USDC in all.
- Account 1's regular account 0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F
  paid 0.25 there in p32-3c and 0.25 in p32-5e, and sent 0.50 to the
  development build's throwaway account in p33-22b (it held 57.852201
  afterwards and has no code).
- The mock company's account
  0x3C62e97A58Ffd2937eC9f5f17C05022C99907dDb holds a little under
  0.005 test ETH and has sent nine transactions: the fourth settled
  p32-3c, the fifth was the lost-answer trial of p32-1h, the sixth and
  seventh the two settlements of p32-5e, the eighth settled p33-22b and
  the ninth p33-22d; the transaction of p32-1e's trial never reached the
  network.

### The mandate prototype's throwaway accounts (phase 34)

The prototype's two throwaway key files WERE DELETED on 2026-12-26,
after their test coins had been sent back to the dev EOA (0.30 test
USDC and 0.004909 test ETH in three transactions; docs/phases/
phase-34.md, "The Chairperson's answers of 2026-12-26 (second message),
and what followed"). Their accounts, the owner
0x815a818355b8E6395Fe141eFbb363b2241a27D8a and the agent
0x0bE9150C1e3BfDB2094907c1fAE2C48f8D85d6b3, keep less than 0.000001
test ETH each and can no longer sign; the mandate accounts of index 0,
1 and 2 are empty, no executor installed (index 2:
0xe7b7bf9D3647FB79aB80333915aA5a60eEB79D19). Read afterwards on both
nodes at block 12419337, the dev EOA held 23.122598 test USDC and
0.031107 test ETH, which is exactly its earlier balance plus the three
amounts.

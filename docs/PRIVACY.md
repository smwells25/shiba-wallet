# Shiba Wallet Privacy Notice (draft)

Status: draft for review, written 2026-10-02 against the code at commit
`619afc2` plus the `app/app.json` changes made with this document. It is
not yet the published privacy policy. Before it can be published, the
Chairperson must supply the publisher's legal name, a contact address and
the public URL where the policy will live (see "Placeholders" at the end),
and counsel should review it. Both app stores require a privacy policy
URL, and Apple also requires a link to it inside the app
(`docs/STORE_LISTING.md`, section 4); the app does not have that link yet.

Section 2 was brought up to date on 2026-12-26 against the code at commit
`fc7fb37`: the test networks other than Ethereum Sepolia, bridging, the
in-app browser, price history and the order in which NFT images are
fetched were added or corrected. The rest of the notice was not reviewed
again on that date.

Shiba Wallet is a non-custodial wallet. That phrase has a concrete meaning
here: the recovery phrase and every private key are created on your phone,
stay on your phone, and are never sent to us or to anyone else. We do not
run a server for the wallet. We do not have user accounts, analytics or
advertising, and we cannot see your balances, your addresses or your
transactions.

A wallet still has to talk to the internet to show balances and send
transactions. This notice lists every service the app contacts, what that
service can learn, and how you can change or turn off each one.

---

## 1. The short version

- **Your keys never leave your phone.** The recovery phrase is stored in
  the phone's secure storage (the iOS Keychain or the Android Keystore
  system) and is never transmitted.
- **We collect nothing.** There is no Shiba Wallet server, no account, no
  analytics, no crash reporting and no advertising in the app.
- **Third parties do see some things.** To read balances and send
  transactions, the app asks public blockchain services, and those
  services see your phone's IP address and the addresses you ask about.
  Blockchain transactions are public by design: anyone can read them on
  the chain itself.
- **You can change most of these services** in Settings, and you can turn
  off fiat prices entirely.

---

## 2. What leaves your phone, and who receives it

Every service below is operated by a third party, not by us. Each one can
see the IP address of your phone (or of your VPN, if you use one) and the
time of each request, in addition to what is listed.

### 2.1 Blockchain network providers (on by default)

To show balances and history, estimate fees, check a transaction before
you sign it, and broadcast it after you approve it, the app sends requests
to public network endpoints. By default it uses these keyless public
services, trying them in order and moving to the next one if one does not
answer:

| Network | Default providers (in order) |
|---|---|
| Ethereum | `ethereum-rpc.publicnode.com`, then `ethereum.publicnode.com` (PublicNode) |
| Ethereum Sepolia (test network) | `ethereum-sepolia-rpc.publicnode.com`, `eth-sepolia-testnet.api.pocket.network`, `0xrpc.io`, `public.1rpc.io` |
| Base Sepolia (test network) | `base-sepolia-rpc.publicnode.com`, `sepolia.base.org`, `base-sepolia-testnet.api.pocket.network` |
| Arbitrum Sepolia (test network) | `arbitrum-sepolia-rpc.publicnode.com`, `sepolia-rollup.arbitrum.io`, `arb-sepolia-testnet.api.pocket.network` |
| OP Sepolia (test network) | `optimism-sepolia-rpc.publicnode.com`, `sepolia.optimism.io`, `op-sepolia-testnet.api.pocket.network` |
| Hoodi (test network) | `ethereum-hoodi-rpc.publicnode.com`, `rpc.hoodi.ethpandaops.io`, `0xrpc.io` |
| Bitcoin | `blockstream.info`, then `mempool.space` |
| Bitcoin signet (test network) | `mempool.space`, then `blockstream.info` |
| Solana | `api.mainnet.solana.com`, `api.mainnet-beta.solana.com`, `solana.publicnode.com` |
| Solana devnet (test network) | `api.devnet.solana.com`, then `solana-devnet.api.onfinality.io` |
| Dogecoin | None. Dogecoin works only after you enter a Blockbook server in Settings |
| An EVM network you add yourself | Only the RPC address you entered for it |

The Ethereum test networks are used only when you choose one under
**Settings → Networks → Test network**; Bitcoin signet and Solana devnet
only while **Use Bitcoin signet** or **Use Solana devnet** is on in the
same section.

What these providers receive: every address of yours that the app looks
up (all of your accounts on all four networks, each time balances are
refreshed, and any address you add as a watch-only account), the
transactions you broadcast, and the transactions the app asks them to
simulate before you approve. Because one phone asks about all of its
addresses from one IP address, a provider can link your Ethereum, Bitcoin
and Solana addresses to each other. An ENS name you type is resolved
through the same provider; a name whose resolver would send the wallet to
another server (CCIP-Read) is refused, not followed.

You can replace any default with a provider you choose in **Settings → Networks →
Network endpoints**. The app then sends these requests only to your
provider for that network, with one exception: while the Bridge screen
follows a transfer to or from another network (section 2.9), it reads that
other network through the built-in defaults in the table above, even if
you replaced them.

### 2.2 WalletConnect (only when you use it)

WalletConnect is how the wallet talks to websites and apps ("dApps"). The
app uses the WalletConnect software development kit published by Reown,
the company that operates the WalletConnect network. The SDK starts when
you open **Connections**; while you have an active connection (or have
just tried to pair), it also starts when the app launches, so dApp
requests can reach you on any screen.

- **The relay** (`relay.walletconnect.org`) carries messages between the
  wallet and the dApp. The messages are end-to-end encrypted by the
  WalletConnect protocol, so the relay sees your IP address, timing and
  the size of messages, but not their content. (We rely on the protocol's
  published design for this; we have not independently audited it.)
- **The dApp** you connect to learns the address and network you approve
  for that connection, and everything you choose to sign or send.
- **The Verify service** (`verify.walletconnect.org`): when a dApp sends a
  request, the SDK may ask this service whether the request really came
  from the website it claims, so the app can warn you about impersonation.
  The service sees your IP address and an identifier for that request.
- **SDK telemetry** (`pulse.walletconnect.org`): the WalletConnect SDK
  sends Reown a startup event containing a random client identifier
  generated by the SDK, the SDK version, the app's WalletConnect project
  id and the app's metadata. The SDK can also report events about
  connection attempts and failures. This is built into the SDK, not
  something we added, and we do not receive this data. We read this
  behaviour from the SDK's source code (WalletConnect Core 2.25.0); see
  "Open items" below.

The app ships with our WalletConnect project id. You can replace it with
your own in **Settings → Connections → WalletConnect**.

### 2.3 Prices (on by default, can be turned off)

To show approximate values in US dollars, the app asks CoinGecko
(`api.coingecko.com`) for the prices of the assets you hold. CoinGecko
sees your IP address and which assets are being priced. It does not
receive your addresses or balances.

The profit-and-loss panel on the Portfolio screen also asks CoinGecko
for the price history of the asset shown, from about a day before your
oldest transfer of it with someone else in the loaded Activity history (at
most 365 days back) until now. The start of that period therefore tells
CoinGecko roughly when that transfer happened.
Price alerts, if you set any, use the same price requests while the
wallet is open; with no alert set, no price is requested for them.

Turn this off with **Settings → Prices and swaps → Prices → Show fiat values**. When it is
off, the app makes no request to CoinGecko at all. Assets on test
networks are never priced. If you add an optional CoinGecko key in Settings, the app
sends it only to `api.coingecko.com`.

### 2.4 NFT images and data (only if you set up the NFT gallery)

The NFT gallery is off until you enter an NFT indexer address in
Settings. Once it is on:

- The **NFT indexer you chose** (for example an Alchemy NFT API address)
  receives your address and returns the NFTs it holds.
- **NFT images** are downloaded by the app, first from the copies the
  indexer itself hosts, and only if those are missing from wherever the
  NFT says its image lives. For images stored on IPFS, the app uses the
  public gateway `ipfs.io`; for other images, it contacts the image's own
  web server directly. Those servers see your IP address and which images
  you load. An NFT sent to you unsolicited with a unique image address is
  a known way for a stranger to learn a holder's IP address. To limit
  this, for an NFT the indexer flags as spam the app loads only the
  indexer's own copies, never the image's own address, and it never
  renders an SVG image.

### 2.5 Services you configure yourself (all optional)

These are off until you enter an address, and in most cases an API key
from a provider you choose, in Settings. Each one sees your IP address,
the addresses it is asked about and the API key, which ties your requests
to your account with that provider.

| Service | What it is used for | What it receives |
|---|---|---|
| Ethereum history indexer (one per EVM network) | The Activity list on EVM networks, which also lists your smart account's transfers, and "Find my tokens" | Your address and your smart account's address |
| Dogecoin Blockbook server | Dogecoin balances, history and sending | Your Dogecoin address and the transactions you send |
| Swap quotes (0x, `api.0x.org`) | The Swap screen | Your address as the trader, the tokens and the amount |
| ERC-4337 bundler | Smart-account transactions (test networks only today) | Your smart-account address and every operation you send through it |
| Paymaster | Gas sponsorship for smart accounts (test networks only today) | Each operation it is asked to sponsor |

Settings shows these addresses with only the host name visible, so an API
key embedded in an address is not displayed on screen.

### 2.6 Things that happen only when you tap them

- **Block explorer links** open in your web browser when you tap a
  transaction or an NFT: `etherscan.io` for Ethereum, the test networks'
  explorers (`sepolia.etherscan.io`, `sepolia.basescan.org`,
  `sepolia.arbiscan.io`, `sepolia-optimism.etherscan.io`,
  `hoodi.etherscan.io`), `blockstream.info` for Bitcoin, `solscan.io` for
  Solana, and for an EVM network you added, the explorer you entered for
  it. The explorer and your browser then see the transaction you opened.
- **Risk statements** on the Staking screen link to the staking
  provider's own pages (`help.lido.fi`, `docs.rocketpool.net`), which open
  in your web browser when you tap them.
- **Sharing** a recovery record, an address or a QR code uses the phone's
  share sheet; whatever you share goes where you send it.
- **Copying** an address puts it on the phone's clipboard, where other
  apps may be able to read it. The recovery phrase screen has no copy
  button for this reason.

### 2.7 Passkeys (development builds only, not yet in a released app)

If you add a passkey as a second signer for a smart account, the passkey
is created and held by your phone's own password manager (iCloud Keychain
or your Google account's password manager). Whether those services copy
the passkey to your other devices or your cloud account is decided by the
platform and your settings, not by Shiba Wallet; we have not verified it.

### 2.8 Local reminders (off by default; nothing leaves your phone)

If you turn on Settings → Privacy & security → Notifications ("Remind me when
something is due"), the wallet asks your phone to show a reminder when
one of your recurring payments falls due, and an alert when the takeover
check on the Inheritance screen finds that a recovery of one of your
accounts was started. These are local notifications: the wallet schedules
them on the phone itself, and the phone's own notification system shows
them. There is no push service and no account, and no notification
server (Expo's, Apple's or Google's) is contacted for them. The wallet
never asks for a push token: it loads only the scheduling parts of the
expo-notifications library, not the part that registers a device with
Expo's push service (checked in the installed library's source,
version 57.0.22). The iOS app carries Apple's push entitlement
(aps-environment) because the library's build plugin adds it; the wallet
never registers for push messages, so no push token exists to use it.

The Android app nevertheless contains Google's Firebase Cloud Messaging
library, because expo-notifications depends on it. In the wallet's own
development build (2026-10-10) it added these entries to the app's
Android manifest: the permissions WAKE_LOCK (keep the processor awake
briefly) and com.google.android.c2dm.permission.RECEIVE (receive push
messages); a receiver, FirebaseInstanceIdReceiver, that other apps can
address but only when they hold the permission
com.google.android.c2dm.permission.SEND; Firebase's messaging service;
Firebase's internal registrars; and FirebaseInitProvider, which runs each
time the app starts. The app ships no Firebase configuration file
(google-services.json), and at every start the phone's log said "Default
FirebaseApp failed to initialize because no default options were found",
so Firebase does not start. Without it the app never gets a push
registration token, and without a token no server can send a message to
this app, so the receiver should never be used. Reading the library code
(2026-10-11) confirmed the start-up path: without the configuration,
Firebase's start-up code stops before any of its parts (push messaging,
installation ids, data transport) is created, and the notification
library calls Firebase only to fetch or delete a push token or to join a
topic, which the wallet never does. Google's documentation says that the
permission guarding the receiver is held by Google Play services, so other
apps cannot send to it. Two things are still not confirmed on a phone: the
permission's exact protection level, and that no Firebase code sends any
network request (a network capture of a fresh install would show it).
Until then we describe this as "not set up, no contact expected" rather
than "no contact verified"; `docs/RELEASE.md` section 3 has the technical
detail and the sources.

The same notification library also brings in a small helper library
(ShortcutBadger) whose only job is to show an unread count on the app's
icon on phones from Samsung, HTC, Sony, Huawei, Oppo and a few
third-party launchers. It declares sixteen launcher permissions (an
earlier draft said twenty; its own manifest lists sixteen, and so did
every build of the wallet). The wallet never shows a badge count, these
permissions let an app talk only to the phone's own launcher, and nothing
in them sends data off the phone. Since phase 23 the wallet removes all
sixteen from its Android app with a build setting of its own; that a
rebuilt app no longer lists them is to be confirmed on the next build.

A notification can appear on the lock screen, so it says only what kind
of event happened ("A recurring payment is due", "Someone started a
recovery of one of your accounts"). It never contains an amount, an
address, a name or a payee. The scheduled reminders are stored by the
operating system in the app's own storage until they fire or are
cancelled; their identifiers are short hashes, not addresses. Turning the
setting off, or wiping the wallet, cancels every reminder the wallet
scheduled and removes the wallet's reminders that are still shown in the
notification shade; revoking or forgetting a recurring payment does the
same for that payment's reminder. Android asks for permission to show notifications the first
time you turn this on.

### 2.9 Bridging between test networks (only when you use it)

The Bridge screen moves test coins between test networks; it is not
offered on any main network. After you send a transfer, and every 15
seconds while the Bridge screen is open and a transfer is not finished,
the app asks:

- **the other network's providers**, through the built-in defaults of
  section 2.1, for the transactions, logs and blocks that show where the
  transfer is;
- for a LayerZero transfer, **LayerZero Scan**
  (`scan-testnet.layerzero-api.com`), which receives the hash of the
  sending transaction;
- for a USDC transfer through Circle, **Circle's attestation service** for
  test networks (`iris-api-sandbox.circle.com`), which receives the hash of
  the sending transaction and the number Circle uses for the sending
  network;
- for a transfer sent from your smart account, before its transaction is
  known, **your ERC-4337 bundler** (section 2.5) for the operation's
  receipt.

A transaction hash identifies your address on a public blockchain, so
each of these services can link the transfer, and your IP address, to
your address.

### 2.10 The in-app browser (test networks only, only when you open it)

The in-app browser (**Apps**) opens only a fixed list of two sites:
Uniswap (`app.uniswap.org`) and ENS's app for Ethereum Sepolia
(`app.ens.dev`). The site, and any other server its pages load content
from, sees your IP address and what you do on the page. A site learns your
address only when you approve its connection request, and then, as with
WalletConnect, the address and network you approve and everything you
choose to sign or send. Requests a site makes to read the blockchain go to
your network provider for the active network (section 2.1). The browser
keeps no cache and refuses third-party cookies; on iOS it keeps no website
data after it closes, while on Android it clears cookies and the cache
when it opens but a site's own local storage can remain. A link to any
other site opens in your phone's own browser, and only after you confirm.

---

## 3. What is stored on your phone

Nothing in this section is sent anywhere by the app.

### 3.1 In secure storage (encrypted by the operating system)

| Item | Notes |
|---|---|
| Your recovery phrase | Stored so that it can only be read while the phone is unlocked and is never copied to a new phone by the operating system's backup or migration. If you turn on biometric protection (section 5), reading it also requires your fingerprint or face |
| Session keys | Only if you grant a dApp a session on a smart account (test networks only today). They follow the same protection as the phrase |
| A small status record and your public addresses | So the app can start without asking for your fingerprint or face. These contain no secrets |

### 3.2 In ordinary app storage (not encrypted by the app)

The following are kept in the app's own storage area. Other apps cannot
read it on a normal phone, but it is not encrypted by Shiba Wallet, so
someone with full control of an unlocked or rooted phone could read it.

- Account names and which account is active
- Preferences: test mode, hide amounts, auto-lock time, fiat values on or
  off
- Contacts you save (names and addresses)
- Tokens you track
- Network, indexer, bundler, paymaster, Blockbook, swap and price
  addresses and API keys you enter in Settings
- WalletConnect connection records. The WalletConnect SDK stores its own
  connection data here as well, including the encryption keys for your
  active connections
- Smart-account settings, session-key records (public parts only), passkey
  public keys, and recovery records for smart accounts with guardians

### 3.3 Backups

On Android, the app turns off the operating system's automatic app-data
backup (`allowBackup` is set to false). Android's documentation notes
that on some phones a direct phone-to-phone transfer may still copy app
data; even then, the secure-storage items are excluded by the secure
storage library's own backup rules, and our reading of Android's rules is
that the app's other data is excluded as well. On iOS, the recovery phrase
is stored with an option under which it is never restored onto a new
device from a backup.
iOS backup of the app's other data is decided by your iPhone's backup
settings and has not been verified for this app.

The practical consequence: **when you move to a new phone, restore the
wallet from your written recovery phrase.** Settings such as contacts,
endpoint addresses and API keys do not come with you. If you use guardians
on a smart account, export its recovery record (Guardians screen) and keep
it somewhere safe, because the account may not be findable from the
phrase alone after an owner change.

---

## 4. What we never collect

- No name, email address, phone number or account of any kind
- No analytics, usage tracking, crash reporting or advertising SDKs (the
  app's dependency list contains none; the WalletConnect SDK's own
  telemetry is described in section 2.2)
- No location, contacts, photos or microphone access. The camera is used
  only to scan QR codes; no picture is saved
- No recovery phrase or private key, ever

Because we hold no data about you, there is nothing for us to delete or
export on request. To remove everything from your phone, use **Settings → Danger zone →
Wipe wallet from this device** or uninstall the app. Data that third-party services keep
about your requests (section 2) is governed by their own privacy
policies; contact them directly. Transactions you broadcast are recorded
on public blockchains permanently and cannot be deleted by anyone.

---

## 5. Biometric protection: the trade-off

You can choose **Settings → Accounts and backup → Recovery phrase protection →
Protect with biometrics**. After that, your phone's operating system requires a
fingerprint or face match every time the app reads the recovery phrase,
including for every approval.

The protection is stronger, and it has a real cost: if you add or remove a
fingerprint or face, re-enrol Face ID, or turn off the screen lock, the
operating system permanently locks the protected copy, and the only way
back into the wallet is your written recovery phrase. The app explains
this before you switch it on, and it is off unless you choose it.

Without this option, the app still asks for your fingerprint or face
(with your phone's passcode as a fallback) before showing the phrase or
approving a transaction, provided a fingerprint or face is enrolled on
the phone; on a phone without one, there is no prompt. Either way, the
phrase itself is stored without the extra binding.

The fingerprint or face check is performed by the operating system. The
app never sees or stores biometric data.

---

## 6. Your controls

| Control | Where | Effect |
|---|---|---|
| Show fiat values | Settings → Prices and swaps | Off: no requests to CoinGecko |
| Hide amounts | Home (eye icon) or Settings → Privacy & security | Masks balances on screen. It does not change any network request |
| Network endpoints | Settings → Networks → Network endpoints | Replace any default provider with your own |
| WalletConnect project id | Settings → Connections → WalletConnect | Use your own Reown project id |
| Disconnect dApps | Connections | Ends a WalletConnect session |
| Optional services | Settings → Networks (indexers, Blockbook), Settings → Smart account (bundler, paymaster) and Settings → Prices and swaps (swaps) | Off until you enter them; Clear removes them |
| Recovery phrase protection | Settings → Accounts and backup | Opt in to biometric-bound storage (section 5) |
| Auto-lock | Settings → Privacy & security | Locks the app after it has been in the background |
| Wipe wallet from this device | Settings → Danger zone | Deletes the phrase, keys and app data from this phone |

---

## 7. Changes and contact

We will update this notice when the app's behaviour changes, and the
version in the app store listing will always match the released app.

Contact: **[PLACEHOLDER: publisher legal name, postal address and privacy
contact email]**.

---

## Open items (for the project, not for publication)

These must be settled before this draft is published:

1. **WalletConnect telemetry.** `@walletconnect/core` 2.25.0 (installed in
   `app/node_modules`) constructs its event client with
   `telemetryEnabled` defaulting to `true` (`class Se extends We
   {constructor(t,s,i=!0)`), and `@reown/walletkit` 1.6.0 calls
   `eventClient.init()` after initialising the sign client, which posts an
   `INIT` event (client id, user agent, app domain) to
   `https://pulse.walletconnect.org/batch?projectId=…` unless the code
   detects a test run. Further events are stored and sent only when
   telemetry is enabled. `app/src/wallet/walletconnect.ts` creates the core
   with `new Core({ projectId })`, so telemetry is on. Passing
   `telemetryEnabled: false` would stop the batched events but, on our
   reading of the source, not the `INIT` event. Decide whether to pass
   `telemetryEnabled: false` (an app-code change outside this document's
   scope) and confirm the result with a network capture. This was read
   from minified source; it has not been observed on the wire.
2. **No network capture yet.** The statements in section 2 come from the
   code. A capture of a release build's traffic (for example through a
   proxy on a test phone) is the way to confirm that nothing else is
   contacted, including by Expo or React Native libraries.
3. **iOS backup of ordinary app data** (section 3.3) is unverified.
4. **Android phone-to-phone transfer** (section 3.3): the claim that the
   app's ordinary data is excluded rests on Android's documented rule that
   an `<include>` element limits a backup to the files it names
   (developer.android.com/identity/data/autobackup) combined with
   `expo-secure-store`'s `secure_store_data_extraction_rules.xml`, which
   includes only the `sharedpref` domain minus `SecureStore`, while
   AsyncStorage keeps its data in the `RKStorage` SQLite database
   (`ReactDatabaseSupplier.DATABASE_NAME`). Confirm on a device with
   `adb shell bmgr` before relying on it.
5. **In-app privacy policy link.** Apple guideline 5.1.1(i) requires one;
   the app has none yet (app-code follow-up).
6. **Publisher details and URL** (section 7) are inputs from the
   Chairperson.
7. **Phase 23 item 2 additions, read from their sources (2026-10-27).**
   `expo-navigation-bar` 57.0.3 (the Android navigation bar's button
   style) declares no permission (its `android/src/main/AndroidManifest.xml`
   is empty), depends only on `androidx.core` and `androidx.appcompat`,
   and its JavaScript, Kotlin and config-plugin sources make no network
   request (the only URLs are source references in comments). The
   `shibawallet://` link scheme sends nothing anywhere; it lets other apps
   and web pages open screens of the wallet, which treats every link as
   untrusted input. Neither changes section 2.


## Sources (for maintainers)

- Default endpoints: `app/src/config/evm-chain.ts`
  (`MAINNET_RPC_DEFAULTS`, `SEPOLIA_RPC_DEFAULTS`,
  `BASE_SEPOLIA_RPC_DEFAULTS`, `ARBITRUM_SEPOLIA_RPC_DEFAULTS`,
  `OP_SEPOLIA_RPC_DEFAULTS`, `HOODI_RPC_DEFAULTS`),
  `app/src/config/defaults.ts` (`BITCOIN_ESPLORA_DEFAULTS`,
  `BITCOIN_SIGNET_ESPLORA_DEFAULTS`, `SOLANA_RPC_DEFAULTS`,
  `SOLANA_DEVNET_RPC_DEFAULTS`; Dogecoin has no default); custom networks
  in `app/src/wallet/custom-networks.ts`.
- ENS: `app/src/wallet/ens-names.ts` and
  `packages/chains-evm/src/ens.ts` (CCIP-Read refused).
- Prices: `packages/prices/src/coingecko.ts` (base
  `https://api.coingecko.com/api/v3`), `packages/prices/src/history.ts`
  (price history), `app/src/wallet/prices.ts` (`PRICE_CURRENCY = 'usd'`,
  the key guard, `fetchPriceHistory`), `app/src/wallet/price-alerts.ts`,
  `app/src/config/prefs.ts` (`showFiat` default `true`, `hideAmounts`
  default `false`).
- IPFS and images: `app/src/wallet/nfts.ts` (`IPFS_GATEWAY`,
  `imageCandidates`, SVG refusal, spam handling, in-memory cache).
- History indexer: `app/src/wallet/indexer.ts`,
  `app/src/wallet/smart-account-history.ts`,
  `app/src/wallet/token-discovery.ts`.
- Bridging: `app/src/wallet/bridge.ts` (`LAYERZERO_SCAN_TESTNET_API`,
  `CIRCLE_IRIS_SANDBOX_API`, `defaultChainTransport`),
  `app/src/screens/BridgeScreen.tsx` (`bridgeReadersFor`, the 15-second
  tracking), `app/src/config/readiness.ts` (row `bridge`, test networks
  only).
- In-app browser: `app/src/wallet/browser-sites.ts` (`BROWSER_SITES`,
  the navigation rule), `app/src/screens/BrowserScreen.tsx` (the web
  view's settings), `app/src/wallet/browser-bridge.ts` (read requests to
  the wallet's endpoint), `app/src/config/readiness.ts` (row
  `dapp-browser`, test networks only).
- Explorer and staking links: `explorerTxBase` in
  `app/src/config/evm-chain.ts`, `explorerTxUrl` in
  `app/src/wallet/history.ts`, `NFT_EXPLORER_BASE` in
  `app/src/wallet/nfts.ts`, the risk statements in
  `app/src/wallet/staking.ts`.
- Swaps: `packages/chains-evm/src/swap.ts` (`https://api.0x.org`).
- WalletConnect: `app/src/wallet/walletconnect.ts` (`DEFAULT_WC_PROJECT_ID`,
  `initWalletConnect`), `app/src/wallet/WalletConnectContext.tsx` (launch
  start only after first use), `@walletconnect/core` 2.25.0
  `dist/index.js` (relay `wss://relay.walletconnect.org`, Verify
  `https://verify.walletconnect.org`, telemetry
  `https://pulse.walletconnect.org/batch`), `@walletconnect/keyvaluestorage`
  1.1.1 `dist/react-native` (AsyncStorage backend).
- Connectivity: `app/src/wallet/connectivity.ts`
  (`reachabilityShouldRun: () => false`, so NetInfo makes no reachability
  probe).
- Storage inventory: `docs/THREAT_MODEL.md` sections 3.2.1 and 3.4, and
  the `shiba-wallet.*` keys in `app/src`.
- Backups: `app/app.json` (`android.allowBackup: false`),
  docs.expo.dev/versions/v57.0.0/config/app (`allowBackup` "Defaults to
  the Android default, which is `true`"), `@expo/config-plugins` 57.0.10
  `build/android/AllowBackup.js` (`config.android?.allowBackup ?? true`),
  `expo-secure-store` 57.0.4 `plugin/build/withSecureStore.js` and
  `android/src/main/res/xml/*`, docs.expo.dev/versions/v57.0.0/sdk/securestore
  ("Android Auto Backup"; `WHEN_UNLOCKED_THIS_DEVICE_ONLY` "is not migrated
  to a new device when restoring from a backup").
- Biometric protection: `app/src/wallet/storage.ts`,
  `app/src/wallet/phrase-protection-copy.ts`, `docs/THREAT_MODEL.md`
  sections 3.2.2 to 3.2.4.
- Dependencies: `app/package.json` (no analytics or crash-reporting
  packages).

# Shiba Wallet — mobile app shell

An Expo (React Native + TypeScript) app around the wallet engine that lives
in `packages/*`. What the app does, feature by feature, and how far each
feature has been proven is in `docs/FEATURE_UNIVERSE.md` section 15; the
presenter's walk-through on the Android emulator is `docs/DEMO.md`. This
file covers how the app is wired to the engine and a few rules that every
change to the app must keep.

## How the app is wired to the workspace packages

The repository root `package.json` declares npm workspaces for `packages/*`
only. This app directory is deliberately **not** a workspace member, so the
engine is consumed the way any external app would consume it:

1. **`file:` dependency.** `app/package.json` depends on
   `"@shiba-wallet/core": "file:../packages/core"`. npm installs this as a
   symlink (`app/node_modules/@shiba-wallet/core -> ../../packages/core`), and
   installs core's published dependencies (`@noble/*`, `@scure/*`) into
   `app/node_modules` as usual. This resolved correctly and is the chosen
   mechanism.
2. **Metro configuration** (`metro.config.js`). Metro resolves the symlink to
   its real path, which is outside the app directory, so the config adds:
   - `watchFolders: [<repo root>]` so Metro watches and serves files under
     `packages/` and the root `node_modules`;
   - `resolver.nodeModulesPaths: [app/node_modules, <repo root>/node_modules]`
     so imports made *from inside* `packages/core` (which resolve against the
     workspace-hoisted root `node_modules`) are found.

Verified working: `npx expo export --platform android` bundles successfully,
and the produced Hermes bundle contains the engine code (checked by searching
the bundle for engine-only strings).

The other engine packages (`@shiba-wallet/chains-evm`, `chains-utxo`,
`chains-solana` and `prices`) are also `file:` dependencies. The three chain
packages declare `"@shiba-wallet/core": "0.1.0"`, which is not on the npm
registry, so `app/package.json` carries an `overrides` entry:

```json
"overrides": { "@shiba-wallet/core": "file:../packages/core" }
```

npm applies the override to the chain packages' core dependency, resolving it
to the local workspace package instead of the registry (the override spec
matches the app's own direct `file:` dependency exactly, which npm requires
when a package is both overridden and a direct dependency). No Metro changes
were needed beyond the existing `watchFolders`/`nodeModulesPaths` setup:
the packages symlink into `app/node_modules/@shiba-wallet/` and their
`@noble/*`/`@scure/*` deps resolve from the workspace-hoisted root
`node_modules` that Metro already searches.

After changing engine source, rebuild it (`npm run build` at the repo root)
— the app consumes each package's `dist`, not `src`.

## Screens

All navigation uses React Navigation's native stack (chosen over Expo Router
because the screens are gated by wallet state, which is simpler to express as
two conditional `Stack.Screen` groups in `App.tsx`, one for "no wallet" and
one for a ready wallet, than as a file-based route tree). Wallet state lives
in `src/wallet/WalletContext.tsx`. The screens are in `src/screens`; the
wallet logic they call is in `src/wallet`, and the network defaults and
per-network profiles are in `src/config`.

## Seed storage (non-custodial invariant)

The mnemonic is stored **only** in `expo-secure-store` (iOS Keychain /
Android Keystore-backed), with `WHEN_UNLOCKED_THIS_DEVICE_ONLY` so it never
migrates via OS backups — recovery on a new device goes through the user's
written backup, by design. It is never written to AsyncStorage, never logged,
and never sent over the network. All reads and writes go through
`src/wallet/storage.ts`, which documents the invariant; do not touch key
material anywhere else. Screens keep only derived public data (addresses,
paths) in React state; the 64-byte seed is zeroed immediately after address
derivation.

`storage.ts` keeps the phrase in one of two classes: standard (the access
class above, no prompt) or protected (`requireAuthentication: true`, so
every read needs the phone's biometric prompt). Imported private keys are
stored through the same module. The file's header explains both classes
and what each platform does.

## Local authentication (biometric gating)

Approvals go through `requireLocalAuth` in `src/wallet/biometric.ts`. When
the phrase is in protected storage, opening it is the prompt. Otherwise the
gate runs `expo-local-authentication`'s `authenticateAsync` only when
`hasHardwareAsync()` and `isEnrolledAsync()` are both true; a device
without a scanner, or with one but nothing enrolled, proceeds without a
prompt — the gate is defense in depth on top of the OS device lock and the
secure store's own access control, not the primary protection.
`disableDeviceFallback` is `false`, so per the SDK 57 documentation the
system falls back to the device passcode after several failed biometric
attempts instead of locking the user out. An app PIN is opt-in
(`src/wallet/pin.ts`); the auto-lock rules are in `src/wallet/lock.ts`.
Note that iOS FaceID does not work in Expo Go — a development build is
needed to exercise the prompt there.

## Account Abstraction and WalletConnect

The smart-account paths are in `src/wallet/aa.ts` and the modules beside it,
on top of `@shiba-wallet/chains-evm`; the stack and its verification are
described in `docs/AA_STACK.md` and `docs/ARCHITECTURE.md`. WalletConnect
lives in `src/wallet/walletconnect.ts`: `initWalletConnect()` imports
`@walletconnect/react-native-compat` first and only then `@reown/walletkit`
and `@walletconnect/core`, all dynamically, so nothing WalletConnect-related
evaluates until `initWalletConnect()` is first called. The offline suites `scripts/check-aa.mjs`
and `scripts/check-wc.mjs` exercise these modules with fake transports and a
fake WalletKit client.

## QR support (phase 4 item 4)

Rendering and scanning were both verified to work inside Expo Go SDK 57
before any code was written (2026-09-27):

- **Rendering**: `react-native-qrcode-svg` 6.3.26 (pure JavaScript; its
  matrix comes from the `qrcode` npm package 1.5.4) drawn through
  `react-native-svg`, which is pinned at 15.15.4 — the exact version
  bundled in the Expo Go SDK 57 client. Verified in the expo/expo
  repository, `apps/expo-go/package.json` on the `sdk-57` branch (the same
  check used for the WalletConnect dependencies). The Receive screen's
  payload is the plain address: this screen has never built payment URIs,
  and a bare address is the most widely scannable form.
- **Scanning**: `expo-camera` (57.0.6 installed), which is also bundled in
  the Expo Go SDK 57 client (same source), so no development build is
  needed. API
  names were verified against both the SDK 57 documentation
  (docs.expo.dev/versions/v57.0.0/sdk/camera) and the installed package's
  own TypeScript declarations: `CameraView`, `useCameraPermissions`,
  `barcodeScannerSettings={{ barcodeTypes: ['qr'] }}`, and
  `onBarcodeScanned` delivering a `BarcodeScanningResult` whose `data` is
  the decoded string. The deprecated `expo-barcode-scanner` package is not
  used.

The shared scanner lives in `src/components/QrScanner.tsx`: a full-screen
modal that requests the camera permission only after the user opens it,
with a plain-language rationale shown first. A denied permission (or a
device without a camera) shows a calm note — pasting still works
everywhere, so scanning is never a requirement. `app.json` carries the
`expo-camera` config plugin with the iOS `NSCameraUsageDescription`
rationale for development builds; inside Expo Go the host app's own
permission entry applies instead.

Scanned send recipients pass through `src/wallet/scan.ts`
(`extractScannedAddress`), which strips a leading payment-URI scheme only
when it belongs to the chain being sent on — `ethereum:` per EIP-681
(including the optional `pay-` prefix and the `@chain_id` / `/function`
suffixes), `bitcoin:`/`dogecoin:` per BIP-21, `solana:` per Solana Pay,
with the address cut before any `?` query. Everything else, including a
URI for the wrong chain, is passed through untouched so the send screen's
existing engine-backed validation rejects it with its normal error;
scanning can never widen what is accepted. `scripts/check-qr.mjs`
exercises this parsing edge by edge and round-trips the exact encoder call
the Receive screen uses (`QRCode.create(value, { errorCorrectionLevel:
'M' })`, per `react-native-qrcode-svg/src/genMatrix.js`) through an
independent decoder (`jsqr`, a devDependency used only by that script) for
all four chains' derived addresses plus a WalletConnect pairing URI.

## Crypto polyfill

`@noble/hashes` (used by `@scure/bip39` for mnemonic entropy) requires
`globalThis.crypto.getRandomValues` and throws if it is missing (see
`randomBytes` in `node_modules/@noble/hashes/utils.js`). Hermes does not
provide WebCrypto, and the `expo` package's winter runtime does not install
`getRandomValues` (verified by inspecting `node_modules/expo/build` for SDK
57). The fix is `src/polyfills.ts`: it installs `expo-crypto`'s synchronous,
native-backed `getRandomValues` (which has the exact WebCrypto shape — see
`node_modules/expo-crypto/build/Crypto.js`) onto `globalThis.crypto` when the
runtime lacks one. `index.ts` imports it **before** anything that loads the
engine; keep it the first import. Apart from randomness, the noble/scure v2
stack is pure JS and bundles under Metro without further shims (confirmed by
the successful export above).

`react-native-get-random-values` was considered for this and not used:
expo-crypto is already an Expo SDK module and ships the needed function. The
package is installed, because the WalletConnect SDK's React Native setup
asks for it, but the polyfill does not use it.

## Commands

```bash
export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"  # repo convention

npm install          # once, in app/
npm run typecheck    # tsc --noEmit
npm run lint         # expo lint
npx expo start       # dev server
npx expo export --platform android   # prove the bundle builds
```

The app's check suites (`scripts/check-*.mjs`) are run through the
repository's offline runner, from the repository root: `npm test` runs
everything, `npm run test:app` the app's suites only (see
`scripts/ci/suites.mjs`). Do not run them one by one in the main checkout:
some read the git-ignored `.dev-wallet/env` and make keyed live requests
when run directly (`AGENTS.md`, "Standing rules").

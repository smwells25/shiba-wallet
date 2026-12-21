// THE ONLY FILE OF THE DEMONSTRATION THAT LOADS THE WALLETCONNECT LIBRARY.
//
// It makes WalletConnect's client for a connecting app, the "SignClient" of
// the package @walletconnect/sign-client, from the copy installed for the
// app (app/node_modules, version 2.25.0). Nothing is installed for the
// demonstration and its own package file does not list the library. The
// library is loaded lazily, inside createWalletConnectClient, which run.mjs
// imports only after every option of a run with the real wallet has been
// checked. A check imports this file only for signClientOptions, which
// loads nothing (phase 32, slice p32-6g); the library itself is loaded by
// createWalletConnectClient alone.
//
// What was read in the installed library (its TypeScript source, shipped in
// each package's dist/index.cjs.map, and the type definitions of
// @walletconnect/types 2.25.0):
//  - SignClient.init(options) (sign-client src/client.ts) takes the options of
//    SignClientTypes.Options (types sign-client/client.d.ts), which extend
//    CoreTypes.Options (types core/core.d.ts). Used here: projectId, metadata
//    (name, description, url, icons), logger, telemetryEnabled and, only when
//    the caller names a folder, storageOptions.
//  - Storage. Without storageOptions the core keeps its state in memory
//    (CORE_STORAGE_OPTIONS, database ":memory:", core src/constants/core.ts),
//    so nothing is written to disk. With storageOptions { database: <path> }
//    it keeps the client's own keys, pairings and sessions in files under
//    that path. A probe under the offline guard (not part of the repository)
//    saw only in-memory keys without the option, and files such as
//    <path>/wc@2/core/0.3/keychain with it.
//  - Telemetry. The core's event client sends usage events to WalletConnect
//    unless telemetryEnabled is false (core src/controllers/events.ts); it is
//    always false here.
//  - The relay. The client's only connection is a WebSocket to the relay the
//    library names by default (RELAYER_DEFAULT_RELAY_URL, core
//    src/constants/relayer.ts); no relay address is set here. It is opened
//    when the first topic is subscribed, that is when connect() publishes the
//    proposal, or at init when the folder holds a kept session (relayer
//    transportOpen skips the connection while there are no topics). The
//    address of that connection carries the project id; this program never
//    prints it. Node 24's own WebSocket is used; nothing else is needed.
//  - The library's logger is "silent" here, so that nothing it logs (which
//    may include the relay's address) reaches the terminal.
//
// The terminal QR code of the pairing link, when asked for, is drawn by the
// qrcode package (1.5.4), also from the app's node_modules (it is there for
// react-native-qrcode-svg): toString(text, { type: 'terminal', small: true })
// (lib/server.js and lib/renderer/terminal.js of that package).

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { SCOUT_METADATA } from './walletconnect-wallet.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

/** The app's package file: the copies of the libraries are resolved from there. */
export const APP_PACKAGE_JSON = path.resolve(here, '../../../app/package.json');

const LIBRARY = '@walletconnect/sign-client';
/** The version whose source and types were read for this file. Any other is refused. */
export const LIBRARY_VERSION = '2.25.0';
const QR_LIBRARY = 'qrcode';
const QR_LIBRARY_VERSION = '1.5.4';

function packageVersion(entry, name) {
  // The package's own package.json, found by walking up from its entry file.
  for (let dir = path.dirname(entry); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const file = path.join(dir, 'package.json');
    if (fs.existsSync(file)) {
      const json = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (json.name === name) return json.version;
    }
  }
  return null;
}

function appRequire() {
  if (!fs.existsSync(APP_PACKAGE_JSON)) throw new Error('The app folder (app/package.json) is missing, and the WalletConnect library is taken from there.');
  return createRequire(APP_PACKAGE_JSON);
}

/**
 * The options handed to SignClient.init. The metadata is the connecting
 * app's: the library sends it with every proposal as the proposer's metadata
 * (sign-client src/controllers/engine.ts, connect: proposer { publicKey,
 * metadata: this.client.metadata }; client.ts: this.metadata =
 * populateAppMetadata(opts?.metadata), in which the given name, description
 * and url take precedence), and the phone's connection sheet shows its name,
 * address and description. Scout's by default; the community agent's run
 * names its own agent (phase 32, slice p32-6g). Loads nothing.
 *
 * @param {{ projectId: string, stateFolder?: string | null, metadata?: { name: string, description: string, url: string } }} options
 */
export function signClientOptions({ projectId, stateFolder = null, metadata = SCOUT_METADATA }) {
  for (const key of ['name', 'description', 'url']) {
    if (typeof metadata?.[key] !== 'string' || metadata[key] === '') throw new Error(`The connecting app's metadata needs a ${key}.`);
  }
  return {
    projectId,
    metadata: { name: metadata.name, description: metadata.description, url: metadata.url, icons: [] },
    logger: 'silent',
    telemetryEnabled: false,
    ...(stateFolder ? { storageOptions: { database: path.join(stateFolder, 'walletconnect') } } : {}),
  };
}

/**
 * Makes the client. Answers { client, version, relayHost } or throws with a
 * plain sentence.
 *
 * @param {object} options
 * @param {string} options.projectId the WalletConnect project id (never printed)
 * @param {string | null} [options.stateFolder] where the library keeps its state; null keeps it in memory only
 * @param {{ name: string, description: string, url: string }} [options.metadata] the connecting app's metadata (Scout's by default)
 */
export async function createWalletConnectClient({ projectId, stateFolder = null, metadata = SCOUT_METADATA }) {
  const options = signClientOptions({ projectId, stateFolder, metadata });
  const require = appRequire();
  let entry;
  try {
    entry = require.resolve(LIBRARY);
  } catch {
    throw new Error("WalletConnect's sign client is not in the app's node_modules. Install the app's packages first (in app/: npm ci), as for building the app.");
  }
  const version = packageVersion(entry, LIBRARY);
  if (version !== LIBRARY_VERSION) {
    throw new Error(`The app's copy of WalletConnect's sign client is version ${version ?? 'unknown'}; this program was written against ${LIBRARY_VERSION} and is not run against another.`);
  }
  const library = require(LIBRARY);
  const SignClient = library.SignClient ?? library.default;
  if (typeof SignClient?.init !== 'function') throw new Error("The app's copy of WalletConnect's sign client has no SignClient.init.");
  const client = await SignClient.init(options);
  let relayHost = 'unknown';
  try {
    relayHost = new URL(client.core.relayUrl).host;
  } catch {
    // Shown as unknown.
  }
  return { client, version, relayHost };
}

/** Draws the pairing link as a QR code for a terminal, from the app's copy of the qrcode package. */
export async function renderTerminalQr(text) {
  const require = appRequire();
  let entry;
  try {
    entry = require.resolve(QR_LIBRARY);
  } catch {
    throw new Error("The qrcode package is not in the app's node_modules, so no QR code can be drawn; paste the link instead.");
  }
  const version = packageVersion(entry, QR_LIBRARY);
  if (version !== QR_LIBRARY_VERSION) throw new Error(`The app's copy of the qrcode package is version ${version ?? 'unknown'}, not ${QR_LIBRARY_VERSION}; paste the link instead.`);
  return require(QR_LIBRARY).toString(text, { type: 'terminal', small: true });
}

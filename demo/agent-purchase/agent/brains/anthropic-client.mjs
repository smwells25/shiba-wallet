// The ONE file of the demonstration that loads Anthropic's software kit
// (the npm package @anthropic-ai/sdk), and only when the command line asks
// for the model brain. Nothing else in this folder imports the kit, and no
// check calls this file in a way that loads it: the repository's runner and
// GitHub's CI do not install this folder's dependencies, and the default run
// (the scripted brain) works without them.
//
// The kit is a dependency of this folder only (its package.json, pinned to
// one exact version, with a lockfile). Install it, without running any
// install script, with:
//
//   cd demo/agent-purchase && npm ci --ignore-scripts
//
// The key. This file never reads, prints, stores or passes on an API key:
// the kit's client finds its credentials itself, in its documented way. This
// file only checks, before loading the kit, that the environment variable
// ANTHROPIC_API_KEY is set to something other than blanks, and refuses to
// start otherwise. It requires that variable, and not one of the kit's other
// ways of finding credentials (a profile saved on disk by a sign-in, a
// federation token), because the project's decision is a key made for this
// demonstration alone, in a workspace of its own with a spend limit
// (docs/phases/phase-31.md, the answer to R4); without the variable the kit
// would fall back to a saved profile, which may carry wider authority.
//
// Where the client can send requests (read in the installed kit, version
// 1.23.0, client.mjs): to its base address, which is its built-in default
// unless the constructor or the environment variable ANTHROPIC_BASE_URL names
// another, or unless a saved profile names one (only when the key is not set
// in the environment). This file refuses to start when ANTHROPIC_BASE_URL is
// set, so that the key goes only to the kit's built-in address.
//
// The client is made with these options, each a documented ClientOptions
// field of the installed kit (client.d.mts):
//  - maxRetries: 0, so that one request of the brain is one request to the
//    service and the brain's request limit is exact (the kit's default is 2
//    retries);
//  - openTelemetry: { propagation: false, traces: false }, so that the client
//    records no tracing spans and adds no trace headers. (The kit depends on
//    @opentelemetry/api, which sends nothing by itself; spans are recorded
//    only if the program registers a tracer provider, which this one does
//    not. Turning it off makes that explicit.)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FOLDER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SDK = '@anthropic-ai/sdk';

const INSTALL = 'cd demo/agent-purchase && npm ci --ignore-scripts';

function isSet(env, name) {
  // The kit reads a variable trimmed, and treats a blank one as not set
  // (internal/utils/env.mjs), so a blank one counts as not set here too.
  const value = env[name];
  return typeof value === 'string' && value.trim() !== '';
}

/** The exact version of the kit this folder's package.json pins. */
export function pinnedSdkVersion(folder = FOLDER) {
  const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
  return manifest.dependencies?.[SDK] ?? null;
}

/**
 * Makes the client the model brain talks to, or says plainly why it will not.
 * Loads the kit only after every check has passed.
 *
 * @param {object} [options]
 * @param {Record<string, string | undefined>} [options.env] the environment to check (process.env by default)
 * @param {string} [options.folder] the demonstration's folder (for the checks)
 * @returns {Promise<{ ok: true, client: object, sdkVersion: string } | { ok: false, reason: string }>}
 */
export async function createAnthropicClient({ env = process.env, folder = FOLDER } = {}) {
  const pinned = pinnedSdkVersion(folder);
  const installedManifest = path.join(folder, 'node_modules', '@anthropic-ai', 'sdk', 'package.json');
  if (!fs.existsSync(installedManifest)) {
    return {
      ok: false,
      reason: `The model brain needs Anthropic's software kit, which is not installed in demo/agent-purchase. Install it there with: ${INSTALL}`,
    };
  }
  const installed = JSON.parse(fs.readFileSync(installedManifest, 'utf8')).version;
  if (installed !== pinned) {
    return {
      ok: false,
      reason: `demo/agent-purchase has version ${installed} of Anthropic's software kit, but its package.json pins ${pinned}. Install the pinned version with: ${INSTALL}`,
    };
  }
  if (!isSet(env, 'ANTHROPIC_API_KEY')) {
    return {
      ok: false,
      reason:
        'No API key is configured for this run. Set the environment variable ANTHROPIC_API_KEY to the key made for this demonstration, ' +
        'in the shell that runs this command, as Anthropic\'s software kit documents. The key is never printed.',
    };
  }
  if (isSet(env, 'ANTHROPIC_BASE_URL')) {
    return {
      ok: false,
      reason: 'ANTHROPIC_BASE_URL is set. This demonstration sends the key only to the software kit\'s built-in address. Unset the variable and run again.',
    };
  }
  // The kit resolves from this folder's own node_modules, checked above.
  const { default: Anthropic } = await import(SDK);
  const client = new Anthropic({ maxRetries: 0, openTelemetry: { propagation: false, traces: false } });
  return { ok: true, client, sdkVersion: installed };
}

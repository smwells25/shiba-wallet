// A helper for check-network-removal.mjs (not a suite): the removal of a
// user-added network (removeCustomNetwork in src/wallet/custom-networks.ts)
// run against a recording store, every store call recorded in order.
//
// The store starts from fixtures/network-removal-seed.json: two custom
// networks (Linea Sepolia, eip155:59141, which is the active choice, and
// Polygon PoS, eip155:137) and data for Linea Sepolia, Sepolia and Polygon in
// every store a removal reaches. The record of one run is every getItem (with
// what it answered), setItem (with what it wrote) and removeItem, in order,
// then the removal's report (or what it threw). The clock (Date.now) is one
// fixed instant during a run.
//
// The worlds: Linea Sepolia removed with its data everywhere, while it is the
// active choice and while it is not; Polygon removed (its data is in only
// some stores); Linea Sepolia removed from a store holding nothing but the
// two networks; an unknown network; and the first world again with each store
// call in turn failing (the call throws), so that the handling of a failure
// at every point of the removal is recorded.

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const LINEA = 'eip155:59141';
export const POLYGON = 'eip155:137';
const NOW_MS = Date.parse('2026-10-10T12:00:00Z');
const PREFS_KEY = 'shiba-wallet.prefs.v1';
const CUSTOM_NETWORKS_KEY = 'shiba-wallet.custom-networks.v1';

/** The stored seed (key → stored string). */
export function removalSeed(root) {
  return JSON.parse(readFileSync(join(root, 'scripts', 'fixtures', 'network-removal-seed.json'), 'utf8'));
}

/**
 * The text of src/wallet/custom-networks.ts with its relative imports, the
 * dynamic ones included, pointed at the real files (for a mutant copy).
 */
export function customNetworksCopyText(root, text) {
  const originalDir = join(root, 'src', 'wallet');
  const absolute = (spec) => pathToFileURL(resolve(originalDir, spec)).href;
  return text
    .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${absolute(spec)}'`)
    .replace(/import\('(\.{1,2}\/[^']+)'\)/g, (_m, spec) => `import('${absolute(spec)}')`);
}

function recordingStore(initial, events, failAt) {
  const map = new Map(Object.entries(initial));
  let calls = 0;
  const step = (text) => {
    calls += 1;
    const failing = calls === failAt;
    events.push(`${text}${failing ? ' ✗' : ''}`);
    if (failing) throw new Error('store call failed');
  };
  return {
    map,
    recording: false,
    async getItem(key) {
      if (this.recording) step(`get ${key}`);
      const value = map.has(key) ? map.get(key) : null;
      if (this.recording) events.push(`  → ${value === null ? 'null' : value}`);
      return value;
    },
    async setItem(key, value) {
      if (this.recording) step(`set ${key} = ${value}`);
      map.set(key, value);
    },
    async removeItem(key) {
      if (this.recording) step(`remove ${key}`);
      map.delete(key);
    },
  };
}

/** The worlds, without the failing call: [name, network removed, how the seed is changed]. */
export const REMOVAL_WORLDS = Object.freeze([
  ['Linea Sepolia, the active choice, data everywhere', LINEA, (seed) => seed],
  ['Linea Sepolia, not the active choice', LINEA, (seed) => ({
    ...seed, [PREFS_KEY]: JSON.stringify({ ...JSON.parse(seed[PREFS_KEY]), testNetwork: 'eip155:11155111' }) })],
  ['Polygon PoS, data in some stores', POLYGON, (seed) => seed],
  ['Linea Sepolia, every other store empty', LINEA, (seed) => ({ [CUSTOM_NETWORKS_KEY]: seed[CUSTOM_NETWORKS_KEY], [PREFS_KEY]: seed[PREFS_KEY] })],
  ['an unknown network', 'eip155:4242', (seed) => seed],
]);

/**
 * The record of every world, and of the first world with each store call in
 * turn failing: [{ world, events }]. `customNetworksUrl` replaces the module
 * under test (a mutant copy); the rest is loaded from `root`.
 */
export async function removalRecord({ root, customNetworksUrl = null, failures = true }) {
  const load = (rel) => import(pathToFileURL(join(root, rel)).href);
  const cn = await import(customNetworksUrl ?? pathToFileURL(join(root, 'src/wallet/custom-networks.ts')).href);
  const { loadPrefs } = await load('src/config/prefs.ts');
  const seed = removalSeed(root);
  const runOne = async (world, chain, shape, failAt) => {
    const events = [];
    const store = recordingStore(shape(seed), events, failAt);
    const realNow = Date.now;
    Date.now = () => NOW_MS;
    try {
      // The registry of custom networks follows this store (as at launch).
      await loadPrefs(store);
      // A no-op for the real module (loadPrefs hydrated it); a mutant copy has
      // a registry of its own, hydrated here so that it, too, starts loaded.
      await cn.ensureCustomNetworksLoaded(store);
      store.recording = true;
      try {
        const report = await cn.removeCustomNetwork(chain, { store });
        events.push(`report ${JSON.stringify(report)}`);
      } catch (e) {
        events.push(`threw ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
      }
    } finally {
      store.recording = false;
      Date.now = realNow;
    }
    return events;
  };
  const rows = [];
  for (const [world, chain, shape] of REMOVAL_WORLDS) rows.push({ world: `${world} (removing ${chain})`, events: await runOne(world, chain, shape, 0) });
  if (failures) {
    const [world, chain, shape] = REMOVAL_WORLDS[0];
    const calls = rows[0].events.filter((e) => /^(get|set|remove) /.test(e)).length;
    for (let k = 1; k <= calls; k += 1) {
      rows.push({ world: `${world} (removing ${chain}), store call ${k} of ${calls} fails`, events: await runOne(world, chain, shape, k) });
    }
  }
  return rows;
}

/** One row of the record as a line of tab-separated text. */
export function removalRowLine(row) {
  const clean = (s) => String(s).replace(/[\t\n\r]/g, ' ');
  return `${clean(row.world)}\t${row.events.map(clean).join(' ¦ ')}`;
}


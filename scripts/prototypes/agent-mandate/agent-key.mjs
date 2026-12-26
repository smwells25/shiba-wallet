#!/usr/bin/env node
/**
 * The agent's side: makes the agent's own key (phase 34, slice p34-16a).
 *
 *   node scripts/prototypes/agent-mandate/agent-key.mjs --out FILE
 *
 * Generates a fresh secp256k1 key with the system's random source, writes it
 * to FILE as one line (0x and 64 hex digits) with permissions 0600 (readable
 * and writable by its owner only), and prints ONLY the address. The key is
 * never printed. The file must not exist yet (nothing is overwritten), and
 * must lie outside the repository or directly in its secrets folder, the
 * one git-ignored place for keys whose values the pre-commit secret scan
 * looks for: anywhere else inside the repository a key is one mistake away
 * from being committed. The same command can make the owner's throwaway key for a
 * prototype run (the owner's key is NOT derived from any recovery phrase of
 * this project).
 *
 * This is the "agent makes its own key" of docs/AGENT_MANDATE.md, section 7,
 * rule 4: the owner's side learns only the address and signs the mandate for it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { hex, keyFilePlaceRefusal, makeSigner } from './mandate-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../..');

/** Writes a new key to `file` and returns its address. Exported for the offline check. */
export function makeKeyFile(file, { repoRoot = REPO_ROOT, secretsFolder = undefined, randomKey = () => secp256k1.utils.randomSecretKey(), fsImpl = fs } = {}) {
  if (typeof file !== 'string' || file === '') throw new Error('name the file with --out');
  const resolved = path.resolve(file);
  const place = keyFilePlaceRefusal(resolved, repoRoot, secretsFolder);
  if (place) throw new Error(`refused: ${place}`);
  const key = randomKey();
  const signer = makeSigner(key);
  // 'wx': fail if the file exists; mode 0600 is applied at creation, before anything is written.
  const fd = fsImpl.openSync(resolved, 'wx', 0o600);
  try {
    fsImpl.writeSync(fd, `${hex(key)}\n`);
  } finally {
    fsImpl.closeSync(fd);
  }
  key.fill(0);
  const mode = fsImpl.statSync(resolved).mode & 0o777;
  if (mode !== 0o600) throw new Error(`the file ${resolved} has mode ${mode.toString(8)}, not 600; check it before use`);
  return signer.address;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  try {
    if (args.length !== 2 || args[0] !== '--out') throw new Error('usage: agent-key.mjs --out FILE');
    const address = makeKeyFile(args[1]);
    console.log(address);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

#!/usr/bin/env node
// Runs the demonstration on this Mac with stand-ins: the shop, Scout with its
// scripted brain, a stand-in wallet and a stand-in chain, all in one process,
// and prints the story of each purchase. Nothing is sent over any network:
// the shop listens on 127.0.0.1 and Scout talks to it there; the chain and
// the wallet are held in memory.
//
// From the repository root, after `npm run build`:
//
//   node demo/agent-purchase/run.mjs                    both paths, one Squeaky Bone each
//   node demo/agent-purchase/run.mjs --path 2 --item treat-bag --quantity 2
//   node demo/agent-purchase/run.mjs --serve --port 8402
//                                                       then open http://127.0.0.1:8402/ for the
//                                                       presenter's page; Ctrl-C to stop
//
// Options: --path 1|2|both, --item <id>, --quantity <n>, --port <n> (0, the
// default, picks a free one), --serve (keep the shop running afterwards).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const engineDist = path.resolve(here, '../../packages/chains-evm/dist/index.js');
if (!fs.existsSync(engineDist)) {
  console.error('The engine is not built. Run `npm run build` at the repository root first.');
  process.exit(2);
}

const { createAgentBody } = await import('./agent/body.mjs');
const { runAgent } = await import('./agent/loop.mjs');
const { createScriptedBrain } = await import('./agent/brains/scripted.mjs');
const { createStandInWorld } = await import('./stand-ins/world.mjs');
const { formatUnits } = await import('./shop/catalogue.mjs');

function parseArgs(argv) {
  const options = { paths: [1, 2], item: 'squeaky-bone', quantity: 1, port: 0, serve: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      if (argv[i + 1] === undefined) usage(`${arg} needs a value`);
      i += 1;
      return argv[i];
    };
    if (arg === '--path') {
      const v = value();
      options.paths = v === 'both' ? [1, 2] : [Number(v)];
      if (!options.paths.every((p) => p === 1 || p === 2)) usage('--path must be 1, 2 or both');
    } else if (arg === '--item') options.item = value();
    else if (arg === '--quantity') options.quantity = Number(value());
    else if (arg === '--port') options.port = Number(value());
    else if (arg === '--serve') options.serve = true;
    else usage(`unknown argument ${arg}`);
  }
  if (!Number.isInteger(options.quantity) || options.quantity < 1) usage('--quantity must be a whole number of at least 1');
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) usage('--port must be a port number');
  return options;
}

function usage(error) {
  console.error(`error: ${error}`);
  console.error('usage: node demo/agent-purchase/run.mjs [--path 1|2|both] [--item <id>] [--quantity <n>] [--port <n>] [--serve]');
  process.exit(2);
}

const options = parseArgs(process.argv.slice(2));
const clock = () => Math.floor(Date.now() / 1000);
const shopLines = [];
const world = await createStandInWorld({
  clock,
  port: options.port,
  shopOptions: { onEvent: ({ order, text }) => shopLines.push(`      [shop] ${order ? `${order}: ` : ''}${text}`) },
});
const flushShop = () => {
  for (const line of shopLines.splice(0)) console.log(line);
};
const usdc = (amount) => `${formatUnits(amount, world.chain.decimals)} test USDC`;
const compact = (value) => JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

console.log('Bark & Mortar: a personal agent buys on a test network (phase 31, slice 6b)');
console.log('');
console.log('EVERYTHING BELOW USES STAND-INS. NOTHING IS SENT OVER ANY NETWORK.');
console.log(`  - The wallet is a stand-in, not Shiba Wallet: ${world.wallet.description}.`);
console.log('    It shows no card and asks no one; it signs and pays whatever it is asked.');
console.log('  - The chain is a stand-in Ethereum Sepolia held in memory. No node is contacted.');
console.log(`  - Path 2's settlement is submitted by a ${world.submitter.description}.`);
console.log(`  - The shop listens on ${world.url} (loopback only). Scout talks to it over HTTP on this Mac.`);
console.log('  - The brain is the scripted brain: a fixed plan, no AI model.');
console.log('');
console.log(`Shop: ${world.shop.shop} (${world.shop.company}). Payee (stand-in): ${world.payee}`);
console.log(`Token: ${world.shop.token}, read from the stand-in token as "${world.shop.tokenFacts.name}" version "${world.shop.tokenFacts.version}".`);
console.log(`Wallet account (stand-in): ${world.wallet.account}, holding ${usdc(world.chain.balanceOf(world.wallet.account))}.`);

let failures = 0;
for (const p of options.paths) {
  console.log('');
  console.log(p === 1 ? '=== Path 1: the Personal Agent Protocol (approve, then pay) ===' : '=== Path 2: x402 (one signed authorisation; the company settles) ===');
  const task = `Buy ${options.quantity} x ${options.item} by path ${p}.`;
  console.log(`Task for Scout: "${task}"`);
  const body = createAgentBody({
    shopUrl: world.url,
    wallet: world.wallet,
    clock,
    statusPolls: { attempts: 5, intervalMs: 0 },
    onEvent: ({ text }) => console.log(`      [body] ${text}`),
  });
  const brain = createScriptedBrain({ itemId: options.item, quantity: options.quantity, path: p });
  const outcome = await runAgent({
    body,
    brain,
    task,
    onStep: ({ tool, input, outcome: o }) => {
      flushShop();
      console.log(`  Scout called ${tool} ${compact(input ?? {})}`);
      if (o.ok) {
        let shown = o.result;
        if (tool === 'look_at_catalogue') {
          shown = { items: o.result.items.map((i) => `${i.id} ${i.price}`), paths: o.result.paths.map((x) => `${x.path}: ${x.available ? 'offered' : 'not offered'}`) };
        } else if (tool === 'read_receipt') {
          const r = o.result.receipt;
          shown = { receipt_id: r.receipt_id, item: `${r.quantity} x ${r.item}`, amount: r.amount_text, payer: r.payer, payee: r.payee, transaction: r.transaction };
        }
        console.log(`    -> ${compact(shown)}`);
      } else {
        console.log(`    -> REFUSED: ${o.refusal}`);
      }
    },
  });
  flushShop();
  console.log(`Scout: ${outcome.message}`);
  if (!outcome.done || outcome.message.startsWith('Stopped')) failures += 1;
  console.log(
    `Balances on the stand-in chain: the wallet's account ${usdc(world.chain.balanceOf(world.wallet.account))}, the company's payee ${usdc(world.chain.balanceOf(world.payee))}.`,
  );
}

console.log('');
if (options.serve) {
  console.log(`The shop is still running. Presenter's page: ${world.url}/   (Ctrl-C to stop)`);
  process.on('SIGINT', async () => {
    await world.close();
    process.exit(failures ? 1 : 0);
  });
} else {
  await world.close();
  console.log(failures ? `${failures} purchase(s) did not complete.` : 'Both purchases completed on stand-ins.'.replace('Both purchases', options.paths.length === 2 ? 'Both purchases' : 'The purchase'));
  process.exit(failures ? 1 : 0);
}

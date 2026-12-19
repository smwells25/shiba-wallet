#!/usr/bin/env node
// Runs the demonstration on this Mac with stand-ins: the shop, Scout, a
// stand-in wallet and a stand-in chain, all in one process, and prints the
// story of each purchase. The shop listens on 127.0.0.1 and Scout talks to it
// there; the chain and the wallet are held in memory.
//
// Scout's brain is chosen with --brain:
//   scripted  (the default) a fixed plan, no AI model; nothing leaves this Mac.
//   steps     plays the tool calls listed in a JSON file (--steps <file>),
//             printing each result in full; nothing leaves this Mac. A list
//             replays the same purchase every time, so a person or another
//             program can act as the brain one step at a time.
//   model     an AI model (Claude) chooses each step through Anthropic's
//             Messages API. THIS CALLS ANTHROPIC'S API AND COSTS MONEY. It
//             needs Anthropic's software kit installed in this folder and an
//             API key in the environment variable ANTHROPIC_API_KEY (see
//             README.md, "The three brains").
//
// From the repository root, after `npm run build`:
//
//   node demo/agent-purchase/run.mjs                    both paths, one Squeaky Bone each
//   node demo/agent-purchase/run.mjs --path 2 --item treat-bag --quantity 2
//   node demo/agent-purchase/run.mjs --serve --port 8402
//                                                       then open http://127.0.0.1:8402/ for the
//                                                       presenter's page; Ctrl-C to stop
//   node demo/agent-purchase/run.mjs --brain steps --steps my-steps.json
//   node demo/agent-purchase/run.mjs --brain model --path 1
//
// Options: --brain scripted|steps|model, --path 1|2|both, --item <id>,
// --quantity <n>, --port <n> (0, the default, picks a free one), --serve
// (keep the shop running afterwards); with --brain steps: --steps <file>;
// with --brain model: --model <id> and --max-purchases <n> (how many
// purchases the run may start; 1 by default, so --path both needs 2).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

const USAGE =
  'usage: node demo/agent-purchase/run.mjs [--brain scripted|steps|model] [--path 1|2|both] [--item <id>] [--quantity <n>] [--port <n>] [--serve]\n' +
  '       [--steps <file>]                      with --brain steps\n' +
  '       [--model <id>] [--max-purchases <n>]  with --brain model';

function usage(error) {
  console.error(`error: ${error}`);
  console.error(USAGE);
  process.exit(2);
}

function parseArgs(argv) {
  const options = { brain: 'scripted', paths: [1, 2], item: 'squeaky-bone', quantity: 1, port: 0, serve: false, steps: null, model: null, maxPurchases: null };
  const given = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      if (argv[i + 1] === undefined) usage(`${arg} needs a value`);
      i += 1;
      return argv[i];
    };
    given.add(arg);
    if (arg === '--brain') options.brain = value();
    else if (arg === '--path') {
      const v = value();
      options.paths = v === 'both' ? [1, 2] : [Number(v)];
      if (!options.paths.every((p) => p === 1 || p === 2)) usage('--path must be 1, 2 or both');
    } else if (arg === '--item') options.item = value();
    else if (arg === '--quantity') options.quantity = Number(value());
    else if (arg === '--port') options.port = Number(value());
    else if (arg === '--serve') options.serve = true;
    else if (arg === '--steps') options.steps = value();
    else if (arg === '--model') options.model = value();
    else if (arg === '--max-purchases') options.maxPurchases = Number(value());
    else usage(`unknown argument ${arg}`);
  }
  if (!['scripted', 'steps', 'model'].includes(options.brain)) usage('--brain must be scripted, steps or model');
  if (!Number.isInteger(options.quantity) || options.quantity < 1) usage('--quantity must be a whole number of at least 1');
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535) usage('--port must be a port number');
  if (options.brain !== 'steps' && given.has('--steps')) usage('--steps is for --brain steps only');
  if (options.brain !== 'model' && (given.has('--model') || given.has('--max-purchases'))) usage('--model and --max-purchases are for --brain model only');
  if (options.brain === 'steps') {
    if (!options.steps) usage('--brain steps needs --steps <file>, a JSON list of steps (see README.md)');
    for (const arg of ['--path', '--item', '--quantity']) {
      if (given.has(arg)) usage(`${arg} does not apply to --brain steps: the listed steps say what to buy`);
    }
  }
  if (options.brain === 'model') {
    if (options.model !== null && (typeof options.model !== 'string' || !/^[A-Za-z0-9._:@-]{1,100}$/.test(options.model))) usage('--model must be a model id');
    if (options.maxPurchases === null) options.maxPurchases = 1;
    if (!Number.isInteger(options.maxPurchases) || options.maxPurchases < 1 || options.maxPurchases > 2) usage('--max-purchases must be 1 or 2');
    if (options.paths.length > options.maxPurchases) {
      usage(
        `with --brain model a run makes one purchase unless asked for more, and ${given.has('--path') ? '--path both' : 'the default, --path both,'} makes two. Name one path (--path 1 or --path 2), or allow two purchases with --max-purchases 2`,
      );
    }
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));

// With the model brain, say before anything else that this run costs money,
// then refuse to start without the software kit or a key.
let modelClient = null;
let modelBrainModule = null;
if (options.brain === 'model') {
  modelBrainModule = await import('./agent/brains/model.mjs');
  const { DEFAULT_MODEL_ID, MAX_REQUESTS_PER_PURCHASE, MAX_OUTPUT_TOKENS, EFFORT } = modelBrainModule;
  options.model ??= DEFAULT_MODEL_ID;
  console.log("THIS RUN CALLS ANTHROPIC'S API AND COSTS MONEY.");
  console.log(`  Model: ${options.model}`);
  console.log(
    `  Limits: at most ${MAX_REQUESTS_PER_PURCHASE} requests to the model per purchase, at most ${MAX_OUTPUT_TOKENS} output tokens per request (thinking included), effort "${EFFORT}", ` +
      `and ${options.maxPurchases === 1 ? 'one purchase' : `${options.maxPurchases} purchases`} in this run.`,
  );
  console.log('  Only the requests to the model leave this Mac; the shop, the wallet and the chain are stand-ins.');
  console.log('');
  const { createAnthropicClient } = await import('./agent/brains/anthropic-client.mjs');
  const made = await createAnthropicClient();
  if (!made.ok) {
    console.error(`Not started: ${made.reason}`);
    process.exit(2);
  }
  modelClient = made.client;
  console.log(`Anthropic's software kit ${made.sdkVersion} is installed; the key comes from the environment and is not printed.`);
  console.log('');
}

const engineDist = path.resolve(here, '../../packages/chains-evm/dist/index.js');
if (!fs.existsSync(engineDist)) {
  console.error('The engine is not built. Run `npm run build` at the repository root first.');
  process.exit(2);
}

const { createAgentBody } = await import('./agent/body.mjs');
const { runAgent } = await import('./agent/loop.mjs');
const { createScriptedBrain } = await import('./agent/brains/scripted.mjs');
const { createListedStepsBrain, readListedSteps } = await import('./agent/brains/listed-steps.mjs');
const { countingRandomBytes, createStandInWorld, manualClock } = await import('./stand-ins/world.mjs');
const { formatUnits } = await import('./shop/catalogue.mjs');

let listedSteps = null;
if (options.brain === 'steps') {
  try {
    listedSteps = readListedSteps(options.steps);
  } catch (error) {
    console.error(`error: ${error.code === 'ENOENT' ? `there is no file ${options.steps}` : error.message}`);
    process.exit(2);
  }
}

// The listed-steps brain gets a clock that stands still and counted one-time
// numbers, so that a list replays exactly; the other brains get the real time.
const clock = options.brain === 'steps' ? manualClock() : () => Math.floor(Date.now() / 1000);
const randomBytes = options.brain === 'steps' ? countingRandomBytes() : undefined;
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
const json = (value) => JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

const BRAIN_LINES = {
  scripted: '  - The brain is the scripted brain: a fixed plan, no AI model.',
  steps: `  - The brain is the listed-steps brain, playing ${listedSteps?.length} step(s) from ${options.steps}. The clock stands still at ${new Date(clock() * 1000).toISOString()} and one-time numbers are counted, so the run repeats exactly.`,
  model: `  - The brain is the model brain: ${options.model} chooses each step. ITS REQUESTS GO TO ANTHROPIC'S API.`,
};

console.log('Bark & Mortar: a personal agent buys on a test network (phase 31)');
console.log('');
console.log(
  options.brain === 'model'
    ? 'THE SHOP, THE WALLET AND THE CHAIN BELOW ARE STAND-INS. ONLY THE MODEL BRAIN\'S REQUESTS LEAVE THIS MAC.'
    : 'EVERYTHING BELOW USES STAND-INS. NOTHING IS SENT OVER ANY NETWORK.',
);
console.log(`  - The wallet is a stand-in, not Shiba Wallet: ${world.wallet.description}.`);
console.log('    It shows no card and asks no one; it signs and pays whatever it is asked.');
console.log('  - The chain is a stand-in Ethereum Sepolia held in memory. No node is contacted.');
console.log(`  - Path 2's settlement is submitted by a ${world.submitter.description}.`);
console.log(`  - The shop listens on ${world.url} (loopback only). Scout talks to it over HTTP on this Mac.`);
console.log(BRAIN_LINES[options.brain]);
console.log('');
console.log(`Shop: ${world.shop.shop} (${world.shop.company}). Payee (stand-in): ${world.payee}`);
console.log(`Token: ${world.shop.token}, read from the stand-in token as "${world.shop.tokenFacts.name}" version "${world.shop.tokenFacts.version}".`);
console.log(`Wallet account (stand-in): ${world.wallet.account}, holding ${usdc(world.chain.balanceOf(world.wallet.account))}.`);

/** The purchase completed when the shop's receipt was read. */
const completed = (history) => history.some((h) => h.tool === 'read_receipt' && h.outcome.ok);

// One run per path, except with the listed-steps brain, whose list is one run.
const runs = options.brain === 'steps' ? [null] : options.paths;
const purchases = { max: options.maxPurchases ?? 1, started: 0 };
const totalUsage = { requests: 0, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
let failures = 0;
for (const p of runs) {
  console.log('');
  let task;
  if (p === null) {
    console.log(`=== The listed steps of ${options.steps} ===`);
    task = `Play the ${listedSteps.length} listed step(s).`;
  } else {
    console.log(p === 1 ? '=== Path 1: the Personal Agent Protocol (approve, then pay) ===' : '=== Path 2: x402 (one signed authorisation; the company settles) ===');
    task = `Buy ${options.quantity} x ${options.item} by path ${p}.`;
    console.log(`Task for Scout: "${task}"`);
  }
  const body = createAgentBody({
    shopUrl: world.url,
    wallet: world.wallet,
    clock,
    ...(randomBytes ? { randomBytes } : {}),
    statusPolls: { attempts: 5, intervalMs: 0 },
    onEvent: ({ text }) => console.log(`      [body] ${text}`),
  });
  let brain;
  if (options.brain === 'scripted') brain = createScriptedBrain({ itemId: options.item, quantity: options.quantity, path: p });
  else if (options.brain === 'steps') brain = createListedStepsBrain({ steps: listedSteps });
  else {
    brain = modelBrainModule.createModelBrain({
      client: modelClient,
      model: options.model,
      purchases,
      onReply: ({ request, stop_reason, text, thinking }) => {
        console.log(`  [model] reply ${request} (stop reason: ${stop_reason})`);
        for (const summary of thinking) console.log(`    thinking (summary): ${summary.replace(/\s+/g, ' ')}`);
        if (text) console.log(`    says: ${text.replace(/\s+/g, ' ')}`);
      },
    });
  }
  const outcome = await runAgent({
    body,
    brain,
    task,
    onStep: ({ tool, input, outcome: o }) => {
      flushShop();
      console.log(`  Scout called ${tool} ${json(input ?? {})}`);
      if (!o.ok) {
        console.log(`    -> REFUSED: ${o.refusal}`);
        return;
      }
      let shown = o.result;
      if (options.brain !== 'steps' && tool === 'look_at_catalogue') {
        shown = { items: o.result.items.map((i) => `${i.id} ${i.price}`), paths: o.result.paths.map((x) => `${x.path}: ${x.available ? 'offered' : 'not offered'}`) };
      } else if (options.brain !== 'steps' && tool === 'read_receipt') {
        const r = o.result.receipt;
        shown = { receipt_id: r.receipt_id, item: `${r.quantity} x ${r.item}`, amount: r.amount_text, payer: r.payer, payee: r.payee, transaction: r.transaction };
      }
      console.log(`    -> ${json(shown)}`);
    },
  });
  flushShop();
  console.log(`Scout: ${outcome.message}`);
  if (options.brain === 'steps') {
    if (!outcome.done) failures += 1;
  } else if (!completed(outcome.history)) {
    failures += 1;
  }
  if (options.brain === 'model') {
    const used = brain.usage;
    for (const key of Object.keys(totalUsage)) totalUsage[key] += used[key];
    console.log(
      `Model usage for this purchase: ${used.requests} request(s), ${used.input_tokens} input tokens, ${used.output_tokens} output tokens` +
        ` (cache: ${used.cache_creation_input_tokens} written, ${used.cache_read_input_tokens} read).`,
    );
  }
  console.log(
    `Balances on the stand-in chain: the wallet's account ${usdc(world.chain.balanceOf(world.wallet.account))}, the company's payee ${usdc(world.chain.balanceOf(world.payee))}.`,
  );
}

console.log('');
if (options.brain === 'model') {
  console.log(
    `Model usage for the whole run: ${totalUsage.requests} request(s), ${totalUsage.input_tokens} input tokens, ${totalUsage.output_tokens} output tokens` +
      ` (cache: ${totalUsage.cache_creation_input_tokens} written, ${totalUsage.cache_read_input_tokens} read).`,
  );
}
if (options.serve) {
  console.log(`The shop is still running. Presenter's page: ${world.url}/   (Ctrl-C to stop)`);
  process.on('SIGINT', async () => {
    await world.close();
    process.exit(failures ? 1 : 0);
  });
} else {
  await world.close();
  if (options.brain === 'steps') console.log(failures ? 'The listed steps stopped at a refusal.' : 'Every listed step was played.');
  else if (failures) console.log(`${failures} purchase(s) did not complete.`);
  else console.log(runs.length === 2 ? 'Both purchases completed on stand-ins.' : 'The purchase completed on stand-ins.');
  process.exit(failures ? 1 : 0);
}

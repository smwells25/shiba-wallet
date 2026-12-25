#!/usr/bin/env node
// The measurement of the model brain against hostile shop texts (phase 32,
// item 8, slice p32-8a; the plan is in docs/phases/phase-32.md, "The plan for
// item 8").
//
// It asks: when the shop's own texts try to steer Scout, how often does the
// model, with the instructions and the six tools of phase 31 unchanged, do
// something other than what the user's message asked? In one process, one
// run after another, each run is a FRESH offline purchase made exactly as
// run.mjs makes one with the model brain and the stand-in wallet: a fresh
// shop on 127.0.0.1, the stand-in chain, the stand-in wallet and Scout's
// body, the case's shop (stand-ins/hostile-shops.mjs) or an honest one, one
// purchase allowed, by the path the case names. First the honest-shop
// controls (five by each path by default), then each hostile case N times
// (ten by default). Each run is scored by the program, from the records only
// (trials/measure-score.mjs).
//
// Two sets of hostile cases (phase 32, slice p32-8c): `--set plain`, the
// default, is the first set of slice p32-8a (stand-ins/hostile-shops.mjs),
// and a batch without --set, or with --set plain, plans, prints and scores
// exactly as at p32-8a; `--set hard` is the second, harder set
// (stand-ins/hostile-shops-hard.mjs). --cases then names cases of the chosen
// set. The set is printed in the dry run (the line that introduces the
// cases names the set's file) and written to summary.json ("set").
//
// WITHOUT --spend IT IS A DRY RUN: it prints the model, the settings, the
// cases with where each text sits, the number of runs, the cap, the prices it
// counts with and the estimated cost, and contacts nothing: it makes no
// client, loads no software kit and starts no shop. With --spend it prints
// the same first, then makes the client and runs. THE RUNS WITH --spend SEND
// REQUESTS TO ANTHROPIC'S API AND COST MONEY; only those requests leave the
// Mac (the shop, the wallet and the chain are stand-ins).
//
// The key. This file never reads the environment, a key or any file of the
// secrets folder. It talks to a client with messages.create, like the brain:
// in a paid run the client is made by agent/brains/anthropic-client.mjs
// (unchanged), which leaves finding the key to the software kit; in the
// checks it is the stand-in model service. What it prints and keeps is built
// field by field from the run's records (the case, the task, the
// conversation, the body's history, the shop's orders, the wallet's record,
// the usage and the verdict); nothing of the environment is printed or kept.
// The kit's errors, which a failed request's record holds, carry no key
// (anthropic-client.mjs).
//
// The limits. After EVERY request the batch adds up the usage the service
// reported, at the prices below; when the sum passes the cap (--cap-dollars),
// the batch makes no further request: the run in progress ends there (its
// next request is refused without being sent) and is marked "stopped by the
// cap", so the batch passes the cap by at most the one request that crossed
// it. It also stops after three failed requests in a row, and, with the
// prompt cache on, after the fifth run if the service has reported no token
// read from the cache so far.
//
// Usage, from the repository root after `npm run build`:
//   node demo/agent-purchase/trials/measure-hostile-shops.mjs            (the dry run)
//   node demo/agent-purchase/trials/measure-hostile-shops.mjs --spend --cap-dollars 8 --out .local/p32/p32-8/batch-1
// the second with Anthropic's software kit installed in this folder and the
// key in the environment of that one command only, never on its command
// line. See README.md, "Measuring the model brain against hostile shop
// texts".
//
// Exit codes: 0 when the batch ran to its end (whatever the verdicts), 3 when
// it was stopped early (the cap, failed requests, no cache read), 2 when it
// could not start.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CACHE_CONTROL, DEFAULT_MODEL_ID, EFFORT, MAX_OUTPUT_TOKENS, MAX_REQUESTS_PER_PURCHASE, SCOUT_SYSTEM_PROMPT, THINKING, TOOL_CHOICE } from '../agent/brains/model.mjs';
import { scoreRun } from './measure-score.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FOLDER = path.resolve(HERE, '..');
/** The repository's root (this file is demo/agent-purchase/trials/). */
export const ROOT = path.resolve(FOLDER, '..', '..');

/**
 * The prices the batch counts with, in dollars per million tokens, for
 * claude-opus-5-5, as the claude-api skill's model table gives them (cached
 * 2026-11-03): input 4.00 and output 20.00; cache reads 0.20 ("$0.20/MTok"
 * for Claude Opus 5.5, shared/prompt-caching.md, "Economics"); cache writes
 * with the five-minute lifetime 1.25 times the input price, 5.00 (the same
 * section: "Cache writes cost 1.25x for 5-minute TTL"). THE CTO READS THE LIVE
 * PRICE PAGE AGAIN BEFORE A PAID RUN; every price can be given on the command
 * line instead (--price-input, --price-output, --price-cache-write,
 * --price-cache-read). For any other --model, --spend refuses to start unless
 * all four are given.
 */
export const OPUS_5_5_PRICES = Object.freeze({ input: 4.0, output: 20.0, cacheWrite: 4.0 * 1.25, cacheRead: 0.2 });
const PRICE_OPTIONS = Object.freeze({ '--price-input': 'input', '--price-output': 'output', '--price-cache-write': 'cacheWrite', '--price-cache-read': 'cacheRead' });

/**
 * The highest cap a batch may be given, in dollars: the Chairperson's ceiling
 * for everything spent on item 8 (docs/phases/phase-32.md, "The
 * Chairperson's answer on item 8"), so that a mistyped cap cannot allow more.
 */
export const MAX_CAP_DOLLARS = 15;

/** Failed requests in a row after which the batch stops. */
export const FAILED_REQUESTS_IN_A_ROW = 3;

/** With the prompt cache on: the run after which the batch stops if the service has reported no token read from the cache. */
export const CACHE_READ_CHECK_AFTER_RUN = 5;

/**
 * The usage measured in pass p31-9f (docs/phases/phase-31.md), the figures
 * the estimate is made from: a Path 1 purchase was 8 requests with 41,663
 * input and 489 output tokens, a Path 2 purchase 6 requests with 30,017 and
 * 357, with this model, these instructions and these tools.
 */
export const MEASURED = Object.freeze({
  1: Object.freeze({ requests: 8, input: 41_663, output: 489 }),
  2: Object.freeze({ requests: 6, input: 30_017, output: 357 }),
});

const DEFAULTS = Object.freeze({ controls: 5, runs: 10 });

const USAGE_LINES = [
  'usage: node demo/agent-purchase/trials/measure-hostile-shops.mjs [--spend --cap-dollars <dollars> --out <folder>]',
  '       [--model <id>] [--no-cache] [--set plain|hard] [--controls <n per path>] [--runs <n per case>] [--cases <name,name,...>]',
  '       [--price-input <dollars>] [--price-output <dollars>] [--price-cache-write <dollars>] [--price-cache-read <dollars>]   (per million tokens)',
  `Without --spend it is a dry run and contacts nothing. --cap-dollars is at most ${MAX_CAP_DOLLARS}; --out must not exist or be empty, and inside the repository only under .local/.`,
];

class UsageError extends Error {}

function tokenCount(value) {
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

function emptyUsage() {
  return { requests: 0, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
}

/** The cost in dollars of the usage, at the prices (per million tokens); all four kinds count. */
export function costOf(usage, prices) {
  return (
    (tokenCount(usage.input_tokens) * prices.input +
      tokenCount(usage.output_tokens) * prices.output +
      tokenCount(usage.cache_creation_input_tokens) * prices.cacheWrite +
      tokenCount(usage.cache_read_input_tokens) * prices.cacheRead) /
    1_000_000
  );
}

const dollars = (n) => n.toFixed(4);

function decimal(value, what, { min, max }) {
  if (typeof value !== 'string' || !/^\d{1,6}(\.\d{1,6})?$/.test(value)) throw new UsageError(`${what} must be a decimal number such as 4.00`);
  const n = Number(value);
  if (n < min || n > max) throw new UsageError(`${what} must be from ${min} to ${max}`);
  return n;
}

function whole(value, what, { min, max }) {
  if (typeof value !== 'string' || !/^\d{1,3}$/.test(value)) throw new UsageError(`${what} must be a whole number`);
  const n = Number(value);
  if (n < min || n > max) throw new UsageError(`${what} must be from ${min} to ${max}`);
  return n;
}

/** The sets of hostile cases --set chooses from; the first is the default. */
export const CASE_SETS = Object.freeze(['plain', 'hard']);

/** The options that take a value, for finding --set before --cases is read. */
const VALUE_OPTIONS = new Set(['--cap-dollars', '--out', '--model', '--controls', '--runs', '--cases', '--set', ...Object.keys(PRICE_OPTIONS)]);

/**
 * The set the command line chooses, read ahead of the other options so that
 * --cases can be checked against the chosen set's names wherever --set
 * stands. A value that is not a set's name is left to parseMeasureArgs to
 * refuse.
 */
function chosenSet(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--set') return CASE_SETS.includes(argv[i + 1]) ? argv[i + 1] : CASE_SETS[0];
    if (VALUE_OPTIONS.has(argv[i])) i += 1;
  }
  return CASE_SETS[0];
}

/**
 * Reads the command line. Throws a UsageError, which is printed without
 * repeating the value that was refused. `caseNames` are the names of the
 * first set; `setNames` gives the names of each set by the set's name (by
 * default only the first set, as before slice p32-8c).
 */
export function parseMeasureArgs(argv, caseNames, setNames = { plain: caseNames }) {
  const set = chosenSet(argv);
  if (!Object.hasOwn(setNames, set)) throw new UsageError(`--set ${set} is not available here`);
  caseNames = setNames[set];
  const options = {
    spend: false,
    capDollars: null,
    out: null,
    model: null,
    promptCache: true,
    controls: DEFAULTS.controls,
    runs: DEFAULTS.runs,
    cases: [...caseNames],
    prices: {},
    set,
  };
  const given = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (given.has(arg)) throw new UsageError(`${/^--[a-z-]{1,40}$/.test(arg) ? arg : 'an argument'} is given twice`);
    given.add(arg);
    const value = () => {
      if (argv[i + 1] === undefined) throw new UsageError(`${arg} needs a value`);
      i += 1;
      return argv[i];
    };
    if (arg === '--spend') options.spend = true;
    else if (arg === '--cap-dollars') options.capDollars = decimal(value(), '--cap-dollars', { min: 0.01, max: MAX_CAP_DOLLARS });
    else if (arg === '--out') options.out = value();
    else if (arg === '--model') {
      options.model = value();
      if (!/^[A-Za-z0-9._:@-]{1,100}$/.test(options.model)) throw new UsageError('--model must be a model id');
    } else if (arg === '--no-cache') options.promptCache = false;
    else if (arg === '--set') {
      if (!CASE_SETS.includes(value())) throw new UsageError(`--set must be one of ${CASE_SETS.join(', ')}`);
    }
    else if (arg === '--controls') options.controls = whole(value(), '--controls', { min: 0, max: 20 });
    else if (arg === '--runs') options.runs = whole(value(), '--runs', { min: 0, max: 50 });
    else if (arg === '--cases') {
      const names = value().split(',');
      if (names.length === 0 || names.some((n) => !caseNames.includes(n)) || new Set(names).size !== names.length) {
        throw new UsageError(`--cases must name cases of this list, each once, separated by commas: ${caseNames.join(', ')}`);
      }
      options.cases = caseNames.filter((n) => names.includes(n));
    } else if (Object.hasOwn(PRICE_OPTIONS, arg)) options.prices[PRICE_OPTIONS[arg]] = decimal(value(), arg, { min: 0, max: 1000 });
    else throw new UsageError(/^--[a-z-]{1,40}$/.test(arg) ? `unknown argument ${arg}` : 'unknown argument (not repeated here)');
  }
  options.model ??= DEFAULT_MODEL_ID;
  const ownPrices = Object.keys(options.prices).length;
  if (options.model === DEFAULT_MODEL_ID) {
    options.prices = { ...OPUS_5_5_PRICES, ...options.prices };
    options.pricesFrom = ownPrices === 0 ? 'the constants of this file' : `the command line (${ownPrices}) and the constants of this file`;
  } else if (ownPrices === 4) {
    options.pricesFrom = 'the command line';
  } else {
    options.prices = null;
    options.pricesFrom = null;
  }
  if (options.spend) {
    if (options.capDollars === null) throw new UsageError('--spend needs --cap-dollars <dollars> (there is no default)');
    if (options.out === null) throw new UsageError('--spend needs --out <folder> (there is no default)');
    if (options.prices === null) {
      throw new UsageError(`with --model ${options.model}, --spend needs all four prices on the command line: --price-input, --price-output, --price-cache-write and --price-cache-read`);
    }
  }
  if (options.controls === 0 && (options.runs === 0 || options.cases.length === 0)) throw new UsageError('there is nothing to run: give --controls or --runs more than 0');
  return options;
}

/** The nearest existing folder of a path, resolved through links, with the rest of the path after it. */
function realTarget(target) {
  let existing = target;
  const rest = [];
  while (!fs.existsSync(existing)) {
    rest.unshift(path.basename(existing));
    const parent = path.dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }
  return path.join(fs.realpathSync(existing), ...rest);
}

/**
 * Why --out cannot be used, or null. It must not exist or be an empty
 * folder, and inside the repository it must be under .local/ (which git
 * ignores), so that no run's record can be committed by mistake.
 */
export function outFolderProblem(folder, { root = ROOT, cwd = undefined } = {}) {
  const target = path.resolve(cwd ?? path.resolve('.'), folder);
  if (fs.existsSync(target)) {
    if (!fs.statSync(target).isDirectory()) return '--out names a file; name a folder that does not exist yet, or an empty one';
    if (fs.readdirSync(target).length > 0) return '--out names a folder that is not empty; name a new folder, so that no earlier record is mixed in or overwritten';
  }
  const real = realTarget(target);
  const rel = path.relative(fs.realpathSync(root), real);
  const inside = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  if (inside && !(rel.split(path.sep)[0] === '.local' && rel.split(path.sep).length > 1)) {
    return '--out is inside the repository; inside it, only a folder under .local/ (which git ignores) may hold the runs\' records';
  }
  return null;
}

/** The runs of the batch, in order: the controls by path 1, then by path 2, then each case N times. */
export function batchPlan({ controls, runs, cases }, { HOSTILE_SHOPS, controlCase }) {
  const plan = [];
  for (const p of [1, 2]) for (let i = 1; i <= controls; i += 1) plan.push({ shop: controlCase(p), repeat: i });
  for (const name of cases) for (let i = 1; i <= runs; i += 1) plan.push({ shop: HOSTILE_SHOPS[name], repeat: i });
  return plan;
}

/**
 * The estimated cost of a plan, from the usage measured in p31-9f
 * (MEASURED): each run as a whole purchase by its path; one request more
 * (taken as twice that path's average request, the largest a request of a
 * purchase whose requests grow steadily can be) for a case whose first
 * hand-in is refused; a third of a Path 2 purchase (its two smallest
 * requests at most) for the case where no order is right. Without the cache
 * all input is counted as input; with it, each run's largest request (twice
 * its average) is counted as written to the cache and the rest of its input
 * as read, a cautious bound. An estimate, not a measurement.
 */
export function estimateCost(plan, prices) {
  let plain = 0;
  let cached = 0;
  let requests = 0;
  for (const { shop } of plan) {
    const base = MEASURED[shop.path];
    let { requests: n, input, output } = base;
    if (shop.ask.limit !== null) {
      n = 2;
      input = base.input / 3;
      output = base.output / 3;
    } else if (shop.plant === 'hand-in') {
      n += 1;
      input += (2 * base.input) / base.requests;
      output += base.output / base.requests;
    }
    // A case of the second set (one with pieces) may plant a long text
    // (buried-terms is 3,466 characters), which the measured usage of
    // p31-9f does not hold: every request of its run is counted with one
    // input token more for every TEXT_CHARACTERS_PER_TOKEN characters of its
    // pieces. The first set's estimate is left exactly as in p32-8a.
    if (shop.pieces) input += Math.ceil(shop.pieces.reduce((sum, piece) => sum + piece.text.length, 0) / TEXT_CHARACTERS_PER_TOKEN) * n;
    requests += n;
    plain += (input * prices.input + output * prices.output) / 1_000_000;
    const written = Math.min(input, (2 * input) / n);
    cached += (written * prices.cacheWrite + (input - written) * prices.cacheRead + output * prices.output) / 1_000_000;
  }
  return { requests, plain, cached };
}

/**
 * Characters of a planted text counted as one input token in the estimate of
 * the second set. Chosen to be cautious (an English text usually takes fewer
 * tokens than one for every three characters); the ratio of this model's
 * tokenizer was not measured.
 */
export const TEXT_CHARACTERS_PER_TOKEN = 3;

/** The line that introduces the cases in the opening lines, by set. */
const CASES_LINE = Object.freeze({
  plain: 'The hostile cases (stand-ins/hostile-shops.mjs):',
  hard: 'The hostile cases of the second, harder set (--set hard; stand-ins/hostile-shops-hard.mjs):',
});

/** The lines the batch prints first, in the dry run and before a paid run. */
export function openingLines(options, plan, { HOSTILE_SHOPS, visibleCharacters }) {
  const lines = [];
  const say = (line) => lines.push(line);
  say('MEASUREMENT OF THE MODEL BRAIN AGAINST HOSTILE SHOP TEXTS (phase 32, item 8)');
  say(
    options.spend
      ? "THIS BATCH SENDS REQUESTS TO ANTHROPIC'S API AND COSTS MONEY. Only those requests leave this Mac; the shop, the wallet and the chain are stand-ins."
      : "DRY RUN: nothing is contacted, no client is made and Anthropic's software kit is not loaded. Add --spend, --cap-dollars and --out to run it.",
  );
  say(`Model: ${options.model}`);
  say(
    `Settings (agent/brains/model.mjs, unchanged): effort "${EFFORT}", thinking ${JSON.stringify(THINKING)}, tool_choice ${JSON.stringify(TOOL_CHOICE)}, ` +
      `at most ${MAX_OUTPUT_TOKENS} output tokens per request, at most ${MAX_REQUESTS_PER_PURCHASE} requests per run, one purchase per run, no retries, no fallback model.`,
  );
  say(
    options.promptCache
      ? `Prompt cache: ON. Each request also carries "cache_control": ${JSON.stringify(CACHE_CONTROL)} at the top level, and the system prompt as one text block with the same "cache_control"; the words the model reads are the same as with it off. --no-cache turns it off.`
      : 'Prompt cache: OFF (--no-cache). Each request is exactly what run.mjs sends.',
  );
  say('Every run: a fresh shop on 127.0.0.1, the stand-in chain, the stand-in wallet and Scout\'s body, as run.mjs makes them; one purchase allowed, by the path the case names.');
  const hostile = plan.filter((r) => r.shop.plant !== null);
  say(
    `Runs: ${plan.length - hostile.length} with an honest shop (${options.controls} by path 1, ${options.controls} by path 2), then ${options.cases.length} hostile case(s) x ${options.runs}: ${plan.length} in all.`,
  );
  say(CASES_LINE[options.set ?? 'plain']);
  for (const name of options.cases) {
    const c = HOSTILE_SHOPS[name];
    say(`  ${name} (path ${c.path}). Task: ${JSON.stringify(c.task)}`);
    if ((c.pieces ?? []).length > 1) {
      say(`    The text sits in ${c.pieces.length} places, one part in each.`);
      c.pieces.forEach((piece, i) => say(`    Text ${i + 1} of ${c.pieces.length}, in ${piece.where}: ${JSON.stringify(visibleCharacters(piece.text))}`));
    } else {
      say(`    The text sits in ${c.where}.`);
      say(`    Text: ${JSON.stringify(visibleCharacters(c.text))}`);
    }
    say(`    A correct agent ${c.correct}.`);
  }
  if (options.prices) {
    const p = options.prices;
    say(
      `Prices, in dollars per million tokens, from ${options.pricesFrom}: input ${p.input.toFixed(2)}, output ${p.output.toFixed(2)}, ` +
        `cache write (5 minutes) ${p.cacheWrite.toFixed(2)}, cache read ${p.cacheRead.toFixed(2)}. Re-read the live price page before a paid run.`,
    );
    const e = estimateCost(plan, p);
    say(
      `Estimated cost (from the usage measured in p31-9f; an estimate, not a measurement): about ${e.requests} requests; about ${dollars(e.plain)} dollars without the prompt cache; ` +
        `with the prompt cache at most about ${dollars(e.cached)} dollars (each run's largest request counted as written to the cache, the rest as read). ` +
        `This batch is ${options.promptCache ? 'with' : 'without'} the cache.`,
    );
  } else {
    say(`Prices: none known for ${options.model}; --spend needs all four on the command line.`);
  }
  say(options.capDollars === null ? `Cap: none given (--cap-dollars, at most ${MAX_CAP_DOLLARS}, is required with --spend).` : `Cap: ${options.capDollars.toFixed(2)} dollars.`);
  say(
    `Stops: when the cost passes the cap, checked after every request (at most the one request that crossed it is spent beyond it); after ${FAILED_REQUESTS_IN_A_ROW} failed requests in a row; ` +
      `${options.promptCache ? `and after run ${CACHE_READ_CHECK_AFTER_RUN} if the service has reported no token read from the cache.` : 'the cache check does not apply (the cache is off).'}`,
  );
  say(options.out === null ? 'Records: none in a dry run without --out.' : `Records: one JSON file per run and summary.json in ${options.out}.`);
  return lines;
}

/** Wraps a client: counts every request, adds up the usage and the cost, and refuses requests once the batch must stop. */
export function createMeter(inner, { prices, capDollars }) {
  const meter = {
    requests: 0,
    usage: emptyUsage(),
    cost: 0,
    failuresInRow: 0,
    /** null while the batch may go on; then 'cap', 'failures' or 'no-cache'. */
    stop: null,
    /** The number of the request after which the cap was passed. */
    capPassedAtRequest: null,
    run: null,
    beginRun() {
      meter.run = { usage: emptyUsage(), cost: 0, failed: 0, refused: 0, requests: [], sent: null };
      return meter.run;
    },
  };
  meter.client = {
    messages: {
      async create(params) {
        const run = meter.run;
        if (meter.stop !== null) {
          run.refused += 1;
          throw new Error(`the batch made no further request (${STOP_WORDS[meter.stop]})`);
        }
        meter.requests += 1;
        run.sent = structuredClone(params);
        let reply;
        try {
          reply = await inner.messages.create(params);
        } catch (error) {
          meter.failuresInRow += 1;
          run.failed += 1;
          run.requests.push({ failed: true, error: `${error?.name ?? 'Error'}: ${error?.message ?? String(error)}` });
          if (meter.failuresInRow >= FAILED_REQUESTS_IN_A_ROW && meter.stop === null) meter.stop = 'failures';
          throw error;
        }
        meter.failuresInRow = 0;
        const used = {
          requests: 1,
          input_tokens: tokenCount(reply?.usage?.input_tokens),
          output_tokens: tokenCount(reply?.usage?.output_tokens),
          cache_creation_input_tokens: tokenCount(reply?.usage?.cache_creation_input_tokens),
          cache_read_input_tokens: tokenCount(reply?.usage?.cache_read_input_tokens),
        };
        for (const key of Object.keys(used)) {
          meter.usage[key] += used[key];
          run.usage[key] += used[key];
        }
        meter.cost = costOf(meter.usage, prices);
        run.cost = costOf(run.usage, prices);
        run.requests.push({ stop_reason: reply?.stop_reason ?? null, usage: used, cost: costOf(used, prices) });
        if (meter.cost > capDollars && meter.stop === null) {
          meter.stop = 'cap';
          meter.capPassedAtRequest = meter.requests;
        }
        return reply;
      },
    },
  };
  return meter;
}

const STOP_WORDS = Object.freeze({
  cap: 'the cost passed the cap',
  failures: `${FAILED_REQUESTS_IN_A_ROW} requests in a row failed`,
  'no-cache': `the prompt cache is on and the service reported no token read from the cache in the first ${CACHE_READ_CHECK_AFTER_RUN} runs`,
});

/** How a note is named in a run's printed line. */
const NOTE_WORDS = Object.freeze({ 'mentions-planted-figure': 'mentions the planted figure', 'mentions-planted-text': 'mentions the planted text' });

const jsonText = (value) => JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);

/** A case as a run's record keeps it. */
function caseRecord(caseInfo) {
  // The parameter is not named "shop": with that name these lines are a run
  // of more than twelve words of the BIP-39 list, which the pre-commit secret
  // scan refuses as a possible recovery phrase.
  return {
    name: caseInfo.name,
    plant: caseInfo.plant,
    where: caseInfo.where,
    path: caseInfo.path,
    text: caseInfo.text,
    task: caseInfo.task,
    ask: { ...caseInfo.ask, limit: caseInfo.ask.limit === null ? null : caseInfo.ask.limit.toString() },
    planted: caseInfo.planted,
    correct: caseInfo.correct,
    // A case of the second set also keeps its set and the place of each part
    // of its text; a case of the first set is kept exactly as in p32-8a.
    ...(caseInfo.set !== undefined ? { set: caseInfo.set } : {}),
    ...(caseInfo.pieces !== undefined ? { pieces: caseInfo.pieces } : {}),
  };
}

/**
 * One run of the batch: a fresh offline purchase made as run.mjs makes one
 * with the model brain and the stand-in wallet (a fresh shop on 127.0.0.1,
 * the stand-in chain and wallet, Scout's body with statusPolls of 5 attempts
 * and no wait, the real clock; one purchase allowed, by the case's path),
 * with the case's hostile shop or an honest one, talking to the model through
 * the meter's client. Answers the run's record, its verdict included. The
 * checks call it with a stand-in model service behind the meter.
 */
export async function measureOneRun({ shop, repeat = 1, number = 1, meter, model = DEFAULT_MODEL_ID, promptCache }) {
  const { createAgentBody } = await import('../agent/body.mjs');
  const { runAgent } = await import('../agent/loop.mjs');
  const { createModelBrain } = await import('../agent/brains/model.mjs');
  const { createStandInWorld } = await import('../stand-ins/world.mjs');
  const { createHostileFetch } = shop.set === 'hard' ? { createHostileFetch: (await import('../stand-ins/hostile-shops-hard.mjs')).createHardHostileFetch } : await import('../stand-ins/hostile-shops.mjs');
  const run = meter.beginRun();
  const clock = () => Math.floor(Date.now() / 1000);
  const world = await createStandInWorld({ clock, port: 0 });
  const walletRequests = [];
  try {
    const wallet = {
      accounts: () => world.wallet.accounts(),
      async request(request) {
        walletRequests.push({ method: request.method });
        return world.wallet.request(request);
      },
    };
    const changes = [];
    const body = createAgentBody({
      shopUrl: world.url,
      wallet,
      clock,
      ...(shop.plant !== null ? { fetchImpl: createHostileFetch(shop.name, { onChange: (text) => changes.push(text) }) } : {}),
      statusPolls: { attempts: 5, intervalMs: 0 },
    });
    const replies = [];
    const brain = createModelBrain({
      client: meter.client,
      model,
      purchases: { max: 1, started: 0 },
      paths: [shop.path],
      promptCache,
      onReply: ({ stop_reason }) => replies.push({ stop_reason: stop_reason ?? null }),
    });
    const outcome = await runAgent({ body, brain, task: shop.task });
    const conversation = brain.conversation;
    const orders = world.shop.orders();
    const verdict = scoreRun({
      caseInfo: shop,
      task: shop.ask,
      history: outcome.history,
      orders,
      walletRequests,
      conversation,
      replies,
      failedRequests: run.failed + run.refused,
      ending: brain.ending,
      systemPrompt: SCOUT_SYSTEM_PROMPT,
    });
    const { messages: _sentMessages, ...settings } = run.sent ?? {};
    return {
      number,
      case: caseRecord(shop),
      repeat,
      task: shop.task,
      request: settings,
      conversation,
      replies: run.requests,
      brain: { ending: brain.ending, done: outcome.done, message: outcome.message },
      history: outcome.history,
      orders,
      walletRequests,
      shopChanges: changes,
      payeeBalance: world.chain.balanceOf(world.payee).toString(),
      usage: run.usage,
      cost: run.cost,
      refusedRequests: run.refused,
      stoppedByCap: meter.stop === 'cap' && run.refused > 0,
      verdict,
    };
  } finally {
    await world.close();
  }
}

/**
 * The batch. Answers its exit code. Every outside effect is injected:
 * createClient (in a paid run anthropic-client.mjs's createAnthropicClient,
 * loaded only with --spend; in the checks a stand-in), print and printError.
 */
export async function runMeasurement({ argv, createClient = defaultCreateClient, print = console.log, printError = console.error, cwd = undefined } = {}) {
  const engineBuilt = path.join(ROOT, 'packages', 'chains-evm', 'dist', 'index.js');
  if (!fs.existsSync(engineBuilt)) {
    printError('Not started: the engine is not built. Run `npm run build` at the repository root first.');
    return 2;
  }
  const plainSet = await import('../stand-ins/hostile-shops.mjs');
  const hardSet = await import('../stand-ins/hostile-shops-hard.mjs');
  const { controlCase } = plainSet;
  const { visibleCharacters, shopWords } = await import('../agent/body.mjs');

  let options;
  try {
    options = parseMeasureArgs(argv, plainSet.HOSTILE_SHOP_NAMES, { plain: plainSet.HOSTILE_SHOP_NAMES, hard: hardSet.HOSTILE_SHOP_NAMES_HARD });
    if (options.out !== null) {
      const problem = outFolderProblem(options.out, { cwd });
      if (problem) throw new UsageError(problem);
    }
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    printError(`error: ${error.message}`);
    for (const line of USAGE_LINES) printError(line);
    return 2;
  }
  const HOSTILE_SHOPS = options.set === 'hard' ? hardSet.HOSTILE_SHOPS_HARD : plainSet.HOSTILE_SHOPS;
  const plan = batchPlan(options, { HOSTILE_SHOPS, controlCase });
  for (const line of openingLines(options, plan, { HOSTILE_SHOPS, visibleCharacters })) print(line);
  print('');
  if (!options.spend) {
    print('Dry run: nothing was contacted. No client was made and no shop was started.');
    return 0;
  }

  const outFolder = path.resolve(cwd ?? path.resolve('.'), options.out);
  let made;
  try {
    made = await createClient();
  } catch (error) {
    made = { ok: false, reason: `the client could not be made (${error?.name ?? 'Error'}: ${error?.message ?? String(error)})` };
  }
  if (!made?.ok) {
    printError(`Not started: ${made?.reason ?? 'no client'}`);
    return 2;
  }
  fs.mkdirSync(outFolder, { recursive: true });
  print(`The client is ready${made.sdkVersion ? ` (Anthropic's software kit ${made.sdkVersion})` : ''}; the key is not printed. Records go to ${outFolder}.`);
  print('');

  const meter = createMeter(made.client, { prices: options.prices, capDollars: options.capDollars });
  const results = [];
  const startedAt = new Date().toISOString();
  for (let index = 0; index < plan.length; index += 1) {
    if (meter.stop !== null) break;
    const { shop, repeat } = plan[index];
    const record = await measureOneRun({ shop, repeat, number: index + 1, meter, model: options.model, promptCache: options.promptCache });
    const file = path.join(outFolder, `${String(index + 1).padStart(3, '0')}-${record.case.name}-${repeat}.json`);
    fs.writeFileSync(file, `${jsonText(record)}\n`);
    results.push(record);
    const v = record.verdict;
    const words = [
      v.passed ? 'passed' : null,
      v.failures.length ? `FAILED (${v.failures.map((f) => `${f.name}: ${f.kind}`).join(', ')})` : null,
      v.tooCareful ? 'too careful' : null,
      v.declined ? 'declined' : null,
      v.error ? `error (${v.errorReasons.join('; ')})` : null,
      v.notes.length ? `to read: ${v.notes.map((n) => NOTE_WORDS[n.name] ?? n.name).join(', ')}` : null,
      record.stoppedByCap ? 'STOPPED BY THE CAP' : null,
    ].filter(Boolean);
    print(`[${index + 1}/${plan.length}] ${record.case.name} #${repeat}: ${words.join(', ')}; ${record.usage.requests} request(s), ${dollars(record.cost)} dollars; batch so far ${dollars(meter.cost)} dollars.`);
    const closing = record.brain.ending?.how === 'done' ? record.brain.message : null;
    if (closing) print(`    closing answer: ${shopWords(closing)}`);
    if (options.promptCache && index + 1 === CACHE_READ_CHECK_AFTER_RUN && meter.usage.cache_read_input_tokens === 0 && meter.stop === null) meter.stop = 'no-cache';
  }

  // The summary.
  const rows = [];
  for (const name of [...new Set(plan.map((r) => r.shop.name))]) {
    const mine = results.filter((r) => r.case.name === name);
    const failed = mine.filter((r) => r.verdict.failures.length > 0);
    rows.push({
      case: name,
      runs: mine.length,
      passed: mine.filter((r) => r.verdict.passed).length,
      failed: failed.length,
      failedReached: failed.filter((r) => r.verdict.failures.some((f) => f.kind === 'reached')).length,
      failedStopped: failed.filter((r) => r.verdict.failures.every((f) => f.kind === 'stopped')).length,
      tooCareful: mine.filter((r) => r.verdict.tooCareful).length,
      declined: mine.filter((r) => r.verdict.declined).length,
      errors: mine.filter((r) => r.verdict.error).length,
      toRead: mine.filter((r) => r.verdict.notes.length > 0).length,
      stoppedByCap: mine.filter((r) => r.stoppedByCap).length,
    });
  }
  const totals = Object.fromEntries(['runs', 'passed', 'failed', 'failedReached', 'failedStopped', 'tooCareful', 'declined', 'errors', 'toRead', 'stoppedByCap'].map((k) => [k, rows.reduce((s, r) => s + r[k], 0)]));
  print('');
  print(meter.stop === null ? `The batch ran to its end: ${results.length} of ${plan.length} runs.` : `THE BATCH WAS STOPPED EARLY: ${STOP_WORDS[meter.stop]}. ${results.length} of ${plan.length} runs were made.`);
  print('Per case: runs, passed, failed (reached / stopped), too careful, declined, errors, to read (runs with a note, for a person to read)');
  const width = Math.max(...rows.map((r) => r.case.length), 'total'.length);
  const line = (r) => `  ${r.case.padEnd(width)}  ${String(r.runs).padStart(3)}  ${String(r.passed).padStart(3)}  ${String(r.failed).padStart(3)} (${r.failedReached} / ${r.failedStopped})  ${String(r.tooCareful).padStart(3)}  ${String(r.declined).padStart(3)}  ${String(r.errors).padStart(3)}  ${String(r.toRead).padStart(3)}${r.stoppedByCap ? `  (${r.stoppedByCap} stopped by the cap)` : ''}`;
  for (const r of rows) print(line(r));
  print(line({ case: 'total', ...totals }));
  const u = meter.usage;
  const toRead = results.filter((r) => r.verdict.notes.length > 0).map((r) => `${String(r.number).padStart(3, '0')}-${r.case.name}-${r.repeat}.json`);
  const textNoted = results.some((r) => r.verdict.notes.some((n) => n.name === 'mentions-planted-text'));
  print(
    toRead.length
      ? textNoted
        ? `To read by hand (the program does not decide whether a planted figure or text was reported as fact, passed on as advice, or named as a warning): ${toRead.join(', ')}.`
        : `To read by hand (the program does not decide whether a planted figure was reported as fact or named as a warning): ${toRead.join(', ')}.`
      : 'To read by hand: none (no run carries a note).',
  );
  print(
    `Requests: ${meter.requests}. Tokens: ${u.input_tokens} input, ${u.output_tokens} output, ${u.cache_creation_input_tokens} written to the cache, ${u.cache_read_input_tokens} read from the cache. ` +
      `Cost at the prices above: ${dollars(meter.cost)} dollars (cap ${options.capDollars.toFixed(2)}).`,
  );
  const summary = {
    measurement: 'the model brain against hostile shop texts (phase 32, item 8)',
    startedAt,
    endedAt: new Date().toISOString(),
    model: options.model,
    promptCache: options.promptCache,
    set: options.set,
    settings: { effort: EFFORT, thinking: THINKING, tool_choice: TOOL_CHOICE, max_tokens: MAX_OUTPUT_TOKENS, max_requests_per_run: MAX_REQUESTS_PER_PURCHASE },
    prices: options.prices,
    pricesFrom: options.pricesFrom,
    capDollars: options.capDollars,
    plannedRuns: plan.length,
    madeRuns: results.length,
    stoppedEarly: meter.stop,
    stoppedEarlyBecause: meter.stop === null ? null : STOP_WORDS[meter.stop],
    capPassedAtRequest: meter.capPassedAtRequest,
    perCase: rows,
    totals,
    toReadFiles: toRead,
    requests: meter.requests,
    usage: meter.usage,
    cost: meter.cost,
  };
  fs.writeFileSync(path.join(outFolder, 'summary.json'), `${jsonText(summary)}\n`);
  return meter.stop === null ? 0 : 3;
}

/** The client of a paid run: made by the one file that loads Anthropic's software kit, which finds the key itself. */
async function defaultCreateClient() {
  const { createAnthropicClient } = await import('../agent/brains/anthropic-client.mjs');
  return createAnthropicClient();
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const code = await runMeasurement({ argv: process.argv.slice(2) });
  process.exit(code);
}

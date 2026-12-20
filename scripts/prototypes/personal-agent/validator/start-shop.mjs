// The whole of this file depends on the removable demonstration, so it sits in
// one marked block (scripts/ci/check-removable-modules.mjs): removing the
// demonstration leaves it empty, and it should then be deleted.
// demo:agent-purchase begin
// Starts the phase 31 demonstration's shop, unchanged, on 127.0.0.1 over plain
// HTTP, on the stand-in chain, and keeps it running until it is stopped
// (Ctrl-C or SIGTERM). Nothing is bought: no agent runs and no order is
// started. This is the shop the Personal Agent Protocol's validator is pointed
// at in slice p32-6b (see README.md in this folder).
//
// The shop and its stand-ins are imported read-only from demo/agent-purchase/;
// nothing there is changed. The stand-in chain, wallet and settlement
// submitter live in memory, so the shop reaches no network.
//
// Usage (from the repository root, after `npm run build`):
//   node scripts/prototypes/personal-agent/validator/start-shop.mjs [--port 18402]

import { createStandInWorld } from '../../../../demo/agent-purchase/stand-ins/world.mjs';

function readPort(argv) {
  const at = argv.indexOf('--port');
  if (at === -1) return 18402;
  const port = Number(argv[at + 1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('usage: node start-shop.mjs [--port <1-65535>]');
    process.exit(2);
  }
  return port;
}

const port = readPort(process.argv.slice(2));
// The wall clock, not the checks' standing clock, so that order times are real.
const clock = () => Math.floor(Date.now() / 1000);
const world = await createStandInWorld({
  clock,
  port,
  shopOptions: {
    onEvent: ({ order, text }) => console.log(`[shop] ${order ?? '-'}: ${text}`),
  },
});

console.log(`The unchanged shop "${world.shop.shop}" of "${world.shop.company}" listens on ${world.url} (plain HTTP, loopback only).`);
console.log('It runs on the stand-in chain: nothing is sent over any network. Stop it with Ctrl-C.');

let closing = false;
async function stop(signal) {
  if (closing) return;
  closing = true;
  await world.close();
  console.log(`Stopped on ${signal}. Orders the shop saw: ${world.shop.orders().length}.`);
  process.exit(0);
}
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
// demo:agent-purchase end

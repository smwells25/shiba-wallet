// Entirely OFFLINE: the Bridge's review steps in the one confirm layout, run
// in every scenario of the screen's flow table, and the first seven of the
// Bridge's mutants. The rules, the mutants and the screen are defined in
// confirm-layout-bridge.mjs, whose header says what the screen is held to;
// the run and the rules every screen shares are in confirm-layout-kit.mjs.
// The Bridge's other mutants are planted by check-confirm-layout-bridge-2.mjs,
// check-confirm-layout-bridge-3.mjs and check-confirm-layout-bridge-4.mjs, so
// that no suite runs the slow flow table more than eight times.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-confirm-layout-bridge.mjs
//
// Commands: --mutant <id> runs every rule with that one mutant planted;
// --list-mutants prints each mutant's id, its suite and the rules it must
// break.

import { runLayoutSuite } from './confirm-layout-kit.mjs';
import { BRIDGE_LAYOUT } from './confirm-layout-bridge.mjs';

await runLayoutSuite(BRIDGE_LAYOUT, 'check-confirm-layout-bridge.mjs');

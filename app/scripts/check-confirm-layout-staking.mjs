// Entirely OFFLINE: Staking's review steps in the one confirm layout, run
// in every scenario of the screen's flow table. The rules, the mutants and
// the screen are defined in confirm-layout-staking.mjs, whose header says what
// the screen is held to; the run and the rules every screen shares are in
// confirm-layout-kit.mjs.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-confirm-layout-staking.mjs
//
// Commands: --mutant <id> runs every rule with that one mutant planted;
// --list-mutants prints each mutant's id, its suite and the rules it must
// break.

import { runLayoutSuite } from './confirm-layout-kit.mjs';
import { STAKING_LAYOUT } from './confirm-layout-staking.mjs';

await runLayoutSuite(STAKING_LAYOUT, 'check-confirm-layout-staking.mjs');

// Entirely OFFLINE: the twenty-second to the twenty-sixth of the Bridge's
// mutants of the one confirm layout (the layer 1 fees of an OP-stack sending
// network, a sponsored operation, the note of a smart account not deployed
// yet and a fee figure of other decimals), each planted and caught by the
// rules it names. The rules, the mutants and the screen are defined in
// confirm-layout-bridge.mjs; the rules themselves are run on the tree on disk
// by check-confirm-layout-bridge.mjs. The mutants are divided among four suites
// because each one runs the Bridge's flow table again.
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-confirm-layout-bridge-4.mjs
//
// Commands: --mutant <id> runs every rule with that one mutant planted;
// --list-mutants prints each mutant's id, its suite and the rules it must
// break.

import { runLayoutSuite } from './confirm-layout-kit.mjs';
import { BRIDGE_LAYOUT } from './confirm-layout-bridge.mjs';

await runLayoutSuite(BRIDGE_LAYOUT, 'check-confirm-layout-bridge-4.mjs');

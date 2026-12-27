// Localisation groundwork (phase 22 item 6, feature 91), entirely OFFLINE:
// the string tables (app/src/i18n/en.ts, the source of truth, and es.ts, the
// Spanish first draft), the one accessor (app/src/i18n/index.ts: t, tx,
// localize), the device-wide language choice through the storage seam
// (i18n/language-store.ts, i18n/app-language.ts), the locale-aware Activity
// times (i18n/format.ts), the readiness switchboard's text (i18n/
// readiness-text.ts) and the TESTNET banner (i18n/banner.ts).
//
// What it proves:
//  - every migrated id is in both tables, no id is unused, the placeholders
//    of the two languages match, and a missing Spanish entry falls back to
//    English (never to the id);
//  - BYTE IDENTITY: every English entry equals the text the app showed
//    before the migration — against scripts/fixtures/i18n-english-before.json
//    (the English as found in the checkout of commit c5baff6, where it stood),
//    against the constants the older suites pin (imported from the wallet
//    modules), and by rendering the old functions and the new ones side by
//    side (readiness rows for every phrase state, inbox, PIN messages, the
//    Activity times, the banner, the spoken links);
//  - the exact-amount strings are byte-identical in English and in Spanish
//    (no amount goes through the tables or Intl);
//  - source scans: every tx('…') literal and every <T>…</T> text is a table
//    entry, every <T> sits inside a <Text>, only the accessor reads the
//    tables;
//  - the stored language choice (strict parse, device scope, the same key
//    for a second wallet profile) and the controller (save first, then apply);
//  - mutants (rewritten copies of the i18n modules, and broken tables), each
//    shown caught.
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-i18n.mjs

import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

import * as I from '../src/i18n/index.ts';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';
import * as LS from '../src/i18n/language-store.ts';
import { createLanguageController } from '../src/i18n/app-language.ts';
import { decimalSeparatorsFor, localTimestampLabel } from '../src/i18n/format.ts';
import * as RT from '../src/i18n/readiness-text.ts';
import { testnetBannerText } from '../src/i18n/banner.ts';
import * as R from '../src/config/readiness.ts';
import { EVM_PROFILES, EVM_TEST_PROFILES } from '../src/config/evm-chain.ts';
import { STORE_KEYS, profileBoundStore, storeKeyScope } from '../src/wallet/store-keys.ts';
import { timestampLabel, directionLabel } from '../src/wallet/history.ts';
import * as inbox from '../src/wallet/inbox.ts';
import * as notif from '../src/wallet/notifications.ts';
import * as duress from '../src/wallet/duress.ts';
import * as lock from '../src/wallet/lock.ts';
import * as pin from '../src/wallet/pin.ts';
import * as sp from '../src/wallet/screen-protection.ts';
import * as ids from '../src/wallet/account-ids.ts';
import * as wo from '../src/wallet/watch-only.ts';
import { RECOVERED_NOT_DERIVABLE_NOTE } from '../src/wallet/recovery.ts';
import * as aa from '../src/wallet/aa.ts';
import { REBASING_TOKEN_NOTE } from '../src/wallet/tokens.ts';
import { COLD_SIGN_HOME_LINK, COLD_SIGN_LINK_HINT } from '../src/wallet/cold-signing.ts';
import * as as from '../src/wallet/activity-sentences.ts';
import { LOAD_MORE_RETRY_FOOTER } from '../src/wallet/history-controller.ts';
import { NOTE_PRIVACY_LINE } from '../src/wallet/notes.ts';
import { RECORDS_BACKUP_SECTION_TITLE } from '../src/wallet/records-backup.ts';
import * as rbk from '../src/wallet/records-backup.ts';
import * as sessionsMod from '../src/wallet/sessions.ts';
import * as subsMod from '../src/wallet/subscriptions.ts';
import * as recMod from '../src/wallet/recurring.ts';
import * as dcaMod from '../src/wallet/dca.ts';
import * as coldAa from '../src/wallet/cold-aa.ts';
import * as bcast from '../src/wallet/broadcast-outcome.ts';
import { SEND_RECIPIENT_NAMES_HINT, sendRecipientPlaceholder } from '../src/wallet/ens-names.ts';
import { AUTO_LOCK_CHOICES } from '../src/config/prefs.ts';
import { formatBalanceDisplay } from '../src/wallet/balances.ts';
import { activityRowSpokenLead, sendLinkHint, spokenLinkText } from '../src/a11y.ts';
// Phase 23 item 8 (the second pass): the modules whose sentences Settings,
// Send and Staking now show through the string table.
import * as cnets from '../src/wallet/custom-networks.ts';
import { INSECURE_ENDPOINT_MESSAGE } from '../src/config/endpoint-url.ts';
import * as passkeys from '../src/wallet/passkeys.ts';
import { MULTISIG_SETTINGS_BLURB } from '../src/wallet/multisig.ts';
import { SPENDING_HONESTY_SENTENCE, SPENDING_SETTINGS_HINT } from '../src/wallet/spending-policy.ts';
import { MINIMUM_FEE_REHEARSAL_HINT, MINIMUM_FEE_REHEARSAL_SWITCH_LABEL } from '../src/wallet/send.ts';
import * as ppc from '../src/wallet/phrase-protection-copy.ts';
import * as wcm from '../src/wallet/walletconnect.ts';
import * as pinm from '../src/wallet/pin.ts';
import * as ikeys from '../src/wallet/imported-keys.ts';
import { MULTISIG_ACCOUNTS_LIST_HINT } from '../src/wallet/multisig.ts';
// Phase 23 item 8 (the third pass): Bridge, Multisig and the rest of Home.
import * as BR from '../src/wallet/bridge.ts';
import * as MS from '../src/wallet/multisig.ts';
import { FOREIGN_DELEGATE_WARNING, delegationLabelSuffix } from '../src/wallet/delegation.ts';
import { MULTISIG_UNVERIFIED_NETWORK_NOTE } from '../src/config/evm-chain.ts';
import { tokenSendFeeSentence } from '../src/wallet/token-gas.ts';
// Phase 23 item 8 (the fifth pass): the Settings endpoint tag and its fallback note.
import * as EP from '../src/config/endpoint-probe.ts';
// Phase 23 item 8 (the fourth pass): the wallet modules whose own sentences now go through the table.
import * as TGM from '../src/wallet/token-gas.ts';
import * as STK from '../src/wallet/staking.ts';
import * as PCOST from '../src/wallet/pin-cost.ts';
import * as PNS from '../src/wallet/pin-native-scrypt.ts';
import * as EVMC from '../src/config/evm-chain.ts';
import { PHRASE_UNREADABLE_MESSAGE } from '../src/wallet/storage.ts';
// Phase 28 item 5 (the Spanish gaps of passes p27-emu1 and p27-emu2) and the p28-emu1 fixes.
import * as SPP from '../src/wallet/spending-policy.ts';
import * as SPLT from '../src/wallet/spl-tokens.ts';
import * as SIMM from '../src/wallet/simulation.ts';
import * as RISKM from '../src/wallet/risk.ts';
import * as ENSN from '../src/wallet/ens-names.ts';
import * as PTX from '../src/wallet/period-text.ts';
import * as BRM from '../src/wallet/bridge.ts';
// Pass p28-emu2: the account switcher's spoken label (wallet/accounts.ts) and the stand-in sentence (wallet/aa.ts).
import * as ACC from '../src/wallet/accounts.ts';
// Phase 29 item 5, slice p29-M: the wallet modules whose screen-only sentences now go through the table.
import * as M_REC from '../src/wallet/recovery.ts';
import * as M_INH from '../src/wallet/inheritance.ts';
import * as M_APR from '../src/wallet/approvals.ts';
import * as M_PA from '../src/wallet/price-alerts.ts';
import * as M_PRICES from '../src/wallet/prices.ts';
import * as M_PROOF from '../src/wallet/proof.ts';
import * as M_PK from '../src/wallet/passkeys.ts';
import * as M_CS from '../src/wallet/cold-signing.ts';
import * as M_CA from '../src/wallet/cold-aa.ts';
// Phase 29 item 5, slice p29-N: the modules whose screen-only sentences, constant maps and header titles now go
// through the table.
import * as P29N_DEL from '../src/wallet/delegation.ts';
import * as P29N_WC from '../src/wallet/walletconnect.ts';
// Phase 29 item 5, slice p29-P: the modules whose screen-only lines now go through the table (the others it touched
// are imported above: watch-only, price-alerts, prices, cold-signing, staking, subscriptions, dca, custom-networks,
// walletconnect and bridge), and the engine whose trust statements the Bridge screens show.
import * as P29P_PF from '../src/wallet/portfolio.ts';
import * as P29P_TOK from '../src/wallet/tokens.ts';
import * as P29P_BS from '../src/wallet/browser-sites.ts';
import * as P29P_ENGINE from '@shiba-wallet/chains-evm';
// Phase 29, slice p29-Q (the leftovers of the Spanish device pass p29-emu3): the Contacts scanner sentence (i18n/
// article.ts), the Risk overview's source lines (wallet/insights.ts), the NFT tile's spoken label (wallet/nfts.ts); the
// switcher's spoken multisig row is in wallet/multisig.ts, imported above as MS.
import * as P29Q_AR from '../src/i18n/article.ts';
import * as P29Q_INS from '../src/wallet/insights.ts';
import * as P29Q_NFT from '../src/wallet/nfts.ts';
import { memoryStore } from './harness.mjs';

// The golden cases below replay dates through config/dates.ts
// localDateLabel, which labels a timestamp in the LOCAL calendar by design, so
// the recorded English depends on the machine's time zone (timestamp 0 is
// 1969-12-31 in America/New_York and 1970-01-01 in UTC, where CI runs). The
// check therefore pins UTC before any date is formatted, and the fixture is
// recorded under TZ=UTC. Node re-reads the zone when process.env.TZ is
// assigned, and nothing imported above formats a date at import time; the
// pin check beside the golden check proves both.
process.env.TZ = 'UTC';

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
const SRC = join(APP, 'src');
const read = (rel) => readFileSync(join(APP, rel), 'utf8');
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g;
const placeholders = (s) => [...new Set([...s.matchAll(PLACEHOLDER)].map((m) => m[1]))].sort();
const isTemplate = (s) => placeholders(s).length > 0;
const EN_IDS = Object.keys(en);

// ---------------------------------------------------------------------------
console.log('check-i18n: the tables');
// ---------------------------------------------------------------------------
{
  const missing = EN_IDS.filter((id) => typeof es[id] !== 'string');
  check(`every one of the ${EN_IDS.length} migrated ids has a Spanish entry`, missing.length === 0, missing.join(', '));
  const extra = Object.keys(es).filter((id) => !(id in en));
  check('…and Spanish has no id English lacks', extra.length === 0, extra.join(', '));
  const mismatch = EN_IDS.filter((id) => typeof es[id] === 'string' && placeholders(en[id]).join() !== placeholders(es[id]).join());
  check('the placeholders of every Spanish entry are exactly the English ones', mismatch.length === 0, mismatch.join(', '));
  const empty = [...EN_IDS.filter((id) => !en[id].trim()), ...Object.keys(es).filter((id) => !es[id].trim())];
  check('no entry is empty', empty.length === 0, empty.join(', '));
  const seen = new Map();
  const dup = [];
  for (const id of EN_IDS) {
    if (isTemplate(en[id])) continue;
    if (seen.has(en[id])) dup.push(`${seen.get(en[id])} = ${id}`);
    seen.set(en[id], id);
  }
  check('every placeholder-free English text is one entry (the English → id map is exact)', dup.length === 0, dup.join('; '));
  // A Spanish text that is itself an English entry must translate to itself,
  // or localize() would translate an already translated string again.
  const unstable = Object.entries(es).filter(([id, v]) => seen.has(v) && seen.get(v) !== id && es[seen.get(v)] !== v).map(([id]) => id);
  check('a Spanish text equal to another English entry translates to itself (localize is a fixed point)', unstable.length === 0, unstable.join(', '));
  const idShape = EN_IDS.filter((id) => !/^[a-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$/.test(id));
  check('ids are stable dotted names ("area.what")', idShape.length === 0, idShape.join(', '));
}

// ---------------------------------------------------------------------------
console.log('check-i18n: the accessor');
// ---------------------------------------------------------------------------
{
  check('t() in English returns the table text for every placeholder-free id',
    EN_IDS.filter((id) => !isTemplate(en[id])).every((id) => I.t(id) === en[id]));
  check('t() fills {name} placeholders', I.t('home.token.send', { symbol: 'USDC' }) === 'Send USDC' && I.t('inbox.unread.many', { count: 7 }) === '7 unread entries.');
  check('a placeholder with no value is left as written (visible, never silently empty)', I.t('home.token.send') === 'Send {symbol}' && I.fill('a {x} b', { y: 1 }) === 'a {x} b');
  check('an extra parameter is ignored', I.t('receive.title.coin', { symbol: 'ETH', extra: 'x' }) === 'Receive ETH');
  check('English fallback: an id missing from the Spanish table gives the English text, never the id',
    I.translateFrom({ en, es: {} }, 'es', 'inbox.empty') === en['inbox.empty'] &&
      I.translateFrom({ en, es: {} }, 'es', 'home.token.send', { symbol: 'X' }) === 'Send X');
  check('…and Spanish is used where it exists', I.translateIn('es', 'inbox.empty') === es['inbox.empty'] && I.translateIn('es', 'home.token.send', { symbol: 'X' }) === 'Enviar X');
  check('localize: English is returned unchanged in English', I.localizeIn('en', 'Cancel') === 'Cancel');
  check('localize: an English entry becomes Spanish in Spanish', I.localizeIn('es', 'Cancel') === 'Cancelar' && I.localizeIn('es', inbox.INBOX_EMPTY) === es['inbox.empty']);
  check('localize: anything else is returned unchanged (an amount, an address, a name the user typed, an unmigrated sentence)',
    ['0.0002 test ETH', '0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F', 'Account 1', 'Savings', 'This is not a table entry.'].every((x) => I.localizeIn('es', x) === x));
  check('localize keeps a link or chip decoration and translates the rest ("Send ↗", "✓ Off", "Upgraded ✓")',
    I.localizeIn('es', 'Send ↗') === 'Enviar ↗' && I.localizeIn('es', '✓ Off') === '✓ Desactivado' && I.localizeIn('es', 'Upgraded ✓') === 'Mejorada ✓' &&
      I.localizeIn('es', 'Nonsense ↗') === 'Nonsense ↗');
  check('the device locale tag picks the language: any Spanish tag → es, anything else → en',
    ['es', 'es_ES', 'es-419', 'ES_mx', ' es-AR '].every((x) => I.languageForLocaleTag(x) === 'es') &&
      ['en_US', 'en', 'fr_FR', 'pt-BR', '', null, undefined, 'e'].every((x) => I.languageForLocaleTag(x) === 'en'));
  check('a choice resolves: system follows the device, en / es are fixed',
    I.resolveLanguage('system', 'es_ES') === 'es' && I.resolveLanguage('system', 'de') === 'en' && I.resolveLanguage('en', 'es_ES') === 'en' && I.resolveLanguage('es', null) === 'es');
  check('setActiveLanguage switches and notifies once; an unknown language is ignored', (() => {
    let n = 0;
    const off = I.subscribeLanguage(() => { n += 1; });
    I.setActiveLanguage('es');
    const a = I.activeLanguage() === 'es' && I.t('common.cancel') === 'Cancelar' && I.tx('Cancel') === 'Cancelar';
    I.setActiveLanguage('es');
    I.setActiveLanguage('fr');
    I.setActiveLanguage('en');
    off();
    I.setActiveLanguage('es');
    I.setActiveLanguage('en');
    return a && n === 2 && I.activeLanguage() === 'en';
  })());
}

// ---------------------------------------------------------------------------
console.log('check-i18n: byte identity with the English before the migration (fixture from commit c5baff6)');
// ---------------------------------------------------------------------------
const FIXTURE = JSON.parse(read('scripts/fixtures/i18n-english-before.json'));
/** Static parts of a template (the text between placeholders). */
const partsOf = (t) => t.split(/\{[A-Za-z][A-Za-z0-9]*\}/);
/** The fixture's window rule: the parts in order, the first a suffix and the last a prefix of the old pieces. */
function partsMatch(want, have) {
  const k = want.length;
  for (let i = 0; i + k <= have.length; i++) {
    let ok = true;
    for (let j = 0; j < k && ok; j++) {
      const w = want[j];
      const h = have[i + j];
      if (k === 1) ok = h.includes(w);
      else if (j === 0) ok = h.endsWith(w);
      else if (j === k - 1) ok = h.startsWith(w);
      else ok = h === w;
    }
    if (ok) return true;
  }
  return false;
}
function fixtureProblems(table, fixture) {
  const p = [];
  const sections = ['literal', 'template', 'composite'];
  const known = new Set([...sections.flatMap((s) => Object.keys(fixture[s])), ...fixture.new]);
  for (const id of Object.keys(table)) if (!known.has(id)) p.push(`${id}: not in the fixture (neither migrated nor new)`);
  for (const id of known) if (!(id in table)) p.push(`${id}: in the fixture, not in the table`);
  // A "changed" entry (reworded on purpose after the migration, with its
  // reason) is compared with its new text, and its "before" must still be the
  // record of the text at the base commit.
  const changed = fixture.changed ?? {};
  for (const [id, c] of Object.entries(changed)) {
    const rec = sections.map((s) => fixture[s][id]).find(Boolean);
    if (!rec) p.push(`${id}: changed, but not a migrated entry`);
    else if (rec.en !== c.before) p.push(`${id}: its "before" is not the text at the base commit`);
    if (typeof c.why !== 'string' || c.why.length < 20) p.push(`${id}: changed without a reason`);
  }
  for (const s of sections) {
    for (const [id, f] of Object.entries(fixture[s])) {
      const want = changed[id] ? changed[id].en : f.en;
      if (table[id] !== undefined && table[id] !== want) p.push(`${id}: ${JSON.stringify(table[id])} is not the English ${changed[id] ? 'recorded as changed' : 'before'}, ${JSON.stringify(want)}`);
      // A changed template's static parts are those of its recorded "before" text (the new English may add placeholders).
      if (s === 'template' && table[id] !== undefined && !partsMatch(partsOf(changed[id] ? changed[id].before : table[id]), f.old)) p.push(`${id}: its static parts are not the old ones`);
    }
  }
  return p;
}
// Phase 23 item 8 (the third pass): the spoken scan label of a co-signer's address field is new.
const THIRD_PASS_NEW = ['multisig.cosigner.scanLabel'];
// Phase 23 item 8 (the hygiene slice): the wallet's own period words (wallet/period-text.ts) are new.
const PERIOD_NEW = ['period.second', 'period.seconds', 'period.minute', 'period.minutes', 'period.hour', 'period.hours', 'period.day', 'period.days'];
// Pass p23-mint: the mint confirm's call line (two forms) and the one line for a receiving transaction that is this wallet's own mint or delivery.
const BRIDGE_MINT_NEW = ['bridge.record.receivingMintSent', 'bridge.record.receivingDeliverySent', 'bridge.mint.call', 'bridge.mint.callOne'];
// Pass p23-build: the wipe dialog's sentence naming the other records it deletes and what it keeps (finding 1),
// and the navigation bar's last style attempt in Settings → Developer (finding 3).
const BUILD_FIX_NEW = ['settings.wipe.records', 'settings.navBar.notYet', 'settings.navBar.applied', 'settings.navBar.unavailable', 'settings.navBar.failed'];
// Pass p23-navbar: the navigation bar's style set through the app's own module, by the platform API or the compat flag, and Android 7 left unchanged.
const NAVBAR_FIX_NEW = ['settings.navBar.appliedPlatform', 'settings.navBar.appliedCompat', 'settings.navBar.unsupported'];
// Pass p23-bridge-recheck: the CCTP route's measured attestation times (one and several) and the approval step's total note.
const BRIDGE_RECHECK_NEW = ['bridge.measuredAttestation.one', 'bridge.measuredAttestation.many', 'bridge.approve.totalNote'];
// Pass p23-bridge-recheck: the three CCTP sentences that said "about 17 minutes in the measured runs" now give the measured spread.
const CCTP_TIME_CHANGED = ['bridge.cctp.mintStep', 'bridge.cctp.burned', 'bridge.cctp.burnedBlock'];
// Phase 24 item 4 (the iOS second pass): the iOS forms of the two reminder notes (findings 4) and the "an" form of the
// Send scanner sentence (finding 5) are new; the inbox's intro and empty line were reworded (finding 8).
const IOS_FIX_NEW = ['inbox.scheduledNoteIos', 'settings.notifications.limitsIos', 'send.scan.rationaleAn'];
const INBOX_WORDING_CHANGED = ['inbox.intro', 'inbox.empty'];
// Phase 24, the Solana-pass fix slice: the Solana devnet banner (finding 2), the Solana token-fee line on Home (finding 3),
// the Solana devnet readiness line (finding 4) and the two Max sentences for a lowering the fee did not cause (iOS finding 11)
// are new; the inbox's PIN note, the Open-the-inbox hint and Home's Inbox hint were reworded like the intro.
const SOLANA_FIX_NEW = ['banner.solanaDevnet', 'home.solanaTokens.fee', 'readiness.solanaDevnet', 'send.maxAdjustmentGas', 'send.maxAdjustmentBalance'];
const INBOX_NOTES_CHANGED = ['inbox.pinNote', 'settings.openInbox.hint', 'home.link.inbox.hint'];
// Phase 29 item 1 (a): the smart-account worst-case sentence was reworded to state the gas-estimate margin.
const AA_MARGIN_CHANGED = ['send.aa.worstCase'];
// Phase 24, the smart-account trim slice: the smart-account Max's two sentences for a lowering the fee did not cause
// (more gas than Max reserved; a lower balance), the smart-account forms of the two send.* sentences above.
const AA_TRIM_NEW = ['aa.maxAdjustmentGas', 'aa.maxAdjustmentBalance'];
// Pass p24-recheck finding 6: the Solana token-fee line's devnet form is new (the mainnet form keeps the id and says SOL only).
const RECHECK_FIX_NEW = ['home.solanaTokens.feeDevnet'];
// Pass p24-unblock fixes: the Solana token Send link naming its network (finding 5) and the Solana Activity
// sentences for token transfers (finding 2) are new.
const UNBLOCK_FIX_NEW = ['home.solanaToken.send', 'home.solanaToken.send.hint', 'activity.solana.sent', 'activity.solana.sentUnnamed',
  'activity.solana.received', 'activity.solana.receivedUnnamed', 'activity.solana.unknownToken', 'activity.solana.nativeOut', 'activity.solana.nativeIn'];
// Pass p24-solfix2 finding A: an Activity row speaks its fee; under Hide amounts "fee hidden".
const SOLHIST_NEW = ['activity.row.feeHidden'];
// Phase 25 item 3: the gains report's export button, its note, its share-sheet title and its refusal (the profit-and-loss panel).
const GAINS_NEW = ['pnl.export', 'pnl.export.note', 'pnl.export.dialog', 'pnl.export.unavailable'];
// Phase 25 item 2 (feature 99): the risk overview's lines (wallet/insights.ts) are new, every one under "insights.".
const insightsNew = (id) => id.startsWith('insights.');
// Phase 26 item 2 (the app half): the Lend screen's lines, its Home link and its readiness row are new.
const lendNew = (id) => id.startsWith('lend.') || id === 'readiness.lending.title' || id === 'readiness.lending.reason';
// Phase 25 (pass p25-emu1): a token of ENS's pinned ENSv2 .eth registry IS a .eth name — the gallery's collection title and the warning
// on the NFT detail screen, the Send NFT form and the NFT send confirm (wallet/nfts.ts, wallet/send-nft.ts).
// Phase 26 item 4: removing an account forgets its entries in the pending list — the removal dialogs' last sentence and the notice
// when that step did not complete (wallet/pending-transactions.ts removalPendingSentence / removalPendingFailure).
const PENDING_FORGET_NEW = ['accounts.remove.pendingForgotten', 'accounts.remove.pendingNotForgottenTitle', 'accounts.remove.pendingNotForgotten'];
// Pass p25-emu2 finding 9: Home's Dogecoin card without an endpoint says what is needed instead of offering Send (wallet/send.ts).
const DOGE_ENDPOINT_NEW = ['home.dogecoin.noEndpoint'];
// Phase 26 item 3b: the Solana scope of the spending limits — the confirm's sentences, the refusals and the Spending limits
// screen's Solana section (wallet/spending-policy.ts, wallet/spl-tokens.ts, components/SpendingPolicyViews.tsx,
// screens/SpendingLimitsScreen.tsx); every id starts with "spendingSol." and sits in one delimited block at the end of en.ts / es.ts.
const spendingSolNew = (id) => id.startsWith('spendingSol.');
// Pass p26-emu1 fixes: the profit-and-loss sentence when the SOL button is withheld because Solana devnet is on (finding 2;
// screens/PortfolioViews.tsx, wallet/pnl.ts pnlNativeOffer). The two risk-overview lines of finding 1 start with "insights."
// and are covered by insightsNew.
const EMU1_FIX_NEW = ['pnl.solanaDevnet'];
// Pass p26-emu2 fixes: the Kernel renewal confirm's one-operation heading (finding 3), the smart account's label in
// "Your names" (finding 5) (wallet/handle.ts) and the Solana limit's Remove label (finding 9, wallet/spending-policy.ts);
// one delimited block at the end of en.ts / es.ts.
const EMU2_FIX_NEW = ['handle.renew.aaBatch', 'handle.renew.ownerSmart', 'limits.solana.removeLabel'];
// Phase 27 items 2 and 3: the busy line of a smart-account confirm while the checks before the device prompt run
// (wallet/pre-prompt-guard.ts), the spoken label of a "Renew for 28 days" button (wallet/handle.ts) and the Ordinals / Runes
// warning on Bitcoin mainnet's send form and confirm (wallet/send.ts); one delimited block at the end of en.ts / es.ts.
const P27_SCREENS_NEW = ['aa.prePrompt.bundler', 'aa.prePrompt.final', 'handle.renew.buttonLabel', 'send.btc.assetsWarning'];
// What may follow a delimited block that must sit at the end of a table: only further delimited blocks (a later slice's,
// appended after it), then the closing brace — never a loose entry.
const ONLY_BLOCKS_THEN_CLOSE = /^(?:\s*\/\/ ---- BEGIN [^\n]*\n[\s\S]*?\/\/ ---- END [^\n]*----[ \t]*\n)*\s*(\}|\} as const);\s*$/;
// Phase 27 item 1 (Activity): the recipient's row of a Solana Token-2022 transfer that withheld the issuer's transfer fee
// (wallet/solana-activity.ts); one delimited block at the end of en.ts / es.ts.
const P27_ACTIVITY_NEW = ['activity.solana.receivedWithheld', 'activity.solana.receivedUnnamedWithheld'];
// Phase 28 item 1: the busy line of the off-line signing screen for a smart account, at Show and at Submit
// (wallet/pre-prompt-guard.ts coldSignCheckText); one delimited block at the end of en.ts / es.ts.
const P28_PROMPT_NEW = ['coldSign.prePrompt.show', 'coldSign.prePrompt.submit'];
// Phase 28 item 2 (Bitcoin signet): the Developer switch and its notes, the signet banner and Home card line, the Bitcoin
// row while the account's signet address is not on this phone yet, the profit-and-loss and risk-overview lines
// (wallet/bitcoin-signet.ts), and the note on Bitcoin mainnet's send form about the Ethereum banner (pass p27-emu2
// finding 9); one delimited block at the end of en.ts / es.ts.
const BTC_SIGNET_NEW = ['settings.btcSignet.label', 'settings.btcSignet.offNote', 'settings.btcSignet.onNote', 'banner.btcSignet',
  'home.btcSignet.cardLine', 'home.btcSignet.pending', 'home.btcSignet.derive', 'home.btcSignet.deriveFailed', 'receive.btcSignet.pending',
  'send.btc.mainnetNote', 'pnl.btcSignet', 'insights.network.btcSignet'];
// Pass p28-emu1 finding 3: the CCTP mint confirm's line when the mint pays another account than the one sending it
// (wallet/bridge.ts bridgeMintRecipientLine); in the phase 28 item 5 block at the end of en.ts / es.ts.
const P28_FIX_NEW = ['bridge.mint.recipientOther'];
// Pass p28-emu2: the one sentence after a send whose gas limits came from the estimate checked before approval
// (wallet/aa.ts aaGasStandInSentence); in the pass p28-emu2 block at the end of en.ts / es.ts.
const P28_EMU2_NEW = ['aa.gasStandIn.sent'];
// Pass p28-emu3 (the Bridge form): the line above Get quotes and Review while no provider is chosen, and the sentence of a
// quote stopped after BRIDGE_QUOTE_TIMEOUT_MS (wallet/bridge.ts); one delimited block at the end of en.ts / es.ts.
const P28_EMU3_NEW = ['bridge.form.chooseProviderFirst', 'bridge.quote.timeout'];
// Phase 29 item 1 (b) (pass p28-emu5 finding 2): the busy line once the device prompt has returned with an approval
// (wallet/pre-prompt-guard.ts, stage 'approved'); one delimited block at the end of en.ts / es.ts.
const P29_APPROVED_NEW = ['aa.prePrompt.approved'];
// Phase 29 item 2, slice p29-G: the "an earlier operation is still waiting" guard (wallet/aa.ts AaLaneBusyError and
// aaQuoteLaneNotice), the bundlers' refusals for the same cause (describeBundlerLaneRefusal) and the pending card's two
// new lines (wallet/pending-transactions.ts userOpStatusSentence); one delimited block at the end of en.ts / es.ts.
const P29_LANES_NEW = ['aa.lane.busyTitle', 'aa.lane.busy', 'aa.lane.busySigned', 'aa.lane.uncheckedTitle', 'aa.lane.unchecked', 'aa.lane.uncheckedSigned', 'aa.lane.earlier', 'aa.lane.reviewNotice', 'aa.refused.earlierTitle', 'aa.refused.sameNonceProcessing', 'aa.refused.sameNonceWaiting', 'aa.refused.deployWaiting', 'aa.refused.upgradeWaiting', 'aa.refused.tooManyTitle', 'aa.refused.tooMany', 'pending.userop.placeUsed', 'pending.userop.couldStillBeIncluded'];
// Phase 29 item 2, slice p29-H: parallel sends from the Send screen (wallet/aa.ts AaLaneRefusalError,
// AaReservedShortfallError, aaQuoteAlongsideNotice, the funding note and sendAa's two checks of a parallel send); one
// delimited block at the end of en.ts / es.ts.
const P29H_NEW = ['aa.lanes.fullTitle', 'aa.lanes.full', 'aa.lanes.alongside', 'aa.lanes.resendMovedTitle', 'aa.lanes.resendMoved', 'aa.lanes.resendSameWayTitle', 'aa.lanes.resendSameWay', 'aa.lanes.reservedTitle', 'aa.lanes.tokenReserved', 'aa.lanes.reservedNote', 'aa.lanes.wrongWay', 'aa.lanes.wrongPlace'];
// Phase 29 item 2, slice p29-J: the Review line of a send that takes a dropped operation's place (wallet/aa.ts
// aaQuoteDroppedNotice) and the base-unit form of a reserved token amount (reservedTokenAmountText); one delimited
// block at the end of en.ts / es.ts.
const P29J_NEW = ['aa.lanes.takesDroppedPlace', 'aa.lanes.baseUnits'];
// Phase 31 item 2, slice p31-2: the review lines of a grant a dApp requests through ERC-7715 (sessions.ts
// erc7715ReviewWarnings): what the grant does not limit, a token call with only one of its two rules, a large fee budget.
const P31_2_NEW = ['wc.perm.totalNotLimited', 'wc.perm.counterpartyOnly', 'wc.perm.amountOnly', 'wc.perm.operatorOnly', 'wc.perm.largeFeeBudget'];
// Phase 31 item 2, slice p31-2b: the review line of an NFT safe transfer whose recipient is fixed and which has no amount a
// rule can cap (sessions.ts erc7715ReviewWarnings), and the proof screen's refusal of a challenge of exactly 32 bytes
// (proof.ts screenProofChallenge); one delimited block at the end of en.ts / es.ts.
const P31_2B_NEW = ['wc.perm.recipientNoAmount', 'proof.refuse.hashLength'];
// Phase 31 item 3, slice p31-3: the revoke confirm's lines when a revocation waits behind an earlier operation of the
// same permission, or takes a dropped operation's place (sessions.ts revokeFollowsNotice, revokeDroppedNotice); one
// delimited block at the end of en.ts / es.ts.
const P31_3_NEW = ['sessions.revoke.followsInstall', 'sessions.revoke.followsRevocation', 'sessions.revoke.takesDroppedPlace'];
// Phase 31 item 3, slice p31-3b: revoking a permission with an ordinary transaction from the regular account when the
// bundler is the obstacle (sessions.ts checkDirectSessionRevoke and its helpers, SessionsScreen.tsx): the card's offer
// and its reason, the confirm's lines, the refusals, the "being revoked" line; one delimited block at the end of en.ts /
// es.ts.
const P31_3B_NEW = [
  'sessions.direct.local.beingRevoked',
  'sessions.direct.row.txHash',
  'sessions.direct.offer',
  'sessions.direct.why.lanesFull',
  'sessions.direct.why.overdue',
  'sessions.direct.why.unreachable',
  'sessions.direct.why.noBundler',
  'sessions.direct.what',
  'sessions.direct.row.from',
  'sessions.direct.row.to',
  'sessions.direct.payer',
  'sessions.direct.balance',
  'sessions.direct.effect',
  'sessions.direct.key.held',
  'sessions.direct.key.notHeld',
  'sessions.direct.earlierRevocation',
  'sessions.direct.balanceTooSmall',
  'sessions.direct.simulationFailed',
  'sessions.direct.button',
  'sessions.direct.prompt',
  'sessions.direct.sentTitle',
  'sessions.direct.sent',
  'sessions.direct.refusedTitle',
  'sessions.direct.refuse.signer',
  'sessions.direct.refuse.otherAccount',
  'sessions.direct.refuse.eip7702',
  'sessions.direct.refuse.simple',
  'sessions.direct.refuse.notDeployed',
  'sessions.direct.refuse.ownerUnreadable',
  'sessions.direct.refuse.ownerDiffers',
  'sessions.direct.refuse.notEcdsaRoot',
  'sessions.direct.refuse.installPending',
  'sessions.direct.refuse.nothingToRevoke',
  'sessions.direct.refuse.statusUnknown',
  'sessions.direct.refuse.earlierTransaction',
  'sessions.direct.noBundler.heading',
  'sessions.direct.noBundler.hint',
];
// Phase 31 step 7, slice p31-7: the row that names the smart account as the signing account on the typed-data and
// personal_sign sheets of a smart-account connection (WcApprovalSheet.tsx SigningAccountRows); one delimited block at
// the end of en.ts / es.ts.
const P31_7_NEW = ['wc.signingSmart'];
// Phase 31, slice p31-10: the title and the two sentences of a "nonce too low" answer whose transaction could not then be
// looked up by its hash (broadcast-outcome.ts, send.ts broadcastRecorded); one delimited block at the end of en.ts / es.ts.
const P31_10_NEW = ['broadcast.nonceUsed.title', 'broadcast.tx.nonceUsed', 'broadcast.tx.nonceUsedUnlisted'];
// Phase 32, slice p32-1i (pass p32-1h finding 2): the first-interaction notice for a sender whose transfers travel in a
// bundler's transaction (wallet/risk.ts firstInteractionLine); one delimited block at the end of en.ts / es.ts.
const P32_1I_NEW = ['risk.first.submittedByOthers'];
// Phase 32, slice p32-1k (pass p32-1h finding 1): the approval sheet's line that says why its approving button cannot be
// pressed yet (components/WcApprovalSheet.tsx, wallet/approval-reach.ts); one delimited block at the end of en.ts / es.ts.
const P32_1K_NEW = ['wc.reach.end', 'wc.reach.top', 'wc.reach.both'];
// Phase 32, slice p32-7e (pass p32-7d finding 2): the sent view's line for a dApp whose name the app does not have, in
// place of "Sent for A dApp." (components/WcApprovalSheet.tsx, wallet/wc-sent.ts); one delimited block at the end of en.ts / es.ts.
const P32_7E_NEW = ['wc.sent.forUnknown'];
// Phase 32, slice p32-7i (slice p32-7g's open question): the approval sheet's line while the wallet is still carrying out
// the answer to an earlier request that has left the queue (components/WcApprovalSheet.tsx, wallet/wc-controller.ts
// detachedKeys); one delimited block at the end of en.ts / es.ts.
const P32_7I_NEW = ['wc.wait.earlier'];
// Phase 33, slice p33-13 (phase 29 finding 1): the sentence the USDC-fee worst-case hint adds when the bound is less than
// one base unit of the token and the maximum shown and approved is one base unit (wallet/token-gas.ts
// erc7677WorstCaseHint); one delimited block at the end of en.ts / es.ts.
const P33_13_NEW = ['tokenGas.erc7677.belowOneUnit'];
// Phase 33, slice p33-21a: the second-attempt refusal for a transaction that no list on this phone holds (the EIP-7702
// set-code and guardian approveWithSig transactions; wallet/broadcast-outcome.ts describeBroadcastOutcome); one delimited
// block at the end of en.ts / es.ts.
const P33_21A_NEW = ['broadcast.handedOverUnlisted'];
// Phase 33, slice p33-25b (pass p33-25a findings 1 and 3): what a screen reader is told when a request sheet opens and
// when its approving button becomes available (components/WcApprovalSheet.tsx, a11y.ts); one delimited block at the end
// of en.ts / es.ts.
const P33_25B_NEW = ['wc.sheet.opening', 'wc.approve.available'];
// The sentence of a change to the account list refused because the stored record cannot be read by this version of the
// app (wallet/accounts.ts accountsUnreadableMessage); one delimited block at the end of en.ts / es.ts.
const ACCOUNTS_UNREADABLE_NEW = ['accounts.listUnreadable', 'accounts.storageReadFailed'];
// The way out of that state in Settings → Accounts: the warning, the reset button, its confirmation and its outcomes
// (components/AccountsSection.tsx, wallet/WalletContext.tsx resetAccountList); one delimited block at the end of en.ts /
// es.ts.
const ACCOUNTS_RESET_NEW = ['accounts.unreadable.notice', 'accounts.unreadable.resetEffect', 'accounts.reset.button', 'accounts.reset.title', 'accounts.reset.body', 'accounts.reset.done.title', 'accounts.reset.done.body', 'accounts.reset.notNeeded', 'accounts.error.reset'];
// The entries of removable modules (scripts/ci/check-removable-modules.mjs). A module adds its ids to this list, and to
// the fixture's list of new entries, between its own markers below, so that removing the module removes them too.
const REMOVABLE_MODULE_NEW = [];
// demo:agent-purchase begin
// The personal-agent demonstration (phase 31 step 7): its readiness row. The two notes of its Settings switch went with
// the switch in slice p32-7b.
const AGENT_PURCHASE_DEMO_NEW = ['readiness.agent-purchase-demo.title', 'readiness.agent-purchase-demo.reason'];
// Phase 33, slice p33-26: the purchase card's and the payment line's own sentences and row labels (app/src/demo/
// agent-purchase/approval-card.ts and payment-line.ts), each English text exactly the module's English of commit
// e5451df (check-agent-purchase-app.mjs proves it), each with a Spanish draft.
AGENT_PURCHASE_DEMO_NEW.push(
  'agent-purchase-demo.card.title', 'agent-purchase-demo.card.doesNotPay', 'agent-purchase-demo.card.digestNote',
  'agent-purchase-demo.card.namesUnverified', 'agent-purchase-demo.card.hiddenCharacters', 'agent-purchase-demo.card.untrackedToken',
  'agent-purchase-demo.card.expired', 'agent-purchase-demo.card.farExpiry', 'agent-purchase-demo.card.otherChain',
  'agent-purchase-demo.row.company', 'agent-purchase-demo.row.shop', 'agent-purchase-demo.row.item', 'agent-purchase-demo.row.quantity',
  'agent-purchase-demo.row.price', 'agent-purchase-demo.row.payee', 'agent-purchase-demo.row.validUntil', 'agent-purchase-demo.row.orderId',
  'agent-purchase-demo.row.revision', 'agent-purchase-demo.row.termsDigest',
  'agent-purchase-demo.line.purchase', 'agent-purchase-demo.line.itemLabel', 'agent-purchase-demo.line.itemLabelShortened',
  'agent-purchase-demo.line.matches', 'agent-purchase-demo.line.several', 'agent-purchase-demo.line.alreadyPaid',
  'agent-purchase-demo.line.differs', 'agent-purchase-demo.line.unexplained', 'agent-purchase-demo.line.otherNetwork',
  'agent-purchase-demo.line.differsTooLong', 'agent-purchase-demo.line.allPaid', 'agent-purchase-demo.line.calls',
  'agent-purchase-demo.line.otherToken', 'agent-purchase-demo.line.coin', 'agent-purchase-demo.line.notTransfer',
  'agent-purchase-demo.line.otherPayee', 'agent-purchase-demo.line.otherAmount', 'agent-purchase-demo.line.expired',
  'agent-purchase-demo.line.otherSender',
);
REMOVABLE_MODULE_NEW.push(...AGENT_PURCHASE_DEMO_NEW);
FIXTURE.new.push(...AGENT_PURCHASE_DEMO_NEW);
// demo:agent-purchase end
// Phase 29 item 5, slice p29-K (the Spanish sweep): the <T>{…}</T> expressions the slice added. Each is an exported
// constant of a wallet or component module that a screen renders as <T>{CONSTANT}</T> (so the constant itself, which
// older suites read, stays as it is), or a choice between two literals or constants that keeps a source text an older
// suite pins. scripts/check-i18n-coverage.mjs proves that every text such an expression can render is an English entry.
const P29K_T_EXPRS = new Set([
  'MULTISIG_SWITCHER_LINE', 'SWITCHER_IMPORTED_LINE', 'WATCH_ONLY_SWITCHER_LINE',
  "sendNote ? '.' : ', and Send starts a token transfer.'", 'found.knownStaking ? KNOWN_STAKING_TOKEN_TAG : UNTRACKED_TOKEN_TAG',
  'IMPORT_KEY_INTRO', 'IMPORT_KEY_CLIPBOARD_WARNING', 'REVEAL_IMPORTED_COPY_NOTE', 'QR_NO_CAMERA_MESSAGE',
  'PENDING_READ_ONLY_MESSAGE', 'SOLANA_NO_REPLACEMENT_SENTENCE', 'REPLACEMENT_SPENDING_NOTE',
  'PORTFOLIO_WATCHED_NOTE', 'PORTFOLIO_NOT_COUNTED_NOTE', 'PORTFOLIO_ROUNDING_NOTE',
  'PRICE_ALERTS_INTRO', 'PRICE_ALERTS_CHECK_NOTE', 'PRICE_ALERTS_HYSTERESIS_NOTE', 'PRICE_ALERTS_EXPO_GO_NOTE', 'PRICE_ALERTS_STORAGE_NOTE',
  'notifications ? PRICE_ALERTS_NOTIFY_ON_NOTE : PRICE_ALERTS_NOTIFY_OFF_NOTE', 'SUBSCRIPTION_KEY_CLIPBOARD_WARNING',
]);
// Phase 29 item 5, slice p29-L (the Spanish sweep, second part): the <T>{…}</T> expressions that slice added, on the
// same terms as the p29-K ones above (an exported constant rendered as <T>{CONSTANT}</T>, so the constant that older
// suites read stays as it is; scripts/check-i18n-coverage.mjs proves that each one renders an English entry).
// Slice p29-N: the <T>{…}</T> expressions that slice added, on the same terms (the note field's privacy line and the
// switcher's scroll hint, exported constants older suites read).
const P29N_T_EXPRS = new Set(['NOTE_PRIVACY_LINE', 'SWITCHER_SCROLL_HINT']);
// Slice p29-P: the Portfolio screen's note on its bounded reads, an exported constant check-portfolio reads.
const P29P_T_EXPRS = new Set(['PORTFOLIO_READS_NOTE']);
const P29L_T_EXPRS = new Set([
  'WC_SENT_PENDING_LINE', 'WC_SENT_TIMEOUT_LINE', 'KERNEL_BUNDLER_NOTE', 'SESSIONS_INSTALL_MODE_NOTE', 'IDENTITY_RISK_SWITCH_LABEL',
  'APPROVALS_EXPLAINER', 'NO_ENDPOINT_NOTE',
  'recurring ? RECURRING_START_NOTE : SUBSCRIPTION_START_NOTE', 'recurring ? RECURRING_AUDIT_NOTE : SUBSCRIPTION_AUDIT_NOTE',
  'UPGRADE_RECEIVE_NOTE', 'DCA_FORM_INTRO', 'DCA_SPENDING_NOTE', 'DCA_START_NOTE', 'DCA_WHILE_OPEN_NOTE', 'DCA_PAY_PROMPT_NOTE', 'DCA_AUDIT_NOTE',
  'DCA_INSTALL_PADDING_NOTE', 'REVOKE_NOTE', 'upgrade ? SET_CODE_NO_SIMULATION_NOTE : REVOKE_NO_SIMULATION_NOTE',
  'PASSKEY_EXPLANATION', 'PASSKEY_AUDIT_NOTE', 'PASSKEY_WIPE_NOTE',
  'COLD_SIGN_QR_CONTENTS', 'COLD_SIGN_FORMAT_NOTE', 'COLD_SIGN_SCAN_NOTE', 'COLD_SIGN_REVIEW_AGAIN_NOTE',
  'COLD_SIGN_QR_TOO_LARGE', 'GUARDIANS_TRADE_OFF', 'HEIR_SIDE_NOTE', 'HEIR_NEW_OWNER_NOTE', 'NEW_WALLET_PAYS_NOTE', 'GUARDIAN_SUBMITS_NOTE',
  'RECOVERY_RECORD_NOTE', 'GUARDIANS_AUDIT_NOTE', 'NO_VETO_ACK_TEXT', 'GUARDIANS_MAINNET_ACK', 'HEIRS_ON_GUARDIANS_NOTE', 'PROPOSAL_DISCOVERY_NOTE',
  'OWNER_ROTATION_IMPORTED_NOT_OFFERED', 'INHERITANCE_REMOVE_NOTE', 'INHERITANCE_ACK_TEXT', 'INHERITANCE_PRODUCTION_NEEDS',
]);
const NFT_ENS_NEW = ['nft.ens.collection', 'nft.ens.is', 'nft.ens.isUnchecked', 'nft.ens.handover', 'nft.ens.resolver', 'nft.ens.expiry',
  'nft.ens.expired', 'nft.ens.stale', 'nft.ens.reading', 'nft.ens.unread'];
{
  const p = fixtureProblems(en, FIXTURE);
  check(`every English entry is the text the app showed at ${FIXTURE.base} (${Object.keys(FIXTURE.literal).length} literals, ${Object.keys(FIXTURE.template).length} templates by their static parts, ${Object.keys(FIXTURE.composite).length} composites) or listed as new (${FIXTURE.new.length})`,
    p.length === 0, p.slice(0, 5).join('; '));
  // Phase 22 polish: the passphrase forms of the app-lock notes are new too.
  const LOCK_KIND_NEW = ['inbox.passphraseNote', 'settings.autoLock.hintWithPassphrase', 'settings.autoLock.withPassphraseNote',
    'settings.screenProtection.withPassphrase', 'settings.notifications.offWithPassphrase'];
  // Phase 23 item 5: the readiness row of off-line signing for a smart account is new too.
  const COLD_AA_NEW = ['readiness.cold-aa.title', 'readiness.cold-aa.reason'];
  // Phase 24 item 1: the readiness row of Solana token sends is new too.
  const SPL_TOKENS_NEW = ['readiness.spl-tokens.title', 'readiness.spl-tokens.reason'];
  // Phase 23 item 6: the wallet handle's screen and its readiness row are new too.
  const handleNew = (id) => id.startsWith('handle.') || id === 'readiness.wallet-handle.title' || id === 'readiness.wallet-handle.reason';
  // Phase 23 (the bounded-broadcast follow-ups): the open-outcome forms of the
  // broadcast sentences (an HTTP 5xx or a dropped connection, not a timeout).
  const BROADCAST_OPEN_NEW = ['broadcast.open.title', 'broadcast.tx.open', 'broadcast.tx.openUnlisted', 'broadcast.userop.open',
    'broadcast.userop.openUnlisted', 'broadcast.open'];
  check('the new entries are exactly the Settings → Language ones, the five passphrase forms of the app-lock notes, the cold-aa readiness row, the Solana token-send readiness row, the wallet handle\'s, the six open-outcome broadcast sentences, the co-signer card\'s numbered Scan label, the eight period words of the hygiene slice, the four Bridge lines of pass p23-mint, the five lines of the p23-build fixes, the three Bridge lines of pass p23-bridge-recheck and the three navigation-bar lines of pass p23-navbar and the three iOS-pass lines (two iOS reminder notes, the "an" scanner sentence) and the five lines of the Solana-pass fix slice (the Solana devnet banner, the Solana token-fee line, the Solana devnet readiness line, two Max-lowering sentences) and the two smart-account Max-lowering sentences of the trim slice and the devnet form of the Solana token-fee line (pass p24-recheck) and the nine lines of the p24-unblock fixes (the Solana token Send link and its hint, seven Solana Activity sentences) and the hidden-fee word of an Activity row and the four gains-report lines of phase 25 item 3 and the ten ENS name-token lines of pass p25-emu1 and the three pending-list lines of phase 26 item 4 (account removal) and the Dogecoin no-endpoint line of pass p25-emu2 and the Solana spending-limit lines of phase 26 item 3b and the Lend screen\'s lines with its readiness row (phase 26 item 2) and the profit-and-loss devnet sentence of the p26-emu1 fixes and the three lines of the p26-emu2 fixes and the two withheld-fee lines of phase 27 item 1 and the two cold-signing busy lines of phase 28 item 1 and the twelve Bitcoin signet lines of phase 28 item 2 and the mint confirm\'s other-recipient line of pass p28-emu1 and the stand-in sentence of pass p28-emu2 and the two Bridge form lines of pass p28-emu3 and the approved-stage busy line of phase 29 item 1 (b) and the seventeen lines of slice p29-G (the earlier-operation guard, the bundlers\' refusals for the same cause, the pending card\'s two lines) and the twelve lines of slice p29-H (parallel sends from the Send screen) and the two lines of slice p29-J (the Review line of a send that takes a dropped operation\'s place, the base-unit form of a reserved token amount) and the five review lines of slice p31-2 (a grant a dApp requests through ERC-7715) and the two lines of slice p31-2b (the review line of an NFT safe transfer with no amount to cap, the proof screen\'s refusal of a 32-byte challenge) and the three revoke-confirm lines of slice p31-3 (a revocation behind an earlier operation of its permission, or in a dropped operation\'s place) and the thirty-seven lines of slice p31-3b (revoking with a transaction from the regular account) and the signing smart account\'s row of slice p31-7 and the three "nonce too low" outcome lines of slice p31-10 and the first-interaction sentence of slice p32-1i and the three approval-sheet footer lines of slice p32-1k and the sent view\'s line for a dApp of unknown name of slice p32-7e and the smallest-unit sentence of the USDC-fee worst-case hint of slice p33-13 and the unlisted second-attempt refusal of slice p33-21a and the two screen-reader sentences of slice p33-25b and the sentence of an account list this version cannot read and the entries of removable modules (REMOVABLE_MODULE_NEW)',
    FIXTURE.new.every((id) => id.startsWith('settings.language.') || LOCK_KIND_NEW.includes(id) || COLD_AA_NEW.includes(id) || SPL_TOKENS_NEW.includes(id) || handleNew(id) || BROADCAST_OPEN_NEW.includes(id) || THIRD_PASS_NEW.includes(id) || PERIOD_NEW.includes(id) || BRIDGE_MINT_NEW.includes(id) || BUILD_FIX_NEW.includes(id) || BRIDGE_RECHECK_NEW.includes(id) || NAVBAR_FIX_NEW.includes(id) || IOS_FIX_NEW.includes(id) || SOLANA_FIX_NEW.includes(id) || AA_TRIM_NEW.includes(id) || RECHECK_FIX_NEW.includes(id) || UNBLOCK_FIX_NEW.includes(id) || SOLHIST_NEW.includes(id) || GAINS_NEW.includes(id) || NFT_ENS_NEW.includes(id) || PENDING_FORGET_NEW.includes(id) || DOGE_ENDPOINT_NEW.includes(id) || insightsNew(id) || spendingSolNew(id) || lendNew(id) || EMU1_FIX_NEW.includes(id) || EMU2_FIX_NEW.includes(id) || P27_SCREENS_NEW.includes(id) || P27_ACTIVITY_NEW.includes(id) || P28_PROMPT_NEW.includes(id) || BTC_SIGNET_NEW.includes(id) || P28_FIX_NEW.includes(id) || P28_EMU3_NEW.includes(id) || P28_EMU2_NEW.includes(id) || P29_APPROVED_NEW.includes(id) || P29_LANES_NEW.includes(id) || P29H_NEW.includes(id) || P29J_NEW.includes(id) || P31_2_NEW.includes(id) || P31_2B_NEW.includes(id) || P31_3_NEW.includes(id) || P31_3B_NEW.includes(id) || P31_7_NEW.includes(id) || P31_10_NEW.includes(id) || P32_1I_NEW.includes(id) || P32_1K_NEW.includes(id) || P32_7E_NEW.includes(id) || P32_7I_NEW.includes(id) || P33_13_NEW.includes(id) || P33_21A_NEW.includes(id) || P33_25B_NEW.includes(id) || ACCOUNTS_UNREADABLE_NEW.includes(id) || ACCOUNTS_RESET_NEW.includes(id) || REMOVABLE_MODULE_NEW.includes(id)) &&
      BUILD_FIX_NEW.every((id) => FIXTURE.new.includes(id)) && BRIDGE_RECHECK_NEW.every((id) => FIXTURE.new.includes(id)) &&
      LOCK_KIND_NEW.every((id) => FIXTURE.new.includes(id)) && COLD_AA_NEW.every((id) => FIXTURE.new.includes(id)) && SPL_TOKENS_NEW.every((id) => FIXTURE.new.includes(id)) &&
      BROADCAST_OPEN_NEW.every((id) => FIXTURE.new.includes(id)) && THIRD_PASS_NEW.every((id) => FIXTURE.new.includes(id)) && PERIOD_NEW.every((id) => FIXTURE.new.includes(id)) &&
      BRIDGE_MINT_NEW.every((id) => FIXTURE.new.includes(id)) && NAVBAR_FIX_NEW.every((id) => FIXTURE.new.includes(id)) && IOS_FIX_NEW.every((id) => FIXTURE.new.includes(id)) &&
      SOLANA_FIX_NEW.every((id) => FIXTURE.new.includes(id)) && AA_TRIM_NEW.every((id) => FIXTURE.new.includes(id)) &&
      RECHECK_FIX_NEW.every((id) => FIXTURE.new.includes(id)) && UNBLOCK_FIX_NEW.every((id) => FIXTURE.new.includes(id)) &&
      SOLHIST_NEW.every((id) => FIXTURE.new.includes(id)) && GAINS_NEW.every((id) => FIXTURE.new.includes(id)) &&
      NFT_ENS_NEW.every((id) => FIXTURE.new.includes(id)) && PENDING_FORGET_NEW.every((id) => FIXTURE.new.includes(id)) && DOGE_ENDPOINT_NEW.every((id) => FIXTURE.new.includes(id)) &&
      EMU1_FIX_NEW.every((id) => FIXTURE.new.includes(id)) && EMU2_FIX_NEW.every((id) => FIXTURE.new.includes(id)) && P27_SCREENS_NEW.every((id) => FIXTURE.new.includes(id)) &&
      P27_ACTIVITY_NEW.every((id) => FIXTURE.new.includes(id)) && P28_PROMPT_NEW.every((id) => FIXTURE.new.includes(id)) && BTC_SIGNET_NEW.every((id) => FIXTURE.new.includes(id)) && P28_FIX_NEW.every((id) => FIXTURE.new.includes(id)) && P28_EMU3_NEW.every((id) => FIXTURE.new.includes(id)) && P28_EMU2_NEW.every((id) => FIXTURE.new.includes(id)) && P29_APPROVED_NEW.every((id) => FIXTURE.new.includes(id)) && P29_LANES_NEW.every((id) => FIXTURE.new.includes(id)) && P29H_NEW.every((id) => FIXTURE.new.includes(id)) && P29J_NEW.every((id) => FIXTURE.new.includes(id)) && P31_2_NEW.every((id) => FIXTURE.new.includes(id)) && P31_2B_NEW.every((id) => FIXTURE.new.includes(id)) && P31_3_NEW.every((id) => FIXTURE.new.includes(id)) && P31_3B_NEW.every((id) => FIXTURE.new.includes(id)) && P31_7_NEW.every((id) => FIXTURE.new.includes(id)) && P31_10_NEW.every((id) => FIXTURE.new.includes(id)) && P32_1I_NEW.every((id) => FIXTURE.new.includes(id)) && P32_1K_NEW.every((id) => FIXTURE.new.includes(id)) && P32_7E_NEW.every((id) => FIXTURE.new.includes(id)) && P32_7I_NEW.every((id) => FIXTURE.new.includes(id)) && P33_13_NEW.every((id) => FIXTURE.new.includes(id)) && P33_21A_NEW.every((id) => FIXTURE.new.includes(id)) && P33_25B_NEW.every((id) => FIXTURE.new.includes(id)) && ACCOUNTS_UNREADABLE_NEW.every((id) => FIXTURE.new.includes(id)) && ACCOUNTS_RESET_NEW.every((id) => FIXTURE.new.includes(id)) && REMOVABLE_MODULE_NEW.every((id) => FIXTURE.new.includes(id)) &&
      Object.keys(en).filter(insightsNew).length > 0 && Object.keys(en).filter(insightsNew).every((id) => FIXTURE.new.includes(id)) &&
      Object.keys(en).filter(spendingSolNew).length > 0 && Object.keys(en).filter(spendingSolNew).every((id) => FIXTURE.new.includes(id)) &&
      Object.keys(en).filter(lendNew).length > 0 && Object.keys(en).filter(lendNew).every((id) => FIXTURE.new.includes(id)));
  // Phase 26 item 3b: the Solana spending-limit block — 26 ids, each with a Spanish draft that keeps the English placeholders,
  // the block delimited at the end of both tables, and each id named in the four files of the slice.
  {
    const ids = Object.keys(en).filter(spendingSolNew);
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const srcs = ['src/wallet/spending-policy.ts', 'src/wallet/spl-tokens.ts', 'src/components/SpendingPolicyViews.tsx', 'src/screens/SpendingLimitsScreen.tsx']
      .map((f) => readFileSync(join(APP, f), 'utf8')).join('\n');
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const block = (src) => src.indexOf('// ---- BEGIN phase 26 item 3b') > 0 && src.indexOf('// ---- END phase 26 item 3b ----') > src.indexOf('// ---- BEGIN phase 26 item 3b');
    check('phase 26 item 3b: the 26 Solana spending-limit ids, each with a Spanish draft keeping its placeholders, in one delimited block of each table, each named in the slice\'s files',
      ids.length === 26 && ids.every((id) => typeof es[id] === 'string' && es[id] !== id && ph(es[id]) === ph(en[id]) && srcs.includes(`'${id}'`)) && block(enSrc) && block(esSrc));
  }
  // Pass p26-emu2 fixes: the three new lines, English and Spanish exact, the placeholders matching, the block delimited at
  // the end of both tables, and each id used by its module.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const lastBlock = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN pass p26-emu2 fixes');
      const e = src.lastIndexOf('// ---- END pass p26-emu2 fixes ----');
      // At the end: after its END line only later slices' delimited blocks, then the closing brace (ONLY_BLOCKS_THEN_CLOSE).
      return b > 0 && e > b && EMU2_FIX_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) && ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const handleSrc = readFileSync(join(APP, 'src/wallet/handle.ts'), 'utf8');
    const spendSrc = readFileSync(join(APP, 'src/wallet/spending-policy.ts'), 'utf8');
    check('pass p26-emu2 fixes: the three new ids, English exact, a Spanish draft keeping the placeholders, in one delimited block at the end of each table, each used by its module',
      en['handle.renew.aaBatch'] === 'One operation, all-or-nothing: (1) approve exactly {amount} {symbol} for ENS’s registrar, (2) the renewal of {name} for {days} days. If the renewal would fail, the approval is undone with it.' &&
        en['handle.renew.ownerSmart'] === '{name}’s smart account' && en['limits.solana.removeLabel'] === 'Remove the {symbol} limit on {network}' &&
        EMU2_FIX_NEW.every((id) => typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id])) &&
        lastBlock(enSrc) && lastBlock(esSrc) &&
        handleSrc.includes("'handle.renew.aaBatch'") && handleSrc.includes("'handle.renew.ownerSmart'") && spendSrc.includes("'limits.solana.removeLabel'"));
  }
  // Phase 27 items 2 and 3: the four new lines, English and Spanish exact, the placeholders matching, the block delimited
  // at the end of both tables, and each id used by its module.
  // Phase 27 item 1 (Activity): the two withheld-fee lines, English exact, a Spanish draft keeping the placeholders, in one
  // delimited block of each table (followed only by the closing brace or another pass's delimited block), used by
  // wallet/solana-activity.ts.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const lastBlock = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 27 items 2 and 3');
      const e = src.lastIndexOf('// ---- END phase 27 items 2 and 3 ----');
      return b > 0 && e > b && P27_SCREENS_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) && ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const WANT_EN = {
      'aa.prePrompt.bundler': 'Checking the bundler’s gas estimate before asking you to approve. This can take up to about half a minute; nothing has been signed.',
      'aa.prePrompt.final': 'Running the last checks, then waiting for your approval on this device; nothing has been signed.',
      'handle.renew.buttonLabel': 'Renew {name} for {days} days',
      'send.btc.assetsWarning': 'This wallet does not track Ordinals inscriptions or Runes. An ordinary Bitcoin send, and Max in particular, can spend outputs that hold them, which can give them away to the recipient or to the miner. If this address has ever received an inscription or Runes, do not send from it with this wallet.',
    };
    const WANT_ES = {
      'aa.prePrompt.bundler': 'Comprobando la estimación de gas del bundler antes de pedirte la aprobación. Puede tardar hasta medio minuto; no se ha firmado nada.',
      'aa.prePrompt.final': 'Haciendo las últimas comprobaciones y esperando después tu aprobación en este dispositivo; no se ha firmado nada.',
      'handle.renew.buttonLabel': 'Renovar {name} por {days} días',
      'send.btc.assetsWarning': 'Esta billetera no sigue las inscripciones de Ordinals ni las Runes. Un envío normal de Bitcoin, y Máx. en particular, puede gastar salidas que las contengan, lo que puede entregarlas al destinatario o al minero. Si esta dirección ha recibido alguna vez una inscripción o Runes, no envíes desde ella con esta billetera.',
    };
    const guardSrc = readFileSync(join(APP, 'src/wallet/pre-prompt-guard.ts'), 'utf8');
    const handleSrc = readFileSync(join(APP, 'src/wallet/handle.ts'), 'utf8');
    const sendSrc = readFileSync(join(APP, 'src/wallet/send.ts'), 'utf8');
    check('phase 27 items 2 and 3: the four new ids, English and Spanish exact, the placeholders matching, in one delimited block at the end of each table, each used by its module',
      P27_SCREENS_NEW.every((id) => en[id] === WANT_EN[id] && es[id] === WANT_ES[id] && es[id] !== en[id] && ph(es[id]) === ph(en[id])) &&
        lastBlock(enSrc) && lastBlock(esSrc) &&
        guardSrc.includes("t('aa.prePrompt.bundler')") && guardSrc.includes("t('aa.prePrompt.final')") &&
        handleSrc.includes("t('handle.renew.buttonLabel'") && sendSrc.includes("t('send.btc.assetsWarning')"));
    // The p26-emu2 block's "at the end" rule still refuses a loose entry after its END line (only delimited blocks may follow).
    check('phase 27: a loose entry after a block that must sit at the end is still refused (only later delimited blocks may follow it)',
      !ONLY_BLOCKS_THEN_CLOSE.test("\n  'x.loose': 'Loose',\n} as const;\n") &&
        !ONLY_BLOCKS_THEN_CLOSE.test("\n  // ---- BEGIN later\n  'a.b': 'c',\n  // ---- END later ----\n  'x.loose': 'Loose',\n} as const;\n") &&
        ONLY_BLOCKS_THEN_CLOSE.test("\n  // ---- BEGIN later\n  'a.b': 'c',\n  // ---- END later ----\n} as const;\n") && ONLY_BLOCKS_THEN_CLOSE.test('} as const;\n'));
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 27 item 1 (Activity)');
      const e = src.lastIndexOf('// ---- END phase 27 item 1 (Activity) ----');
      return b > 0 && e > b && P27_ACTIVITY_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        /^\s*((\}|\} as const);\s*$|\/\/ ---- BEGIN )/.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const solSrc = readFileSync(join(APP, 'src/wallet/solana-activity.ts'), 'utf8');
    check('phase 27 item 1 (Activity): the two withheld-fee ids, English exact, a Spanish draft keeping the placeholders, in one delimited block of each table, used by solana-activity.ts',
      en['activity.solana.receivedWithheld'] === 'Received {amount} {asset} from {from}; {fee} {asset} more was withheld in this account’s token account as the issuer’s transfer fee' &&
        en['activity.solana.receivedUnnamedWithheld'] === 'Received {amount} {asset}; {fee} {asset} more was withheld in this account’s token account as the issuer’s transfer fee; the transaction does not name one sender' &&
        P27_ACTIVITY_NEW.every((id) => typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id])) &&
        block(enSrc) && block(esSrc) && P27_ACTIVITY_NEW.every((id) => solSrc.includes(`'${id}'`)));
    // Phase 28 item 1: the two cold-signing busy lines, English exact, a Spanish draft keeping the placeholders (none), in one
    // delimited block of each table (followed only by the closing brace or another pass's delimited block), used by
    // wallet/pre-prompt-guard.ts; neither says an approval prompt follows (none does on that screen).
    const p28Block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 28 item 1');
      const e = src.lastIndexOf('// ---- END phase 28 item 1 ----');
      return b > 0 && e > b && P28_PROMPT_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('phase 28 item 1: the two cold-signing busy lines, English exact, a Spanish draft each, in one delimited block at the end of each table, used by pre-prompt-guard.ts, and neither promises an approval prompt',
      en['coldSign.prePrompt.show'] === 'Checking the spending limits, the bundler’s minimum fee and its gas estimate before the request for the off-line signer is shown. This can take up to about a minute; nothing has been signed or sent.' &&
        en['coldSign.prePrompt.submit'] === 'Checking the signature, the account’s nonce and deployment and the bundler’s minimum fee, then handing the signed operation to the bundler. This phone signs nothing here.' &&
        P28_PROMPT_NEW.every((id) => typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id]) && !/approve/i.test(en[id])) &&
        p28Block(enSrc) && p28Block(esSrc) && P28_PROMPT_NEW.every((id) => guardSrc.includes(`t('${id}')`)));
    check('phase 28 item 1 (mutant): a loose entry after the phase 28 block is refused',
      !p28Block(enSrc.replace('  // ---- END phase 28 item 1 ----\n', "  // ---- END phase 28 item 1 ----\n  'x.loose': 'Loose',\n")));
  }
  // Phase 28 item 2 (Bitcoin signet): the twelve ids, English exact for the claims, a Spanish draft keeping the
  // placeholders, in one delimited block of each table (followed only by the closing brace or another delimited block),
  // each id named in wallet/bitcoin-signet.ts or the screen that shows it.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 28 item 2 (Bitcoin signet)');
      const e = src.lastIndexOf('// ---- END phase 28 item 2 (Bitcoin signet) ----');
      return b > 0 && e > b && BTC_SIGNET_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const users = ['src/wallet/bitcoin-signet.ts', 'src/screens/PortfolioViews.tsx', 'src/wallet/insights.ts']
      .map((f) => readFileSync(join(APP, f), 'utf8')).join('\n');
    check('phase 28 item 2 (Bitcoin signet): the twelve ids, English exact, a Spanish draft keeping the placeholders, in one delimited block at the end of each table, each used',
      en['banner.btcSignet'] === 'TESTNET — Bitcoin signet is on. Amounts are test BTC, not real funds.' &&
        en['settings.btcSignet.label'] === 'Use Bitcoin signet' && en['home.btcSignet.deriveFailed'] === 'The signet address was not worked out. {reason}' &&
        en['pnl.btcSignet'] === 'Profit and loss for BTC is not offered while Bitcoin signet is on: signet BTC has no price.' &&
        BTC_SIGNET_NEW.every((id) => typeof en[id] === 'string' && typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id])) &&
        block(enSrc) && block(esSrc) && BTC_SIGNET_NEW.every((id) => users.includes(`'${id}'`)));
  }
  // Pass p28-emu3 (the Bridge form): the two ids, English exact, a Spanish draft keeping the placeholders and naming the
  // Spanish button labels, in one delimited block of each table (followed only by the closing brace or another delimited
  // block), each used by wallet/bridge.ts; the timeout sentence says nothing was signed or sent.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const bridgeSrc = readFileSync(join(APP, 'src/wallet/bridge.ts'), 'utf8');
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN pass p28-emu3 (the Bridge form)');
      const e = src.lastIndexOf('// ---- END pass p28-emu3 ----');
      return b > 0 && e > b && P28_EMU3_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('pass p28-emu3: the two Bridge form ids, English exact, a Spanish draft each keeping the placeholders, in one delimited block at the end of each table, each used by bridge.ts',
      en['bridge.form.chooseProviderFirst'] === 'Get quotes and Review stay off until you choose a provider under “Choose a provider” above.' &&
        en['bridge.quote.timeout'] === 'The quote was stopped: no answer came within {seconds} seconds. Nothing was signed or sent. Try again in a moment.' &&
        P28_EMU3_NEW.every((id) => typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id])) &&
        [es['bridge.form.getQuotes'], es['send.review'], es['bridge.form.chooseProvider']].every((label) => es['bridge.form.chooseProviderFirst'].includes(label)) &&
        es['bridge.quote.timeout'].includes('No se firmó ni se envió nada.') &&
        block(enSrc) && block(esSrc) && P28_EMU3_NEW.every((id) => bridgeSrc.includes(`t('${id}'`)));
    check('pass p28-emu3 (mutant): a loose entry after the p28-emu3 block is refused',
      !block(enSrc.replace('  // ---- END pass p28-emu3 ----\n', "  // ---- END pass p28-emu3 ----\n  'x.loose': 'Loose',\n")));
  }
  // Phase 29 item 1 (b) (pass p28-emu5 finding 2): the 'approved' busy line, English exact, a Spanish draft that also says
  // nothing has been signed yet, in one delimited block at the end of each table, used by pre-prompt-guard.ts.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const guardSrc = readFileSync(join(APP, 'src/wallet/pre-prompt-guard.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 29 item 1 (b) (pass p28-emu5 finding 2)');
      const e = src.lastIndexOf('// ---- END phase 29 item 1 (b) ----');
      return b > 0 && e > b && P29_APPROVED_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('phase 29 item 1 (b): the approved-stage busy line, English exact, a Spanish draft saying nothing has been signed yet, in one delimited block at the end of each table, used by pre-prompt-guard.ts',
      en['aa.prePrompt.approved'] === 'Approved. Preparing your signing key; this can take several seconds. Nothing has been signed yet.' &&
        es['aa.prePrompt.approved'] === 'Aprobado. Preparando tu clave de firma; puede tardar varios segundos. Todavía no se ha firmado nada.' &&
        block(enSrc) && block(esSrc) && guardSrc.includes("if (stage === 'approved') return t('aa.prePrompt.approved');"));
    check('phase 29 item 1 (b) (mutant): a loose entry after the phase 29 item 1 (b) block is refused',
      !block(esSrc.replace('  // ---- END phase 29 item 1 (b) ----\n', "  // ---- END phase 29 item 1 (b) ----\n  'x.loose': 'Suelto',\n")));
  }
  // Phase 29 item 2, slice p29-G: the guard's lines, the bundlers' refusals and the pending card's two lines, English
  // exact for the sentences the report quotes, every Spanish draft present with the English placeholders, in one
  // delimited block at the end of each table. The refusals after the bundler say only that nothing was sent (the
  // operation was signed); the guard's unsigned forms say nothing was signed or sent. No user-facing line names a
  // "nonce" or a "lane".
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const aaSrc = readFileSync(join(APP, 'src/wallet/aa.ts'), 'utf8');
    const pendingSrc = readFileSync(join(APP, 'src/wallet/pending-transactions.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 29 item 2, slice p29-G:');
      const e = src.lastIndexOf('// ---- END phase 29 item 2, slice p29-G ----');
      return b > 0 && e > b && P29_LANES_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p29-G: the guard\'s refusal sentence (exact English)',
      en['aa.lane.busy'] === 'An earlier operation from this account is still waiting to be included. Check it under Activity and try again once it is included. Nothing was signed or sent.');
    check('slice p29-G: every id has a Spanish draft (not the English text) with the same placeholders',
      P29_LANES_NEW.every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    const refused = P29_LANES_NEW.filter((id) => id.startsWith('aa.refused.') && !id.endsWith('Title'));
    check('slice p29-G: each bundler-refusal sentence says nothing was sent and never that nothing was signed (English and Spanish)',
      refused.length === 5 && refused.every((id) => en[id].includes('Nothing was sent.') && !/nothing was signed|not signed/i.test(en[id]) && /no se envió nada/i.test(es[id]) && !/no se firmó|no se ha firmado/i.test(es[id])));
    check('slice p29-G: the unsigned guard lines say nothing was signed or sent; the signed forms only that nothing was sent',
      ['aa.lane.busy', 'aa.lane.unchecked'].every((id) => en[id].includes('Nothing was signed or sent.')) &&
        ['aa.lane.busySigned', 'aa.lane.uncheckedSigned'].every((id) => en[id].includes('Nothing was sent.') && !/signed or sent/i.test(en[id])));
    check('slice p29-G: no user-facing line names a nonce or a lane (English and Spanish)',
      P29_LANES_NEW.every((id) => !/\bnonce|\blane|\bcarril/i.test(en[id] + ' ' + es[id])));
    check('slice p29-G: one delimited block at the end of each table, every id used by wallet/aa.ts or wallet/pending-transactions.ts',
      block(enSrc) && block(esSrc) && P29_LANES_NEW.every((id) => aaSrc.includes(`'${id}'`) || pendingSrc.includes(`'${id}'`)));
    check('slice p29-G (mutant): a loose entry after the slice p29-G block is refused',
      !block(enSrc.replace('  // ---- END phase 29 item 2, slice p29-G ----\n', "  // ---- END phase 29 item 2, slice p29-G ----\n  'x.loose': 'Loose',\n")));
    check('slice p29-G (mutant): an id taken out of the block is refused',
      !block(esSrc.replace("  'pending.userop.couldStillBeIncluded':", "  'pending.userop.couldStillBeIncludedX':")));
  }
  // Phase 29 item 2, slice p29-H: the parallel-send lines, English exact for the sentences the report quotes, every
  // Spanish draft present with the English placeholders, in one delimited block at the end of each table, each id used
  // by wallet/aa.ts. Every refusal says nothing was signed; none names a "nonce" or a "lane"; the cap sentences say
  // "four", which is the cap the code enforces (wallet/lanes.ts MAX_WAITING_PER_ACCOUNT, checked in check-lanes.mjs).
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const aaSrc = readFileSync(join(APP, 'src/wallet/aa.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 29 item 2, slice p29-H:');
      const e = src.lastIndexOf('// ---- END phase 29 item 2, slice p29-H ----');
      return b > 0 && e > b && P29H_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p29-H: the cap refusal (exact English)',
      en['aa.lanes.full'] === 'Four operations from this account are already waiting to be included, which is as many as can wait at the same time. Try again when one of them is included (Activity shows them). Nothing was signed or sent.');
    check('slice p29-H: the Review line of a parallel send (exact English)',
      en['aa.lanes.alongside'] === 'An earlier operation from this account is still waiting to be included. This one goes out alongside it, and either of them may be included first.');
    check('slice p29-H: every id has a Spanish draft (not the English text) with the same placeholders',
      P29H_NEW.every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    check('slice p29-H: every refusal sentence says nothing was signed (English and Spanish)',
      ['aa.lanes.full', 'aa.lanes.resendMoved', 'aa.lanes.resendSameWay', 'aa.lanes.tokenReserved', 'aa.lanes.wrongWay', 'aa.lanes.wrongPlace']
        .every((id) => /Nothing was signed/.test(en[id]) && /No se firmó/.test(es[id])));
    check('slice p29-H: no user-facing line names a nonce or a lane (English and Spanish)',
      P29H_NEW.every((id) => !/\bnonce|\blane|\bcarril/i.test(en[id] + ' ' + es[id])));
    check('slice p29-H: the cap sentences say four (English and Spanish)',
      /^Four operations/.test(en['aa.lanes.full']) && /^Four operations/.test(en['aa.lanes.fullTitle']) && /cuatro operaciones/.test(es['aa.lanes.full']) && /cuatro operaciones/.test(es['aa.lanes.fullTitle']));
    check('slice p29-H: one delimited block at the end of each table, every id used by wallet/aa.ts',
      block(enSrc) && block(esSrc) && P29H_NEW.every((id) => aaSrc.includes(`'${id}'`)));
    check('slice p29-H (mutant): a loose entry after the slice p29-H block is refused',
      !block(enSrc.replace('  // ---- END phase 29 item 2, slice p29-H ----\n', "  // ---- END phase 29 item 2, slice p29-H ----\n  'x.loose': 'Loose',\n")));
    check('slice p29-H (mutant): an id taken out of the block is refused',
      !block(esSrc.replace("  'aa.lanes.wrongPlace':", "  'aa.lanes.wrongPlaceX':")));
  }
  // Phase 29 item 2, slice p29-J: the Review line of a send that takes a dropped operation's place and the base-unit
  // form of a reserved token amount, English exact, every Spanish draft present with the English placeholders, in one
  // delimited block at the end of each table, each id used by wallet/aa.ts; no "nonce" or "lane". The changed token
  // sentence of slice p29-H keeps its id and its block, now with amounts that carry their own unit.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const aaSrc = readFileSync(join(APP, 'src/wallet/aa.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 29 item 2, slice p29-J:');
      const e = src.lastIndexOf('// ---- END phase 29 item 2, slice p29-J ----');
      return b > 0 && e > b && P29J_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p29-J: the Review line of a send that takes a dropped operation\'s place (exact English)',
      en['aa.lanes.takesDroppedPlace'] === 'An earlier operation from this account, {hash}, listed under Pending on this phone in Activity, has not been included and is most likely dropped. This send takes its place in the account’s order, so only one of the two can be included: once this send is included, the earlier one can never be included.');
    check('slice p29-J: the reserved token sentence and the base-unit form (exact English); the sentence carries no unit of its own',
      en['aa.lanes.tokenReserved'] === 'Part of this account’s {symbol} is set aside for its operations that are still waiting to be included: {reserved}. At most {available} can be sent now. Nothing was signed or sent.' &&
        en['aa.lanes.baseUnits'] === '{amount} base units' && !/base units|unidades base/.test(en['aa.lanes.tokenReserved'] + es['aa.lanes.tokenReserved']));
    check('slice p29-J: every id has a Spanish draft (not the English text) with the same placeholders',
      [...P29J_NEW, 'aa.lanes.tokenReserved'].every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    check('slice p29-J: no user-facing line names a nonce or a lane (English and Spanish)',
      P29J_NEW.every((id) => !/\bnonce|\blane|\bcarril/i.test(en[id] + ' ' + es[id])));
    check('slice p29-J: one delimited block at the end of each table, every id used by wallet/aa.ts',
      block(enSrc) && block(esSrc) && P29J_NEW.every((id) => aaSrc.includes(`'${id}'`)));
    check('slice p29-J (mutant): a loose entry after the slice p29-J block is refused',
      !block(enSrc.replace('  // ---- END phase 29 item 2, slice p29-J ----\n', "  // ---- END phase 29 item 2, slice p29-J ----\n  'x.loose': 'Loose',\n")));
    check('slice p29-J (mutant): an id taken out of the block is refused',
      !block(esSrc.replace("  'aa.lanes.baseUnits':", "  'aa.lanes.baseUnitsX':")));
  }
  // Phase 31 item 2, slice p31-2: the review lines of a grant a dApp requests through ERC-7715, in one delimited block
  // at the end of each table, every Spanish draft present with the English placeholders, each id used by
  // wallet/sessions.ts. The English is pinned in check-sessions.mjs.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sessionsSrc = readFileSync(join(APP, 'src/wallet/sessions.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 31 item 2, slice p31-2:');
      const e = src.lastIndexOf('// ---- END phase 31 item 2, slice p31-2 ----');
      return b > 0 && e > b && P31_2_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p31-2: every id has a Spanish draft (not the English text) with the same placeholders',
      P31_2_NEW.every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    check('slice p31-2: one delimited block at the end of each table, every id used by wallet/sessions.ts',
      block(enSrc) && block(esSrc) && P31_2_NEW.every((id) => sessionsSrc.includes(`'${id}'`)));
    check('slice p31-2 (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.perm.amountOnly':", "  'wc.perm.amountOnlyX':")));
  }
  // Phase 31 item 2, slice p31-2b: the review line of an NFT safe transfer with no amount to cap and the proof screen's
  // refusal of a 32-byte challenge, in their own delimited block after slice p31-2's, each Spanish draft present with
  // the English placeholders, each id used by its module (wallet/sessions.ts, wallet/proof.ts). The English is pinned in
  // check-sessions.mjs and check-proof.mjs.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sessionsSrc = readFileSync(join(APP, 'src/wallet/sessions.ts'), 'utf8');
    const proofSrc = readFileSync(join(APP, 'src/wallet/proof.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 31 item 2, slice p31-2b:');
      const e = src.lastIndexOf('// ---- END phase 31 item 2, slice p31-2b ----');
      return b > 0 && e > b && P31_2B_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p31-2b: each id has a Spanish draft (not the English text) with the same placeholders',
      P31_2B_NEW.every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    check('slice p31-2b: one delimited block at the end of each table, each id used by its module (wallet/sessions.ts, wallet/proof.ts)',
      block(enSrc) && block(esSrc) && sessionsSrc.includes("'wc.perm.recipientNoAmount'") && proofSrc.includes("t('proof.refuse.hashLength')"));
    check('slice p31-2b (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.perm.recipientNoAmount':", "  'wc.perm.recipientNoAmountX':")) &&
        !block(esSrc.replace("  'proof.refuse.hashLength':", "  'proof.refuse.hashLengthX':")));
  }
  // Phase 31 item 3, slice p31-3: the revoke confirm's three lines, in their own delimited block after slice p31-2b's,
  // each Spanish draft present with the English placeholders, each id used by wallet/sessions.ts. The English is pinned
  // in check-lanes.mjs.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sessionsSrc = readFileSync(join(APP, 'src/wallet/sessions.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 31 item 3, slice p31-3:');
      const e = src.lastIndexOf('// ---- END phase 31 item 3, slice p31-3 ----');
      return b > 0 && e > b && P31_3_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p31-3: each id has a Spanish draft (not the English text) with the same placeholders',
      P31_3_NEW.every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    check('slice p31-3: one delimited block at the end of each table, each id used by wallet/sessions.ts',
      block(enSrc) && block(esSrc) && P31_3_NEW.every((id) => sessionsSrc.includes(`'${id}'`)));
    check('slice p31-3 (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'sessions.revoke.followsInstall':", "  'sessions.revoke.followsInstallX':")) &&
        !block(esSrc.replace("  'sessions.revoke.takesDroppedPlace':", "  'sessions.revoke.takesDroppedPlaceX':")));
  }
  // Phase 31 item 3, slice p31-3b: the direct revocation's lines, in their own delimited block after slice p31-3's,
  // each Spanish draft present with the English placeholders, each id used by wallet/sessions.ts or the Sessions
  // screen. The English is pinned in check-direct-revoke.mjs.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const users = readFileSync(join(APP, 'src/wallet/sessions.ts'), 'utf8') + readFileSync(join(APP, 'src/screens/SessionsScreen.tsx'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 31 item 3, slice p31-3b:');
      const e = src.lastIndexOf('// ---- END phase 31 item 3, slice p31-3b ----');
      return b > 0 && e > b && P31_3B_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check('slice p31-3b: each id has a Spanish draft (not the English text) with the same placeholders',
      P31_3B_NEW.every((id) => typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
    check('slice p31-3b: one delimited block at the end of each table, each id used by wallet/sessions.ts or the Sessions screen',
      block(enSrc) && block(esSrc) && P31_3B_NEW.every((id) => users.includes(`'${id}'`)));
    check('slice p31-3b (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'sessions.direct.offer':", "  'sessions.direct.offerX':")) &&
        !block(esSrc.replace("  'sessions.direct.refuse.installPending':", "  'sessions.direct.refuse.installPendingX':")));
  }
  // Phase 31 step 7, slice p31-7: the signing smart account's row, in its own delimited block after slice p31-3b's,
  // with its Spanish draft, used by the approval sheet.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sheet = readFileSync(join(APP, 'src/components/WcApprovalSheet.tsx'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 31 step 7, slice p31-7:');
      const e = src.lastIndexOf('// ---- END phase 31 step 7, slice p31-7 ----');
      return b > 0 && e > b && P31_7_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p31-7: the English and the Spanish draft of the signing smart account\'s row',
      en['wc.signingSmart'] === 'Signing smart account' && es['wc.signingSmart'] === 'Cuenta inteligente que firma');
    check('slice p31-7: one delimited block at the end of each table; the sheet uses the row by its English',
      block(enSrc) && block(esSrc) && sheet.includes('<Field label="Signing smart account"'));
    check('slice p31-7 (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.signingSmart':", "  'wc.signingSmartX':")) && !block(esSrc.replace("  'wc.signingSmart':", "  'wc.signingSmartX':")));
  }
  // Phase 32, slice p32-1i: the first-interaction sentence for a sender whose transfers travel in a bundler's
  // transaction, in its own delimited block at the end of each table, with its Spanish draft, used by wallet/risk.ts.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const riskSrc = readFileSync(join(APP, 'src/wallet/risk.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 32, slice p32-1i:');
      const e = src.lastIndexOf('// ---- END phase 32, slice p32-1i ----');
      return b > 0 && e > b && P32_1I_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p32-1i: the English and the Spanish draft of the sentence; both keep the advice to check every character',
      en['risk.first.submittedByOthers'] === 'The wallet cannot tell whether you have sent to this address before: anyone can fake the record of a token transfer, so the wallet trusts such a record only in a transaction your account sent itself, and transfers made through a bundler are in the bundler’s transaction. Treat this as your first time sending to it and double-check every character of the address.' &&
        es['risk.first.submittedByOthers'] === 'La billetera no puede saber si ya has enviado antes a esta dirección: cualquiera puede falsificar el registro de una transferencia de tokens, así que la billetera solo se fía de ese registro en una transacción que tu cuenta envió ella misma, y las transferencias hechas a través de un bundler van en la transacción del bundler. Trátalo como la primera vez que le envías algo y revisa cada carácter de la dirección.' &&
        en['risk.first.submittedByOthers'].endsWith('double-check every character of the address.') && es['risk.first.submittedByOthers'].endsWith('revisa cada carácter de la dirección.'));
    check('slice p32-1i: one delimited block at the end of each table; wallet/risk.ts names the id',
      block(enSrc) && block(esSrc) && riskSrc.includes("t('risk.first.submittedByOthers')"));
    check('slice p32-1i (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'risk.first.submittedByOthers':", "  'risk.first.submittedByOthersX':")) && !block(esSrc.replace("  'risk.first.submittedByOthers':", "  'risk.first.submittedByOthersX':")));
  }
  // Phase 32, slice p32-1k: the three lines of the approval sheet's footer, in their own delimited block at the end of
  // each table, with their Spanish drafts, used by components/WcApprovalSheet.tsx.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sheetSrc = readFileSync(join(APP, 'src/components/WcApprovalSheet.tsx'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 32, slice p32-1k:');
      const e = src.lastIndexOf('// ---- END phase 32, slice p32-1k ----');
      return b > 0 && e > b && P32_1K_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p32-1k: the English lines and their Spanish drafts',
      en['wc.reach.end'] === 'Scroll to the end of this request to approve it.' &&
        en['wc.reach.top'] === 'This request changed while it was open. Scroll back up to its top to approve it.' &&
        en['wc.reach.both'] === 'This request changed while it was open. Scroll back up to its top, then down to its end, to approve it.' &&
        es['wc.reach.end'] === 'Desplaza esta solicitud hasta el final para poder aprobarla.' &&
        es['wc.reach.top'] === 'Esta solicitud cambió mientras estaba abierta. Desplázala de nuevo hasta el principio para poder aprobarla.' &&
        es['wc.reach.both'] === 'Esta solicitud cambió mientras estaba abierta. Desplázala de nuevo hasta el principio y después hasta el final para poder aprobarla.');
    check('slice p32-1k: one delimited block at the end of each table; the sheet names the three ids in one table of its own',
      block(enSrc) && block(esSrc) &&
        sheetSrc.includes("const REACH_LINE_IDS = {\n  end: 'wc.reach.end',\n  top: 'wc.reach.top',\n  both: 'wc.reach.both',\n} as const;") &&
        sheetSrc.includes('t(REACH_LINE_IDS[reach.missing])'));
    check('slice p32-1k (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.reach.top':", "  'wc.reach.topX':")) && !block(esSrc.replace("  'wc.reach.both':", "  'wc.reach.bothX':")));
  }
  // Phase 32, slice p32-7e: the sent view's line for a dApp whose name the app does not have, in its own delimited block
  // at the end of each table, with its Spanish draft, used by components/WcApprovalSheet.tsx in place of "Sent for {name}."
  // when the name is the controller's fallback (wallet/wc-sent.ts, WC_UNKNOWN_DAPP_NAME).
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sheetSrc = readFileSync(join(APP, 'src/components/WcApprovalSheet.tsx'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 32, slice p32-7e:');
      const e = src.lastIndexOf('// ---- END phase 32, slice p32-7e ----');
      return b > 0 && e > b && P32_7E_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p32-7e: the English line and its Spanish draft; neither has a placeholder for the name',
      en['wc.sent.forUnknown'] === 'Sent for a dApp whose name is not known.' &&
        es['wc.sent.forUnknown'] === 'Enviado a petición de una dApp cuyo nombre no se conoce.' &&
        !/\{/.test(en['wc.sent.forUnknown']) && !/\{/.test(es['wc.sent.forUnknown']));
    check('slice p32-7e: one delimited block at the end of each table; the sent view uses the line exactly when the name is the fallback, and "Sent for {name}." otherwise',
      block(enSrc) && block(esSrc) &&
        sheetSrc.includes("{result.dappName === WC_UNKNOWN_DAPP_NAME ? t('wc.sent.forUnknown') : t('wc.sent.for', { name: result.dappName })}"));
    check('slice p32-7e (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.sent.forUnknown':", "  'wc.sent.forUnknownX':")) && !block(esSrc.replace("  'wc.sent.forUnknown':", "  'wc.sent.forUnknownX':")));
  }
  // Phase 32, slice p32-7i: the approval sheet's line while an earlier answer is still being carried out, in its own
  // delimited block at the end of each table, with its Spanish draft, used by components/WcApprovalSheet.tsx.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sheetSrc = readFileSync(join(APP, 'src/components/WcApprovalSheet.tsx'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 32, slice p32-7i:');
      const e = src.lastIndexOf('// ---- END phase 32, slice p32-7i ----');
      return b > 0 && e > b && P32_7I_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p32-7i: the English line and its Spanish draft; both say that Reject works and what to do if the line stays',
      en['wc.wait.earlier'] === 'The wallet is still carrying out your answer to an earlier request, so this one cannot be approved yet. Reject works now. If this line stays for several minutes, check Activity for anything that was sent, then close the app and open it again.' &&
        es['wc.wait.earlier'] === 'La billetera todavía está llevando a cabo tu respuesta a una solicitud anterior, así que esta aún no se puede aprobar. Rechazar funciona ya. Si esta línea sigue aquí varios minutos, revisa en Actividad si algo se envió y después cierra la aplicación y ábrela de nuevo.' &&
        en['wc.wait.earlier'].includes(`${en['common.reject']} works now`) && es['wc.wait.earlier'].includes(`${es['common.reject']} funciona ya`) &&
        en['wc.wait.earlier'].includes(en['home.link.activity']) && es['wc.wait.earlier'].includes(es['home.link.activity']));
    check('slice p32-7i: one delimited block at the end of each table; the sheet draws the line only while an earlier answer is running, holds its approving buttons back with it, and refuses a tap that arrives before the render',
      block(enSrc) && block(esSrc) &&
        sheetSrc.includes("const waitLine = earlierAnswerRunning ? t('wc.wait.earlier') : null;") &&
        sheetSrc.includes('const approveLocked = identityLocked || !reach.allowed || earlierAnswerRunning;') &&
        sheetSrc.includes('if (!endReachedNow() || earlierAnswerRunning) return;') &&
        sheetSrc.includes('if (endReachedNow() && !earlierAnswerRunning) void onApprove(null, false, connectAs, undefined, identityAck);') &&
        sheetSrc.includes('{frame.waitLine !== null ? (') &&
        !/onReject=\{[^}]*earlierAnswerRunning/.test(sheetSrc));
    check('slice p32-7i (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.wait.earlier':", "  'wc.wait.earlierX':")) && !block(esSrc.replace("  'wc.wait.earlier':", "  'wc.wait.earlierX':")));
  }
  // Phase 33, slice p33-13: the sentence the USDC-fee worst-case hint adds when the maximum is one base unit, in its own
  // delimited block at the end of each table, with its Spanish draft, used by wallet/token-gas.ts erc7677WorstCaseHint.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const tgSrc = readFileSync(join(APP, 'src/wallet/token-gas.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 33, slice p33-13:');
      const e = src.lastIndexOf('// ---- END phase 33, slice p33-13 ----');
      return b > 0 && e > b && P33_13_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p33-13: the English sentence and its Spanish draft, each with the token symbol and the one-unit amount',
      en['tokenGas.erc7677.belowOneUnit'] === 'At this gas price that worst case is less than the smallest unit of {symbol}, so the maximum shown and approved is one smallest unit, {min} {symbol}, and that is the figure the final terms are checked against.' &&
        es['tokenGas.erc7677.belowOneUnit'] === 'Con este precio del gas, ese peor caso es menor que la unidad más pequeña de {symbol}, así que el máximo mostrado y aprobado es una unidad mínima, {min} {symbol}, y esa es la cifra con la que se comparan las condiciones finales.');
    check('slice p33-13: one delimited block at the end of each table; the hint adds the sentence only when the bound at the quote is 0',
      block(enSrc) && block(esSrc) &&
        tgSrc.includes("  if (tokenGas.erc7677?.boundAtQuote !== 0n) return hint;\n  const unit = t('tokenGas.erc7677.belowOneUnit', {"));
    check('slice p33-13 (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'tokenGas.erc7677.belowOneUnit':", "  'tokenGas.erc7677.belowOneUnitX':")) &&
        !block(esSrc.replace("  'tokenGas.erc7677.belowOneUnit':", "  'tokenGas.erc7677.belowOneUnitX':")));
  }
  // Phase 33, slice p33-21a: the second-attempt refusal for a transaction that no list on this phone holds, in its own
  // delimited block at the end of each table, with its Spanish draft, used by wallet/broadcast-outcome.ts
  // describeBroadcastOutcome for a BroadcastAlreadyHandedOverError whose `listed` is false.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const boSrc = readFileSync(join(APP, 'src/wallet/broadcast-outcome.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 33, slice p33-21a:');
      const e = src.lastIndexOf('// ---- END phase 33, slice p33-21a ----');
      return b > 0 && e > b && P33_21A_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('slice p33-21a: the English sentence equals the constant, names no list on this phone, and has a Spanish draft that names none either',
      en['broadcast.handedOverUnlisted'] === bcast.BROADCAST_ALREADY_HANDED_OVER_UNLISTED_SENTENCE &&
        en['broadcast.handedOverUnlisted'] === 'This transaction was already handed to the network endpoint once and whether it was accepted is still unknown, so this wallet did not hand it over a second time. Look the transaction up in a block explorer before sending anything again.' &&
        es['broadcast.handedOverUnlisted'] === 'Esta transacción ya se entregó una vez al punto de conexión de red y todavía no se sabe si se aceptó, así que esta billetera no la entregó una segunda vez. Busca la transacción en un explorador de bloques antes de volver a enviar nada.' &&
        !/Pending on this phone/.test(en['broadcast.handedOverUnlisted'] + es['broadcast.handedOverUnlisted']));
    check('slice p33-21a: one delimited block at the end of each table; the describer uses it only for an error whose listed is false',
      block(enSrc) && block(esSrc) &&
        boSrc.includes("const unlisted = (error as { listed?: unknown }).listed === false;\n    return { title: t('broadcast.handedOver.title'), detail: unlisted ? t('broadcast.handedOverUnlisted') : t('broadcast.handedOver') };"));
    const listedDefault = bcast.describeBroadcastOutcome(new bcast.BroadcastAlreadyHandedOverError('0x01'));
    const unlistedOne = bcast.describeBroadcastOutcome(new bcast.BroadcastAlreadyHandedOverError('0x01', { listed: false }));
    check('slice p33-21a: a refusal without the option keeps the listed sentence; with listed false it takes the unlisted one, both under the same title',
      listedDefault.detail === bcast.BROADCAST_ALREADY_HANDED_OVER_SENTENCE && unlistedOne.detail === bcast.BROADCAST_ALREADY_HANDED_OVER_UNLISTED_SENTENCE &&
        listedDefault.title === unlistedOne.title && new bcast.BroadcastAlreadyHandedOverError('0x01', { listed: false }).message === bcast.BROADCAST_ALREADY_HANDED_OVER_UNLISTED_SENTENCE);
    check('slice p33-21a (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'broadcast.handedOverUnlisted':", "  'broadcast.handedOverUnlistedX':")) &&
        !block(esSrc.replace("  'broadcast.handedOverUnlisted':", "  'broadcast.handedOverUnlistedX':")));
  }
  // Phase 33, slice p33-25b: the two sentences a screen reader is told on the approval sheet (when a request sheet opens,
  // and when its approving button becomes available), in their own delimited block at the end of each table, with their
  // Spanish drafts, used by src/a11y.ts (sheetOpeningSpokenLabel) and components/WcApprovalSheet.tsx (ApproveButton).
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const a11ySrc = readFileSync(join(APP, 'src/a11y.ts'), 'utf8');
    const sheetSrc = readFileSync(join(APP, 'src/components/WcApprovalSheet.tsx'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN phase 33, slice p33-25b:');
      const e = src.lastIndexOf('// ---- END phase 33, slice p33-25b ----');
      return b > 0 && e > b && P33_25B_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const ph = (x) => (x.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    check('slice p33-25b: the English sentences and their Spanish drafts, with the same placeholders',
      en['wc.sheet.opening'] === 'New request: {title}. {line}' && es['wc.sheet.opening'] === 'Nueva solicitud: {title}. {line}' &&
        en['wc.approve.available'] === '{button} is available now.' && es['wc.approve.available'] === '{button} ya está disponible.' &&
        P33_25B_NEW.every((id) => ph(en[id]) === ph(es[id])));
    check('slice p33-25b: one delimited block at the end of each table; each id is used where the slice says',
      block(enSrc) && block(esSrc) && a11ySrc.includes("t('wc.sheet.opening', { title, line })") &&
        sheetSrc.includes("t('wc.approve.available', { button: shownTitle })"));
    check('slice p33-25b (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'wc.sheet.opening':", "  'wc.sheet.openingX':")) && !block(esSrc.replace("  'wc.approve.available':", "  'wc.approve.availableX':")));
  }
  // The sentence of a change to the account list refused because the stored record cannot be read by this version of
  // the app, in its own delimited block at the end of each table, with its Spanish draft, used by wallet/accounts.ts.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const accountsSrc = readFileSync(join(APP, 'src/wallet/accounts.ts'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN the account list that this version of the app cannot read:');
      const e = src.lastIndexOf('// ---- END the account list that this version of the app cannot read ----');
      return b > 0 && e > b && ACCOUNTS_UNREADABLE_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    check('the unreadable account list: the English sentence and its Spanish draft',
      en['accounts.listUnreadable'] === 'The account list saved on this phone cannot be read by this version of the app, so it was left as it is and nothing was changed. Settings → Accounts says what can be done.' &&
        es['accounts.listUnreadable'] === 'Esta versión de la app no puede leer la lista de cuentas guardada en este teléfono, así que se dejó como estaba y no se cambió nada. Ajustes → Cuentas explica qué se puede hacer.');
    check('the unreadable account list: the sentence of a reset refused because storage could not be read, and its Spanish draft',
      en['accounts.storageReadFailed'] === 'The saved account list could not be read from the storage of this phone just now, so it was not reset and nothing was changed. Try again, or close the app and open it again.' &&
        es['accounts.storageReadFailed'] === 'No se pudo leer ahora mismo la lista de cuentas guardada en el almacenamiento de este teléfono, así que no se restableció y no se cambió nada. Inténtalo de nuevo, o cierra la app y vuelve a abrirla.');
    check('the unreadable account list: one delimited block at the end of each table; the id is used by wallet/accounts.ts',
      block(enSrc) && block(esSrc) && accountsSrc.includes("t('accounts.listUnreadable')") && accountsSrc.includes("t('accounts.storageReadFailed')"));
    check('the unreadable account list (mutant): an id taken out of the block is refused',
      !block(enSrc.replace("  'accounts.listUnreadable':", "  'accounts.listUnreadableX':")) && !block(esSrc.replace("  'accounts.listUnreadable':", "  'accounts.listUnreadableX':")) &&
        !block(enSrc.replace("  'accounts.storageReadFailed':", "  'accounts.storageReadFailedX':")) && !block(esSrc.replace("  'accounts.storageReadFailed':", "  'accounts.storageReadFailedX':")));
  }
  // The way out of an account list that cannot be read (Settings → Accounts): the warning, the reset button, its
  // confirmation and its outcomes, each in English with its Spanish draft, in their own delimited block at the end of
  // each table, and each used by components/AccountsSection.tsx.
  {
    const enSrc = readFileSync(join(APP, 'src/i18n/en.ts'), 'utf8');
    const esSrc = readFileSync(join(APP, 'src/i18n/es.ts'), 'utf8');
    const sectionSrc = readFileSync(join(APP, 'src/components/AccountsSection.tsx'), 'utf8');
    const block = (src) => {
      const b = src.lastIndexOf('// ---- BEGIN the way out of an account list that this version of the app cannot read:');
      const e = src.lastIndexOf('// ---- END the way out of an account list that this version of the app cannot read ----');
      return b > 0 && e > b && ACCOUNTS_RESET_NEW.every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
        ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
    };
    const WANT = {
      'accounts.unreadable.notice': [
        'The saved account list could not be read. It is damaged, or a newer version of the app saved it. The list below shows your first account and what the app could rebuild: imported keys and multisigs. Nothing is written over the saved list until you reset it. If a newer version of the app saved it, updating the app is the other way out.',
        'No se pudo leer la lista de cuentas guardada. Está dañada o la guardó una versión más reciente de la app. La lista de abajo muestra tu primera cuenta y lo que la app pudo reconstruir: las claves importadas y las cuentas multifirma. No se escribe nada sobre la lista guardada hasta que la restablezcas. Si la guardó una versión más reciente de la app, actualizar la app es la otra salida.',
      ],
      'accounts.unreadable.resetEffect': [
        'A reset loses the names you gave accounts, which accounts were hidden, your watch-only accounts and the further accounts you added from your recovery phrase. Those can be added again with Add account and come back with the same addresses. A reset deletes no key: your recovery phrase, imported keys and multisigs stay, and no funds move.',
        'Al restablecerla se pierden los nombres que diste a las cuentas, qué cuentas estaban ocultas, tus cuentas de solo lectura y las demás cuentas que añadiste desde tu frase de recuperación. Esas se pueden volver a añadir con Añadir una cuenta y vuelven con las mismas direcciones. No se elimina ninguna clave: tu frase de recuperación, las claves importadas y las cuentas multifirma se conservan, y no se mueve ningún fondo.',
      ],
      'accounts.reset.button': ['Reset account list', 'Restablecer la lista de cuentas'],
      'accounts.reset.title': ['Reset the account list?', '¿Restablecer la lista de cuentas?'],
      'accounts.reset.body': ['{effect} This cannot be undone.', '{effect} No se puede deshacer.'],
      'accounts.reset.done.title': ['Account list reset', 'Lista de cuentas restablecida'],
      'accounts.reset.done.body': [
        'The account list starts again from your first account, with your imported keys and multisigs. Add further accounts from your recovery phrase with Add account: they come back with the same addresses.',
        'La lista de cuentas vuelve a empezar desde tu primera cuenta, con tus claves importadas y tus cuentas multifirma. Añade las demás cuentas de tu frase de recuperación con Añadir una cuenta: vuelven con las mismas direcciones.',
      ],
      'accounts.reset.notNeeded': ['The saved account list can be read now, so it was not reset.', 'La lista de cuentas guardada ya se puede leer, así que no se restableció.'],
      'accounts.error.reset': ['Could not reset account list', 'No se pudo restablecer la lista de cuentas'],
    };
    const wrongIn = (enT, esT) => ACCOUNTS_RESET_NEW.filter((id) => !WANT[id] || enT[id] !== WANT[id][0] || esT[id] !== WANT[id][1]);
    const wrong = wrongIn(en, es);
    check(`the reset of an unreadable account list: all ${ACCOUNTS_RESET_NEW.length} sentences exist, English and Spanish exact`,
      wrong.length === 0 && Object.keys(WANT).length === ACCOUNTS_RESET_NEW.length, wrong.join(', '));
    // The English texts a Button title and a `run` title are looked up by (localize), the rest by id.
    const used = {
      'accounts.unreadable.notice': "t('accounts.unreadable.notice')",
      'accounts.unreadable.resetEffect': "t('accounts.unreadable.resetEffect')",
      'accounts.reset.button': 'title="Reset account list"',
      'accounts.reset.title': "t('accounts.reset.title')",
      'accounts.reset.body': "t('accounts.reset.body', { effect: t('accounts.unreadable.resetEffect') })",
      'accounts.reset.done.title': "t('accounts.reset.done.title')",
      'accounts.reset.done.body': "t('accounts.reset.done.body')",
      'accounts.reset.notNeeded': "t('accounts.reset.notNeeded')",
      'accounts.error.reset': "run('Could not reset account list',",
    };
    const unused = ACCOUNTS_RESET_NEW.filter((id) => !sectionSrc.includes(used[id]));
    check('the reset of an unreadable account list: one delimited block at the end of each table; each id is used by components/AccountsSection.tsx',
      block(enSrc) && block(esSrc) && unused.length === 0, unused.join(', '));
    check('the reset of an unreadable account list (mutants): an id taken out of the block is refused; a Spanish entry left in English, or missing, is caught',
      !block(enSrc.replace("  'accounts.reset.button':", "  'accounts.reset.buttonX':")) && !block(esSrc.replace("  'accounts.error.reset':", "  'accounts.error.resetX':")) &&
        ACCOUNTS_RESET_NEW.every((id) => wrongIn(en, { ...es, [id]: en[id] }).join() === id && wrongIn(en, { ...es, [id]: undefined }).join() === id));
  }
  // The entries of removable modules: each has a Spanish draft (not the English text) with the same placeholders.
  {
    const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    check(`removable modules: each of their ${REMOVABLE_MODULE_NEW.length} entries has a Spanish draft with the same placeholders`,
      REMOVABLE_MODULE_NEW.every((id) => typeof en[id] === 'string' && typeof es[id] === 'string' && es[id].length > 0 && es[id] !== en[id] && placeholders(es[id]) === placeholders(en[id])));
  }
  // Phase 26 item 4: the three account-removal lines about the pending list, English and Spanish exact, the placeholders
  // matching, and each one used by wallet/pending-transactions.ts.
  {
    const WANT_EN = {
      'accounts.remove.pendingForgotten': 'Its entries in the list of pending transactions on this phone are forgotten too, on every network, except where another account in this wallet has the same address.',
      'accounts.remove.pendingNotForgottenTitle': 'Pending list not updated',
      'accounts.remove.pendingNotForgotten': 'The account was removed, but its entries in the list of pending transactions on this phone could not be forgotten, so the risk overview may still list them. {reason}',
    };
    const WANT_ES = {
      'accounts.remove.pendingForgotten': 'Sus entradas en la lista de transacciones pendientes de este teléfono también se olvidan, en todas las redes, salvo donde otra cuenta de esta billetera tenga la misma dirección.',
      'accounts.remove.pendingNotForgottenTitle': 'Lista de pendientes sin actualizar',
      'accounts.remove.pendingNotForgotten': 'La cuenta se quitó, pero sus entradas en la lista de transacciones pendientes de este teléfono no se pudieron olvidar, así que el resumen de riesgos aún puede mostrarlas. {reason}',
    };
    const pendingSrc = readFileSync(join(APP, 'src/wallet/pending-transactions.ts'), 'utf8');
    const holes = (v) => (v.match(/\{[a-z]+\}/gi) ?? []).sort().join(',');
    const forgetOk = (e, sp) => PENDING_FORGET_NEW.every((id) => e[id] === WANT_EN[id] && sp[id] === WANT_ES[id] && holes(e[id]) === holes(sp[id]));
    check('phase 26 item 4: the three pending-list removal lines, English and Spanish exact, the placeholders matching, each used by pending-transactions.ts',
      forgetOk(en, es) && PENDING_FORGET_NEW.every((id) => pendingSrc.includes(`t('${id}'`)));
    check('…mutant caught: a Spanish removal line missing', !forgetOk(en, { ...es, 'accounts.remove.pendingForgotten': undefined }));
    check('…mutant caught: the English removal sentence changed by one character',
      !forgetOk({ ...en, 'accounts.remove.pendingForgotten': en['accounts.remove.pendingForgotten'].replace('every network', 'any network') }, es));
  }
  // Phase 25 item 3: the four gains-report lines, English and Spanish exact, no placeholders, and each one used by the panel.
  {
    const WANT_EN = {
      'pnl.export': 'Export gains report (.csv)',
      'pnl.export.note': 'Exports these figures as a .csv file through the share sheet: every counted purchase and sale with the price used, the totals, and every gap and assumption as a row of text. The file contains the account’s address, exact amounts and US dollar figures in clear text, even while Hide amounts is on. The figures are estimates for your information, not tax or accounting records. The temporary copy on this phone is deleted a minute after the share sheet closes.',
      'pnl.export.dialog': 'Save the gains report',
      'pnl.export.unavailable': 'Sharing files is not available on this device, so the gains report could not be exported.',
    };
    const WANT_ES = {
      'pnl.export': 'Exportar el informe de ganancias (.csv)',
      'pnl.export.note': 'Exporta estas cifras como un archivo .csv mediante el menú de compartir: cada compra y venta contada con el precio usado, los totales, y cada laguna y suposición como una fila de texto. El archivo contiene la dirección de la cuenta, los importes exactos y las cifras en dólares estadounidenses en texto legible, aunque Ocultar importes esté activado. Las cifras son estimaciones para tu información, no registros fiscales ni contables. La copia temporal en este teléfono se borra un minuto después de cerrarse el menú de compartir.',
      'pnl.export.dialog': 'Guardar el informe de ganancias',
      'pnl.export.unavailable': 'Compartir archivos no está disponible en este dispositivo, así que no se pudo exportar el informe de ganancias.',
    };
    const panelSrc = readFileSync(join(APP, 'src/screens/PortfolioViews.tsx'), 'utf8');
    const gainsOk = (e, sp) => GAINS_NEW.every((id) => e[id] === WANT_EN[id] && sp[id] === WANT_ES[id] && !/[{}]/.test(e[id]) && !/[{}]/.test(sp[id]));
    check('phase 25 item 3: the four gains-report lines, English and Spanish exact, with no placeholders',
      gainsOk(en, es) && GAINS_NEW.every((id) => panelSrc.includes(`t('${id}')`)));
    check('…mutant caught: a Spanish gains line missing', !gainsOk(en, { ...es, 'pnl.export.dialog': undefined }));
    check('…mutant caught: the English note changed by one character', !gainsOk({ ...en, 'pnl.export.note': en['pnl.export.note'].replace('Hide amounts', 'Hide amount') }, es));
  }
  // Phase 25 (pass p25-emu1): the ten ENS name-token lines, English and Spanish exact, the placeholders matching, and each one used
  // by wallet/nfts.ts or wallet/send-nft.ts.
  {
    const WANT_EN = {
      "nft.ens.collection": "ENS names (ENSv2 .eth registry)",
      "nft.ens.is": "This token is the ENS name {name} on {network}.",
      "nft.ens.isUnchecked": "This token is an ENS .eth name on {network}. Its name is not shown here: the name the indexer gave could not be checked against the token id.",
      "nft.ens.handover": "Sending it hands the name to the recipient: they get every right this account holds over it (to change its resolver and its subregistry, to give those rights to others, and to transfer it again), and this account keeps none of them.",
      "nft.ens.resolver": "The transfer does not change the name’s resolver or its records: the name keeps pointing where its resolver says (for a name registered in this wallet, at this account, through this account’s own resolver) until the recipient sets another resolver, and until then whoever controls that resolver can still change where the name points. Until then the Home screen and the Wallet handle screen may also keep showing it as this account’s ENS name.",
      "nft.ens.expiry": "The registry reports that the name expires on {date}. The transfer does not change that, and anyone can renew a .eth name by paying ENS’s registrar.",
      "nft.ens.expired": "The registry reports that this name expired on {date}. An expired name cannot be transferred, so this send would fail.",
      "nft.ens.stale": "The registry reports that this token no longer stands for the name (ENSv2 gives a name a new token when its rights change or it is registered again), so this send would fail.",
      "nft.ens.reading": "Reading the name’s expiry from the registry…",
      "nft.ens.unread": "The name’s expiry could not be read from the registry just now.",
    };
    const WANT_ES = {
      "nft.ens.collection": "Nombres ENS (registro .eth de ENSv2)",
      "nft.ens.is": "Este token es el nombre ENS {name} en {network}.",
      "nft.ens.isUnchecked": "Este token es un nombre .eth de ENS en {network}. Su nombre no se muestra aquí: el nombre que dio el indexador no se pudo comprobar con el ID del token.",
      "nft.ens.handover": "Enviarlo entrega el nombre al destinatario: recibe todos los derechos que esta cuenta tiene sobre él (cambiar su resolutor y su subregistro, dar esos derechos a otros y volver a transferirlo), y esta cuenta no conserva ninguno.",
      "nft.ens.resolver": "La transferencia no cambia el resolutor del nombre ni sus registros: el nombre sigue apuntando a donde dice su resolutor (para un nombre registrado en esta billetera, a esta cuenta, mediante el resolutor propio de esta cuenta) hasta que el destinatario ponga otro resolutor, y hasta entonces quien controle ese resolutor puede seguir cambiando a dónde apunta el nombre. Hasta entonces, la pantalla de inicio y la pantalla del alias de billetera también pueden seguir mostrándolo como el nombre ENS de esta cuenta.",
      "nft.ens.expiry": "El registro indica que el nombre caduca el {date}. La transferencia no cambia eso, y cualquiera puede renovar un nombre .eth pagando al registrador de ENS.",
      "nft.ens.expired": "El registro indica que este nombre caducó el {date}. Un nombre caducado no se puede transferir, así que este envío fallaría.",
      "nft.ens.stale": "El registro indica que este token ya no representa el nombre (ENSv2 da un token nuevo a un nombre cuando cambian sus derechos o se vuelve a registrar), así que este envío fallaría.",
      "nft.ens.reading": "Leyendo la caducidad del nombre en el registro…",
      "nft.ens.unread": "No se pudo leer ahora la caducidad del nombre en el registro.",
    };
    const ph = (x) => (x.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join();
    const nftSrc = readFileSync(join(APP, 'src/wallet/nfts.ts'), 'utf8') + readFileSync(join(APP, 'src/wallet/send-nft.ts'), 'utf8');
    const ensOk = (e, sp) => NFT_ENS_NEW.every((id) => e[id] === WANT_EN[id] && sp[id] === WANT_ES[id] && ph(e[id]) === ph(sp[id]));
    check('pass p25-emu1: the ten ENS name-token lines, English and Spanish exact, placeholders matching, each used through t()',
      ensOk(en, es) && NFT_ENS_NEW.every((id) => nftSrc.includes(`t('${id}'`)));
    check('…mutant caught: a Spanish name-token line missing', !ensOk(en, { ...es, 'nft.ens.handover': undefined }));
    check('…mutant caught: a placeholder dropped from a Spanish line', !ensOk(en, { ...es, 'nft.ens.is': es['nft.ens.is'].replace('{name}', 'el nombre') }));
  }
  check('the changed entries are exactly the transaction-notes line (reworded for the records backup), the watch-only notice (reworded for the off-line signer), the bridge readiness reason (CCTP sent, phase 23), the records-backup note (smart-account recovery records, pass p23-build) the three CCTP time sentences (the measured spread, pass p23-bridge-recheck) and the inbox intro and empty line (what is listed, phase 24 item 4) and the inbox PIN note and the two inbox link hints (the same rewording, the Solana-pass fix slice) and the smart-account worst-case sentence (the gas-estimate margin, phase 29 item 1 (a)), each with its reason',
    JSON.stringify(Object.keys(FIXTURE.changed ?? {})) === JSON.stringify(['activity.note.privacy', 'notice.watchOnly', 'readiness.bridge.reason', 'recordsBackup.what', ...CCTP_TIME_CHANGED, ...INBOX_WORDING_CHANGED, ...INBOX_NOTES_CHANGED, ...AA_MARGIN_CHANGED]) &&
      AA_MARGIN_CHANGED.every((id) => typeof FIXTURE.changed[id].why === 'string' && FIXTURE.changed[id].why.length > 0) &&
      en['activity.note.privacy'] === 'Notes are kept on this phone and are not sent anywhere. They are deleted when the wallet is wiped. A records backup (Settings → Records backup) includes them, and your recovery phrase restores them from it. Hide amounts does not hide them.');
  // Pass p22a: the shared watch-only notice no longer says the wallet cannot
  // send for the address (the off-line signer screen prepares sends for it,
  // and showed the notice right above saying so); the Spanish line follows.
  check('…the watch-only notice (exact): cannot sign, swap or recover; a send can be prepared with "Send with an off-line signer", in both languages, and never "cannot send"',
    en['notice.watchOnly'] === 'Watch-only: this wallet can show this address but holds no key for it, so it cannot sign, swap or recover anything for it. A send on an Ethereum network can still be prepared with "Send with an off-line signer" and signed by an off-line signer that holds its key.' &&
      en['notice.watchOnly'].includes(`"${en['home.link.coldSign']}"`) && !/cannot send/.test(en['notice.watchOnly']) &&
      es['notice.watchOnly'].includes(`«${es['home.link.coldSign']}»`) && !/No puede enviar/i.test(es['notice.watchOnly']));
  check('…mutant caught (p22a): the old notice that said it cannot send',
    fixtureProblems({ ...en, 'notice.watchOnly': FIXTURE.changed['notice.watchOnly'].before }, FIXTURE).length === 1);
  // Phase 23 item 4: the bridge readiness reason says CCTP has been sent on
  // the test networks (it said "has not yet sent one"); pass p23-mint: both
  // by script and through the Bridge screen (a burn and its mint, from the
  // regular account). The LayerZero sentences are kept byte for byte; the
  // Spanish follows.
  const BRIDGE_REASON_0A5BC7F = 'A bridge provider’s contracts and verifiers hold your coins while they move: on the test networks each LayerZero route through Stargate is checked by a single verifier operated by LayerZero Labs, and Stargate’s test pools can be paused by a key whose private part is public. Circle’s USDC transfers rest on Circle’s own two attesters and on Circle’s power to pause them, refuse addresses and replace the contracts; this wallet has sent two Circle CCTP Standard Transfers on the test networks, by script (Base Sepolia to Arbitrum Sepolia, and Ethereum Sepolia to Base Sepolia). This wallet offers bridging only on test networks, and its bridge path has not been tested as a real build on real phones.';
  const LZ_CLAUSE = 'A bridge provider’s contracts and verifiers hold your coins while they move: on the test networks each LayerZero route through Stargate is checked by a single verifier operated by LayerZero Labs, and Stargate’s test pools can be paused by a key whose private part is public. ';
  check('…the bridge readiness reason (phase 23 item 4, pass p23-mint): CCTP Standard Transfers sent by script and through the Bridge screen (the burn and its mint, from the regular account), the LayerZero sentences kept byte for byte, in both languages, never "has not yet sent one" nor "two … by script" alone',
    en['readiness.bridge.reason'] === FIXTURE.changed['readiness.bridge.reason'].en &&
      en['readiness.bridge.reason'].startsWith(LZ_CLAUSE) && BRIDGE_REASON_0A5BC7F.startsWith(LZ_CLAUSE) &&
      /has sent Circle CCTP Standard Transfers on the test networks both by script \(Base Sepolia to Arbitrum Sepolia, and Ethereum Sepolia to Base Sepolia\) and through its own Bridge screen \(Arbitrum Sepolia to Base Sepolia: the burn on 2026-10-26 and its mint on 2026-10-27, each sent from the regular account\)\./.test(en['readiness.bridge.reason']) &&
      !/has not yet sent one/.test(en['readiness.bridge.reason']) && !/has sent two Circle CCTP Standard Transfers on the test networks, by script/.test(en['readiness.bridge.reason']) &&
      /ha enviado transferencias estándar de Circle CCTP en las redes de prueba tanto mediante un script/.test(es['readiness.bridge.reason']) && /desde su propia pantalla Puente/.test(es['readiness.bridge.reason']));
  check('…mutant caught (phase 23 item 4): the old bridge reason',
    fixtureProblems({ ...en, 'readiness.bridge.reason': FIXTURE.changed['readiness.bridge.reason'].before }, FIXTURE).length === 1);
  check('…mutant caught (pass p23-mint): the 0a5bc7f reason ("two … by script") restored',
    fixtureProblems({ ...en, 'readiness.bridge.reason': BRIDGE_REASON_0A5BC7F }, FIXTURE).length === 1);
  // Pass p23-bridge-recheck: the CCTP time sentences give the spread of the
  // recorded attestation times (about 17 to 23 minutes so far) as measured,
  // not promised; the minutes are placeholders filled from the engine's record.
  check('…the three CCTP time sentences (pass p23-bridge-recheck): "about {fromMinutes} to {toMinutes} minutes after the burn in the measured runs" with "not a promise", never "about 17 minutes", in both languages, filled as 17 and 23',
    en['bridge.cctp.mintStep'].startsWith('After Circle’s attestation (about {fromMinutes} to {toMinutes} minutes after the burn in the measured runs, not a promise) the USDC is minted on {destination}') &&
      CCTP_TIME_CHANGED.every((id) => en[id] === FIXTURE.changed[id].en && /\{fromMinutes\} to \{toMinutes\} minutes after the burn in the measured runs/.test(en[id]) && /not a promise/.test(en[id]) && !/about 17 minutes/.test(en[id]) &&
        /unos \{fromMinutes\} a \{toMinutes\} minutos después de la quema/.test(es[id]) && /sin garantía/.test(es[id])) &&
      I.t('bridge.cctp.burnedBlock', { source: 'Base Sepolia', block: '51419841', fromMinutes: 17, toMinutes: 23 }) ===
        'Burned on Base Sepolia (block 51419841). Waiting for Circle’s attestation: it comes after the source chain’s hard finality, about 17 to 23 minutes after the burn in the measured runs (not a promise).');
  check('…mutant caught (pass p23-bridge-recheck): each old "about 17 minutes" sentence restored',
    CCTP_TIME_CHANGED.every((id) => fixtureProblems({ ...en, [id]: FIXTURE.changed[id].before }, FIXTURE).length === 1));
}

// Phase 23 item 8 (the fourth pass): two pieces of the old code the
// composites below are assembled with. The Developer hint was a constant in
// SettingsScreen.tsx (an IIFE over EVM_TEST_PROFILES with a listJoin helper);
// this is that code at commit a9998cc with its types removed and the profile
// table as a parameter. The PIN measurement's spoken platform line was the
// visible line rewritten word for word (pin-cost.ts at a9998cc).
function oldDeveloperHint(EVM_TEST_PROFILES) {
  function listJoin(items, conjunction) {
    return items.length > 1 ? `${items.slice(0, -1).join(', ')} ${conjunction} ${items[items.length - 1]}` : items.join('');
  }
  const nets = listJoin(EVM_TEST_PROFILES.map((p) => `${p.label} (chain id ${p.chainIdDecimal})`), 'or');
  const hosts = listJoin(
    EVM_TEST_PROFILES.map((p) => /^https:\/\/([^/]+)\//.exec(p.explorerTxBase)?.[1] ?? p.explorerTxBase),
    'or',
  );
  const kernel = EVM_TEST_PROFILES.filter((p) => p.kernelV33Verified).map((p) => p.label);
  const simple = EVM_TEST_PROFILES.filter((p) => p.aaPrefill !== null).map((p) => p.label);
  return (
    `Switches the app’s EVM chain to a test network — ${nets}, each paid in test ETH, or a test network you ` +
    'added under “Networks you added” below: balances, sends and WalletConnect run against the chosen ' +
    `network, as does the smart-account path on ${listJoin(kernel, 'and')} (the test networks where the ` +
    'Kernel v3.3 contracts were verified); an orange TESTNET banner ' +
    `replaces the mainnet warning, and explorer links go to ${hosts} (on a network you added, to the explorer ` +
    'you gave, if any). Each network keeps its own endpoint, ' +
    'indexer and Account Abstraction configuration — nothing is shared between mainnet and the test networks ' +
    'or between test networks, and choosing Off restores mainnet exactly as it was. The Account Abstraction ' +
    (simple.length > 0 ? `section pre-fills the verified SimpleAccountFactory on ${listJoin(simple, 'and')} and ` : 'section pre-fills ') +
    `the Kernel v3.3 factory on ${listJoin(kernel, 'and')}; the bundler URL still has to be pasted by you for ` +
    'each network, because bundler endpoints contain your own API key. Tracked ERC-20 tokens are kept per ' +
    'network too: each test network starts with the test tokens known for it (no value), and your mainnet ' +
    'token list is unchanged.'
  );
}
function oldSpoken(visible) {
  const parts = visible.replace(' development bundle (__DEV__): ', ' Development bundle: ').split(' · ').map((part) => part.trim());
  return `${parts.join('. ')}.`;
}

// The composites, assembled the old way from their pieces.
{
  const old = {
    'lock.tryAgain': ['Wrong PIN. Try again.', `${en['lock.pin.wrong']} ${en['lock.tryAgain']}`],
    'lock.tryAgain.second': ['Try again in 1 second.', I.t('lock.tryAgain.second')],
    'lock.tryAgain.seconds': [`Try again in ${30} second${'s'}.`, I.t('lock.tryAgain.seconds', { count: 30 })],
    'readiness.details.show': ['Details for reviewers ' + '(show)', en['readiness.details.show']],
    'readiness.details.hide': ['Details for reviewers ' + '(hide)', en['readiness.details.hide']],
    'home.footer.derived': [`${'Account 1'}'s addresses, derived on this device ` + 'from your recovery phrase (one phrase backs up every account from it).', I.t('home.footer.derived', { name: 'Account 1' })],
    'home.footer.derivedYours': [`${'Your'} addresses, derived on this device ` + 'from your recovery phrase (one phrase backs up every account from it).', en['home.footer.derivedYours']],
    'receive.smart.note': ['A separate address controlled by this account’s key. Funds sent here are spent with “Send from smart account”, and the smart account pays its own gas from them.', en['receive.smart.note']],
    'activity.row.received': [`${directionLabel('in')} transaction`, en['activity.row.received']],
    'activity.row.sent': [`${directionLabel('out')} transaction`, en['activity.row.sent']],
    'activity.row.self': [`${directionLabel('self')} transaction`, en['activity.row.self']],
    'send.passkey.hint': ['Signs with this phone’s passkey instead of your account key. The smart account (the sender) and its address stay the same, and it pays the gas from its own balance as usual. Off by default; the account key signs otherwise.', en['send.passkey.hint']],
    'send.token.intro': [`Sending ${'USDC'} (ERC-20 token, contract ${'0x1c7D4B19…'}${'7c3DE57238'}) from${' your smart account'}.`, I.t('send.token.intro', { symbol: 'USDC', contract: '0x1c7D4B19…7c3DE57238', from: I.t('send.token.fromSmart') })],
    'send.utxo.feeRate.one': [`${5} sat/vB (target: ${1} block${''})`, I.t('send.utxo.feeRate.one', { rate: 5 })],
    'send.utxo.feeRate': [`${5} sat/vB (target: ${6} block${'s'})`, I.t('send.utxo.feeRate', { rate: 5, blocks: 6 })],
    // Phase 23 item 8 (the second pass): the not-succeeded branch of the
    // smart-account receipt line, as Send and Staking built it.
    'send.aa.included': [`Included on-chain${false ? ' — succeeded.' : '.'}`, en['send.aa.included']],
    // Settings → Account Abstraction: the EIP-7702 owners sentence (ternary
    // + {' '} + the JSX text), and a custom network's chip label.
    'settings.aa.7702owners.one': [`${'One account uses'}${' '}its own address as the smart account on this network (EIP-7702, Kernel v3.3; see Upgrade this account). Those accounts need only the bundler; the type below applies to every other account.`, en['settings.aa.7702owners.one']],
    'settings.aa.7702owners': [`${`${2} accounts use`}${' '}its own address as the smart account on this network (EIP-7702, Kernel v3.3; see Upgrade this account). Those accounts need only the bundler; the type below applies to every other account.`, I.t('settings.aa.7702owners', { count: 2 })],
    'settings.custom.chipTest': [`${'Hoodi'}${true ? ' (test)' : ''}`, I.t('settings.custom.chipTest', { label: 'Hoodi' })],
    // Staking: the skipped-events line and the simulation failure, by branch.
    'staking.skippedLog': [`${1} event${1 === 1 ? '' : 's'} could not be read, so this may be incomplete.`, en['staking.skippedLog']],
    'staking.skippedLogs': [`${3} event${3 === 1 ? '' : 's'} could not be read, so this may be incomplete.`, I.t('staking.skippedLogs', { count: 3 })],
    'staking.simulation.failedPlain': [`The simulation of these calls failed${'' ? `: ${''}` : ''}.`, en['staking.simulation.failedPlain']],
    'staking.simulation.failedReason': [`The simulation of these calls failed${'boom' ? `: ${'boom'}` : ''}.`, I.t('staking.simulation.failedReason', { reason: 'boom' })],
    // Sessions: the smart account's balance line, without and with a deposit.
    'sessions.balance': [`The smart account holds ${'0.5'} ${'test ETH'}` + (false ? 'x' : '') + ' (read just now).', I.t('sessions.balance', { balance: '0.5', symbol: 'test ETH' })],
    // Swap: a call row's label and note, by branch.
    'swap.aa.callApprove': [`Call ${1} of ${2}${true && 1 === 1 ? ' — approve' : ' — swap'}`, I.t('swap.aa.callApprove', { n: 1, count: 2 })],
    'swap.aa.callSwap': [`Call ${2} of ${2}${false ? ' — approve' : ' — swap'}`, I.t('swap.aa.callSwap', { n: 2, count: 2 })],
    'swap.aa.calldata': [`${68} bytes of calldata${0n > 0n ? 'x' : ''}`, I.t('swap.aa.calldata', { bytes: 68 })],
    'swap.aa.calldataValue': [`${4} bytes of calldata${1n > 0n ? `, value ${'0.1'} ${'test ETH'}` : ''}`, I.t('swap.aa.calldataValue', { bytes: 4, value: '0.1', symbol: 'test ETH' })],
    'sessions.balance.withDeposit': [`The smart account holds ${'0.5'} ${'test ETH'}` + (true ? ` plus an EntryPoint deposit of ${'0.01'} ${'test ETH'}` : '') + ' (read just now).',
      I.t('sessions.balance.withDeposit', { balance: '0.5', deposit: '0.01', symbol: 'test ETH' })],
    // Phase 23 item 8 (the third pass): Bridge — each branch as the old code built it.
    'bridge.leaving.fee': [`Leaving your account for the bridge (amount + ${'native' === 'usdc' ? 'Circle fee' : 'fee'})`, en['bridge.leaving.fee']],
    'bridge.leaving.circleFee': [`Leaving your account for the bridge (amount + ${'usdc' === 'usdc' ? 'Circle fee' : 'fee'})`, en['bridge.leaving.circleFee']],
    'bridge.record.through': [`Through ${'LayerZero (Stargate)'}, to ${'0xR'}, sent ${'05:40:02'} UTC` + `${'regular' === 'smart-account' ? ' from your smart account' : ''}.`,
      I.t('bridge.record.through', { provider: 'LayerZero (Stargate)', recipient: '0xR', time: '05:40:02' })],
    'bridge.record.throughSmart': [`Through ${'LayerZero (Stargate)'}, to ${'0xR'}, sent ${'05:40:02'} UTC` + `${'smart-account' === 'smart-account' ? ' from your smart account' : ''}.`,
      I.t('bridge.record.throughSmart', { provider: 'LayerZero (Stargate)', recipient: '0xR', time: '05:40:02' })],
    'bridge.usdc.recipient.regular': [`The USDC is minted to your regular account${'0xR' ? ` ${'0xR'}` : ''} on ${'Base Sepolia'}, the same address as on this network.`,
      I.t('bridge.usdc.recipient.regular', { recipient: '0xR', destination: 'Base Sepolia' })],
    'bridge.usdc.recipient.regularLater': [`The USDC is minted to your regular account${'' ? ` ${''}` : ''} on ${'Base Sepolia'}, the same address as on this network.`,
      I.t('bridge.usdc.recipient.regularLater', { destination: 'Base Sepolia' })],
    'bridge.usdc.recipient.smart': [`The USDC is minted to your smart account${'0xS' ? ` ${'0xS'}` : ''} on ${'Base Sepolia'}, the same address as on this network${'0xS' ? '' : ' (shown when you review)'}. ` +
      'It does not need to be deployed there: CCTP mints USDC with an ordinary token mint, which needs no code at the ' + 'recipient, unlike Stargate’s 2,300-gas ETH transfer.',
      I.t('bridge.usdc.recipient.smart', { recipient: '0xS', destination: 'Base Sepolia' })],
    'bridge.usdc.recipient.smartLater': [`The USDC is minted to your smart account${'' ? ` ${''}` : ''} on ${'Base Sepolia'}, the same address as on this network${'' ? '' : ' (shown when you review)'}. ` +
      'It does not need to be deployed there: CCTP mints USDC with an ordinary token mint, which needs no code at the ' + 'recipient, unlike Stargate’s 2,300-gas ETH transfer.',
      I.t('bridge.usdc.recipient.smartLater', { destination: 'Base Sepolia' })],
    'bridge.worstCase.l1': [`Worst case at ${'0.001000013'} gwei max fee × ${'341035'} gas` + `${true ? ', plus the layer 1 data fee below' : ''}; the actual fee is usually lower.`,
      I.t('bridge.worstCase.l1', { gwei: '0.001000013', gas: '341035' })],
    'bridge.cctp.pin.recipientSmart': [`Recipient: ${'0xS'} (your ${'smart-account' === 'smart-account' ? 'smart account' : 'regular account'}).`, I.t('bridge.cctp.pin.recipientSmart', { recipient: '0xS' })],
    'bridge.cctp.pin.recipientRegular': [`Recipient: ${'0xR'} (your ${'regular' === 'smart-account' ? 'smart account' : 'regular account'}).`, I.t('bridge.cctp.pin.recipientRegular', { recipient: '0xR' })],
    // Pass p23-bridge-recheck: these two were reworded (the "changed" records), so the old pieces are compared with the recorded "before" text.
    'bridge.cctp.burned': [`Burned on ${'Arbitrum Sepolia'}${null === null ? '' : ` (block ${null})`}. Waiting for Circle’s attestation: it comes after the ` + 'source chain’s hard finality, about 17 minutes in the measured runs.',
      FIXTURE.changed['bridge.cctp.burned'].before.replace('{source}', 'Arbitrum Sepolia')],
    'bridge.cctp.burnedBlock': [`Burned on ${'Arbitrum Sepolia'}${323018391n === null ? '' : ` (block ${323018391n})`}. Waiting for Circle’s attestation: it comes after the ` + 'source chain’s hard finality, about 17 minutes in the measured runs.',
      FIXTURE.changed['bridge.cctp.burnedBlock'].before.replace('{source}', 'Arbitrum Sepolia').replace('{block}', '323018391')],
    // Multisig — the exposure line's pieces, the two refusals ending in the engine's sentence, the funding figure's clause, the QR progress line.
    'multisig.exposure.allBoth': [`Every operation needs ${2 === 2 ? 'both signers' : `all ${2} signers`}`, en['multisig.exposure.allBoth']],
    'multisig.exposure.all': [`Every operation needs ${3 === 2 ? 'both signers' : `all ${3} signers`}`, I.t('multisig.exposure.all', { n: 3 })],
    'multisig.exposure.whoAllOne': [`the ${1} co-signer${1 === 1 ? '' : 's'}`, I.t('multisig.exposure.whoAllOne', { count: 1 })],
    'multisig.exposure.whoAll': [`the ${2} co-signer${2 === 1 ? '' : 's'}`, I.t('multisig.exposure.whoAll', { count: 2 })],
    'multisig.refused.walletconnect': ['A multi-signature account is never offered to apps over WalletConnect: apps ask for message signatures, ' +
      'which it cannot give honestly. ' + MS.MULTISIG_ERC1271_REFUSAL, I.t('multisig.refused.walletconnect', { refusal: MS.MULTISIG_ERC1271_REFUSAL })],
    'multisig.refused.browser': ['A multi-signature account is never connected to sites in the in-app browser: sites ask for message ' +
      'signatures, which it cannot give honestly. ' + MS.MULTISIG_ERC1271_REFUSAL, I.t('multisig.refused.browser', { refusal: MS.MULTISIG_ERC1271_REFUSAL })],
    'multisig.funding.what': [` (the amount ${'5 wei'} plus ${0n > 0n ? 'the rest of ' : ''}the fee)`, I.t('multisig.funding.what', { amount: '5 wei' })],
    'multisig.funding.whatRest': [` (the amount ${'5 wei'} plus ${3n > 0n ? 'the rest of ' : ''}the fee)`, I.t('multisig.funding.whatRest', { amount: '5 wei' })],
    'multisig.qr.progress': [`${1} of ${3} parts read. ` + `Show the next part on the other phone (Next part) and scan it; ${2} ${2 === 1 ? 'part is' : 'parts are'} still missing.`,
      I.t('multisig.qr.progress', { received: 1, total: 3, missing: 2 })],
    'multisig.qr.progressOne': [`${2} of ${3} parts read. ` + `Show the next part on the other phone (Next part) and scan it; ${1} ${1 === 1 ? 'part is' : 'parts are'} still missing.`,
      I.t('multisig.qr.progressOne', { received: 2, total: 3, missing: 1 })],
    // Phase 23 item 8 (the fourth pass): the module sentences each branch of
    // which the old code built from pieces, assembled here as it built them.
    'tokenGas.erc7677.grant': [`This operation approves ${'Pimlico'}’s paymaster to take up to ${'4.466678'} ${'USDC'} from your smart account` +
      (null !== null ? `, replacing an earlier approval of ${null} ${'USDC'}` : '') + '. It takes only the actual fee; the rest of the approval (up to ' +
      `${'4.466678'} ${'USDC'} minus the fee) stays in place afterwards. Only operations from this smart account that ` + 'use this paymaster can draw on it, and the next one replaces it with a new exact approval.',
      TGM.erc7677GrantSentence('4.466678', 'USDC', 'Pimlico', null)],
    'tokenGas.erc7677.grantReplaces': [`This operation approves ${'Pimlico'}’s paymaster to take up to ${'4.466678'} ${'USDC'} from your smart account` +
      ('3.0576' !== null ? `, replacing an earlier approval of ${'3.0576'} ${'USDC'}` : '') + '. It takes only the actual fee; the rest of the approval (up to ' +
      `${'4.466678'} ${'USDC'} minus the fee) stays in place afterwards. Only operations from this smart account that ` + 'use this paymaster can draw on it, and the next one replaces it with a new exact approval.',
      TGM.erc7677GrantSentence('4.466678', 'USDC', 'Pimlico', '3.0576')],
    'settings.custom.remove.confirm': [`Remove “${'Linea Sepolia'}” (chain id ${'59141'}) from this wallet? This also deletes, for this chain only: ` +
      `${['a', 'b', 'c'].slice(0, -1).join(', ')} and ${['a', 'b', 'c'][2]}.`, I.t('settings.custom.remove.confirm', { name: 'Linea Sepolia', chainId: '59141', labels: cnets.joinList(['a', 'b', 'c'], 'and') })],
    'settings.dev.testNetworkHint': [oldDeveloperHint(EVM_TEST_PROFILES.map((p, i) => ({ ...p, aaPrefill: i === 0 ? { factory: '0x0' } : null }))),
      cnets.developerTestNetworkHint(EVM_TEST_PROFILES.map((p, i) => ({ ...p, aaPrefill: i === 0 ? { factory: '0x0' } : null })))],
    'settings.dev.testNetworkHintNoSimple': [oldDeveloperHint(EVM_TEST_PROFILES.map((p) => ({ ...p, aaPrefill: null }))),
      cnets.developerTestNetworkHint(EVM_TEST_PROFILES.map((p) => ({ ...p, aaPrefill: null })))],
    'settings.customNote': [EVMC.customNetworkNote({ label: 'Linea Sepolia', testnet: true, custom: { explorerBase: 'https://sepolia.lineascan.build' } }),
      cnets.customNetworkNoteText({ label: 'Linea Sepolia', testnet: true, custom: { explorerBase: 'https://sepolia.lineascan.build' } })],
    'settings.protect.platformRefused': [`This phone refused biometric-protected storage${''}; the phrase stays in standard secure storage.`, ppc.platformRefusedText(null)],
    'settings.protect.platformRefusedDetail': [`This phone refused biometric-protected storage${' (x)'}; the phrase stays in standard secure storage.`, ppc.platformRefusedText('x')],
    'settings.protect.verifyFailed': ['The protected copy could not be confirmed, so it was discarded; the phrase stays in standard ' + `storage${''}.`, ppc.verifyFailedText(null)],
    'settings.protect.verifyFailedDetail': ['The protected copy could not be confirmed, so it was discarded; the phrase stays in standard ' + `storage${' (x)'}.`, ppc.verifyFailedText('x')],
    'settings.protect.imported.unreadableOne': [`${'Your imported private key'} can no longer be opened on this phone after a biometric ` + `change; your recovery phrase cannot restore ${'it'}, only a copy you kept yourself can.`,
      I.t('settings.protect.imported.unreadableOne', { subject: 'Your imported private key' })],
    'settings.protect.imported.unreadableMany': [`${'Your 2 imported private keys'} can no longer be opened on this phone after a biometric ` + `change; your recovery phrase cannot restore ${'them'}, only a copy you kept yourself can.`,
      I.t('settings.protect.imported.unreadableMany', { subject: 'Your 2 imported private keys' })],
    'settings.protect.imported.stillStandardOne': [`${'Your imported private key'} ${'is'} still in standard secure storage, ` + 'readable by code inside the app while the phone is unlocked.',
      I.t('settings.protect.imported.stillStandardOne', { subject: 'Your imported private key' })],
    'settings.protect.imported.stillStandardMany': [`${'Your 2 imported private keys'} ${'are'} still in standard secure storage, ` + 'readable by code inside the app while the phone is unlocked.',
      I.t('settings.protect.imported.stillStandardMany', { subject: 'Your 2 imported private keys' })],
    'settings.protect.imported.movesOne': [` Protect with biometrics moves ${'it'} too.`.slice(1), en['settings.protect.imported.movesOne']],
    'settings.protect.imported.movesMany': [` Protect with biometrics moves ${'them'} too.`.slice(1), en['settings.protect.imported.movesMany']],
    'settings.protect.imported.protectedOne': [`${'One of your imported private keys'} ${'is'} protected by biometrics too.`, I.t('settings.protect.imported.protectedOne', { subject: 'One of your imported private keys' })],
    'settings.protect.imported.protectedMany': [`${'2 of your 3 imported private keys'} ${'are'} protected by biometrics too.`, I.t('settings.protect.imported.protectedMany', { subject: '2 of your 3 imported private keys' })],
    'settings.protect.imported.standardOne': [`${'Your imported private key'} ${'is'} in standard secure storage too` + (false ? 'x' : '.'), I.t('settings.protect.imported.standardOne', { subject: 'Your imported private key' })],
    'settings.protect.imported.standardMany': [`${'Your 2 imported private keys'} ${'are'} in standard secure storage too` + (false ? 'x' : '.'), I.t('settings.protect.imported.standardMany', { subject: 'Your 2 imported private keys' })],
    'settings.protect.imported.standardMovesOne': [`${'Your imported private key'} ${'is'} in standard secure storage too` + (true ? `; protecting the phrase moves ${'it'} too.` : '.'),
      I.t('settings.protect.imported.standardMovesOne', { subject: 'Your imported private key' })],
    'settings.protect.imported.standardMovesMany': [`${'Your 2 imported private keys'} ${'are'} in standard secure storage too` + (true ? `; protecting the phrase moves ${'them'} too.` : '.'),
      I.t('settings.protect.imported.standardMovesMany', { subject: 'Your 2 imported private keys' })],
    'sessions.grant.rateOneFrom': [`Rate limit: at most ${1} operation${1 === 1 ? '' : 's'} in total, ` + `one more becoming valid every ${120} s` + (1 > 0 ? ` from ${'2026-09-21 14:13:20 UTC'}` : ' (no start time: every slot is already open, so only the total is limited)') +
      '; a missed slot can be used later. Counted per operation, not per transfer.', I.t('sessions.grant.rateOneFrom', { count: 1, interval: 120, start: '2026-09-21 14:13:20 UTC' })],
    'sessions.grant.rateManyFrom': [`Rate limit: at most ${3} operation${3 === 1 ? '' : 's'} in total, ` + `one more becoming valid every ${86400} s` + (1 > 0 ? ` from ${'2026-09-21 14:13:20 UTC'}` : ' (no start time: every slot is already open, so only the total is limited)') +
      '; a missed slot can be used later. Counted per operation, not per transfer.', I.t('sessions.grant.rateManyFrom', { count: 3, interval: 86400, start: '2026-09-21 14:13:20 UTC' })],
    'sessions.grant.rateOneOpen': [`Rate limit: at most ${1} operation${1 === 1 ? '' : 's'} in total, ` + `one more becoming valid every ${60} s` + (0 > 0 ? ' from x' : ' (no start time: every slot is already open, so only the total is limited)') +
      '; a missed slot can be used later. Counted per operation, not per transfer.', I.t('sessions.grant.rateOneOpen', { count: 1, interval: 60 })],
    'sessions.grant.rateManyOpen': [`Rate limit: at most ${5} operation${5 === 1 ? '' : 's'} in total, ` + `one more becoming valid every ${3600} s` + (0 > 0 ? ' from x' : ' (no start time: every slot is already open, so only the total is limited)') +
      '; a missed slot can be used later. Counted per operation, not per transfer.', I.t('sessions.grant.rateManyOpen', { count: 5, interval: 3600 })],
    // SessionGrantViews' JSX text: "…following (" {n} " allowed call" {'' | 's'} "):".
    'sessions.grant.onlyOne': ['The session may ONLY do the following (' + 1 + ' allowed call' + (1 === 1 ? '' : 's') + '):', en['sessions.grant.onlyOne']],
    'sessions.grant.onlyMany': ['The session may ONLY do the following (' + 4 + ' allowed call' + (4 === 1 ? '' : 's') + '):', I.t('sessions.grant.onlyMany', { count: 4 })],
    'sessions.subscription.shortOne': [`These terms last only ${'4 minutes'} in total (${1} payment${1 === 1 ? '' : 's'}, ` + `one every ${'2 minutes'}). Handing the key to the merchant and the merchant's first pull ` +
      'happen inside the first period, so some payments may never be taken. Choose a longer period or more payments ' + 'unless this is a quick test.', I.t('sessions.subscription.shortOne', { total: '4 minutes', payments: 1, period: '2 minutes' })],
    'sessions.subscription.shortMany': [`These terms last only ${'6 minutes'} in total (${3} payment${3 === 1 ? '' : 's'}, ` + `one every ${'2 minutes'}). Handing the key to the merchant and the merchant's first pull ` +
      'happen inside the first period, so some payments may never be taken. Choose a longer period or more payments ' + 'unless this is a quick test.', I.t('sessions.subscription.shortMany', { total: '6 minutes', payments: 3, period: '2 minutes' })],
    'sessions.recurring.review.countOne': [`At most ${1} payment${1 === 1 ? '' : 's'} in total: the first from ${'2026-09-21 14:13 UTC'}, ` + `then one more every ${'1 hour'}.`,
      I.t('sessions.recurring.review.countOne', { count: 1, start: '2026-09-21 14:13 UTC', period: '1 hour' })],
    'sessions.recurring.review.countMany': [`At most ${3} payment${3 === 1 ? '' : 's'} in total: the first from ${'2026-09-21 14:13 UTC'}, ` + `then one more every ${'1 hour'}.`,
      I.t('sessions.recurring.review.countMany', { count: 3, start: '2026-09-21 14:13 UTC', period: '1 hour' })],
    'sessions.recurring.review.missedGraced': ['Missed payments are not lost: a payment whose period passed while the wallet was closed can still be sent ' + 'later, even right before the next one, until the end date.' +
      (true ? ' The end date is two periods after the last payment falls due (one period more than the terms alone ' + 'would allow, as a grace period), so a late last payment can still be sent too; this does not allow any ' + 'extra payment.' : ''),
      en['sessions.recurring.review.missedGraced']],
    'sessions.recurring.shortOne': [`These terms last only ${'6 minutes'} in total: ${1} payment${1 === 1 ? '' : 's'}, one ` + `every ${'2 minutes'}, and the last one can still be sent for ` +
      `${'4 minutes'} after it falls due. Payments are sent only while the wallet is open and after you ` + 'confirm each one, so some may not be sent before the end date. Choose a longer period or more payments ' + 'unless this is a quick test.',
      I.t('sessions.recurring.shortOne', { total: '6 minutes', count: 1, period: '2 minutes', untilLast: '4 minutes' })],
    'sessions.recurring.shortMany': [`These terms last only ${'8 minutes'} in total: ${3} payment${3 === 1 ? '' : 's'}, one ` + `every ${'2 minutes'}, and the last one can still be sent for ` +
      `${'4 minutes'} after it falls due. Payments are sent only while the wallet is open and after you ` + 'confirm each one, so some may not be sent before the end date. Choose a longer period or more payments ' + 'unless this is a quick test.',
      I.t('sessions.recurring.shortMany', { total: '8 minutes', count: 3, period: '2 minutes', untilLast: '4 minutes' })],
    'dca.shortOne': [`This plan lasts only ${'4 minutes'} in total: ${1} swap${1 === 1 ? '' : 's'}, one ` + `every ${'2 minutes'}. Swaps are sent only while the wallet is open and after you confirm ` +
      'each one, so some may not be sent before the end date. Choose a longer period or more swaps unless this is a ' + 'quick test.', I.t('dca.shortOne', { total: '4 minutes', count: 1, period: '2 minutes' })],
    'dca.shortMany': [`This plan lasts only ${'8 minutes'} in total: ${3} swap${3 === 1 ? '' : 's'}, one ` + `every ${'2 minutes'}. Swaps are sent only while the wallet is open and after you confirm ` +
      'each one, so some may not be sent before the end date. Choose a longer period or more swaps unless this is a ' + 'quick test.', I.t('dca.shortMany', { total: '8 minutes', count: 3, period: '2 minutes' })],
    'settings.pinCost.row.measured': [`${`N = 2^${12}`}: ${'33'} ms`, PCOST.pinCostRowText({ log2N: 12, status: 'measured', ms: 33 })],
    'settings.pinCost.row.ceiling': [`${`N = 2^${16}`}: stopped after ${'150,000'} ms, at the 120-second limit for one size (it takes longer than that).`, PCOST.pinCostRowText({ log2N: 16, status: 'ceiling', ms: 150000 })],
    'settings.pinCost.row.stopped': [`${`N = 2^${15}`}: stopped by you after ${'16,575'} ms (not finished).`, PCOST.pinCostRowText({ log2N: 15, status: 'stopped', ms: 16575 })],
    'settings.pinCost.row.skipped': [`${`N = 2^${16}`}: skipped (a smaller size reached the 120-second limit).`, PCOST.pinCostRowText({ log2N: 16, status: 'skipped', reason: 'ceiling' })],
    'settings.pinCost.row.notMeasured': [`${`N = 2^${16}`}: not measured (stopped by you).`, PCOST.pinCostRowText({ log2N: 16, status: 'skipped', reason: 'cancelled' })],
    'settings.pinCost.platform': [`Platform: ${'android'} · Hermes: ${true ? 'yes' : 'no'} · development bundle (__DEV__): ${false ? 'yes' : 'no'}`, PCOST.pinCostPlatformText({ os: 'android', hermes: true, dev: false })],
    'settings.pinCost.platformHashing': [`${`Platform: ${'ios'} · Hermes: ${false ? 'yes' : 'no'} · development bundle (__DEV__): ${true ? 'yes' : 'no'}`} · Hashing: ${PNS.PIN_HASH_NATIVE_LABEL}`,
      PCOST.pinCostPlatformText({ os: 'ios', hermes: false, dev: true }, { start: { kind: 'native' }, end: { kind: 'native' } })],
    'settings.pinCost.platformHashingChanged': [`${`Platform: ${'android'} · Hermes: ${true ? 'yes' : 'no'} · development bundle (__DEV__): ${false ? 'yes' : 'no'}`} · Hashing: ${PNS.PIN_HASH_NATIVE_LABEL} at the start, then ${PNS.PIN_HASH_JS_LABEL} after the native hash failed during the run`,
      PCOST.pinCostPlatformText({ os: 'android', hermes: true, dev: false }, { start: { kind: 'native' }, end: { kind: 'js', reason: 'native-error' } })],
    'settings.pinCost.platformSpoken': [oldSpoken(`Platform: ${'android'} · Hermes: ${true ? 'yes' : 'no'} · development bundle (__DEV__): ${false ? 'yes' : 'no'}`),
      PCOST.pinCostPlatformSpokenText({ os: 'android', hermes: true, dev: false })],
    'settings.pinCost.platformHashingSpoken': [oldSpoken(`Platform: ${'ios'} · Hermes: ${false ? 'yes' : 'no'} · development bundle (__DEV__): ${true ? 'yes' : 'no'} · Hashing: ${PNS.PIN_HASH_JS_LABEL}`),
      PCOST.pinCostPlatformSpokenText({ os: 'ios', hermes: false, dev: true }, { start: { kind: 'js', reason: 'absent' }, end: { kind: 'js', reason: 'absent' } })],
    'settings.pinCost.platformHashingChangedSpoken': [oldSpoken(`Platform: ${'android'} · Hermes: ${true ? 'yes' : 'no'} · development bundle (__DEV__): ${false ? 'yes' : 'no'} · Hashing: ${PNS.PIN_HASH_NATIVE_LABEL} at the start, then ${PNS.PIN_HASH_JS_LABEL} after the native hash failed during the run`),
      PCOST.pinCostPlatformSpokenText({ os: 'android', hermes: true, dev: false }, { start: { kind: 'native' }, end: { kind: 'js', reason: 'native-error' } })],
    'settings.pinCost.resultNote': ['Each figure is one hash. Unlocking with the app PIN computes two hashes at the PIN\'s size. Nothing was stored.', en['settings.pinCost.resultNote']],
    // Phase 23 item 8 (the fifth pass): the Settings endpoint tag, one template literal at 337c60c with a `behind` suffix chosen by choice.stale.
    'settings.endpoint.tag.choice': [`default (${1 + 1} of ${4}: ${'eth-sepolia-testnet.api.pocket.network'}${false ? ', behind the chain' : ''})`,
      EP.describeDefaultChoice({ url: 'https://eth-sepolia-testnet.api.pocket.network/', index: 1, total: 4, healthy: true, primaryUnreachable: true })],
    'settings.endpoint.tag.choiceBehind': [`default (${2 + 1} of ${4}: ${'0xrpc.io'}${true ? ', behind the chain' : ''})`,
      EP.describeDefaultChoice({ url: 'https://0xrpc.io/sep', index: 2, total: 4, healthy: false, primaryUnreachable: true, stale: true })],
    // Phase 28 item 5 (base df6926b): the over-limit sentences, the outside / skipped lines and the Limits-elsewhere line,
    // each assembled exactly as the df6926b code built it, beside the migrated function's answer (English).
    ...(() => {
      const s = 'USDC';
      const cap = '1,234.56789';
      const w = '7 days';
      const spent = '0.5';
      const amt = '2';
      const pol = (countFees, allowOverride) => ({ id: 'p', token: '0x' + '1'.repeat(40), symbol: s, decimals: 6, cap: 1234567890n, windowSeconds: 604800, allowOverride, countFees });
      const entry = { token: '0x' + '1'.repeat(40), cap: 1234567890n, spentInWindow: 500000n, proposed: 2000000n, remaining: 0n, exceeds: true };
      const blocked = (p) => ({ status: 'blocked', results: [{ policy: p, entry }], decision: { allowed: false, enforcement: 'client-side', entries: [entry] }, basis: 'quote', outflows: [], overrideAllowed: false, title: null, message: null, note: null });
      const oldOver = (countFees) => `This send would go over your spending limit for ${s}: ${cap} ${s} per ` + `${w}. Already spent in this window: ${spent} ${s}; ` + `this send: ${amt} ${s}${countFees ? ' (network fee included)' : ''}.`;
      const oldPreview = (countFees) => `This send would go over the limit for ${s} (${cap} ${s} per ` + `${w}): already spent ${spent} ${s}, this send ` + `${amt} ${s}${countFees ? ' with the network fee' : ''}. `;
      const oldOutside = (accounts) => `Also ${'0.25'} ${'USDC'} held outside the associated account ` + `(${accounts} other token account${accounts === 1 ? '' : 's'}), not sendable from here.`;
      const oldSkipped = (skipped) => `${skipped} token account${skipped === 1 ? '' : 's'} returned by the network endpoint failed this wallet’s checks and ${skipped === 1 ? 'is' : 'are'} not shown.`;
      const oldElsewhere = (count) => `${'0x1234'}…${'abcd'} on${' '}${'Base Sepolia'}: ${count} limit${count === 1 ? '' : 's'}`;
      return {
        'limits.over': [oldOver(false), SPP.overLimitSentence(pol(false, false), entry)],
        'limits.overWithFee': [oldOver(true), SPP.overLimitSentence(pol(true, false), entry)],
        'limits.preview.over': [oldPreview(false) + 'Tapping Send will stop it; raise or remove the limit first.', SPP.overLimitPreviewLines(blocked(pol(false, false)), false)[0]],
        'limits.preview.overWithFee': [oldPreview(true) + 'Tapping Send will ask whether to send anyway.', SPP.overLimitPreviewLines(blocked(pol(true, true)), false)[0]],
        'limits.feesCounted': [' Network fees are counted.', ` ${en['limits.feesCounted']}`],
        'limits.feesNotCounted': [' Network fees are not counted.', ` ${en['limits.feesNotCounted']}`],
        'limits.elsewhere.one': [oldElsewhere(1), I.t('limits.elsewhere.one', { owner: '0x1234…abcd', network: 'Base Sepolia', count: 1 })],
        'limits.elsewhere.many': [oldElsewhere(3), I.t('limits.elsewhere.many', { owner: '0x1234…abcd', network: 'Base Sepolia', count: 3 })],
        'spl.row.outsideOne': [oldOutside(1), SPLT.splOutsideLine('0.25', 'USDC', 1)],
        'spl.row.outsideMany': [oldOutside(4), SPLT.splOutsideLine('0.25', 'USDC', 4)],
        'spl.row.skippedOne': [oldSkipped(1), SPLT.splSkippedLine(1)],
        'spl.row.skippedMany': [oldSkipped(6), SPLT.splSkippedLine(6)],
      };
    })(),
    // Pass p28-emu2 (base 41b489d): Settings → Tokens' fee sentence (wallet/token-gas.ts) and Home's account-switcher
    // label (components/AccountSwitcher.tsx), each assembled exactly as the 41b489d code built it, beside the migrated
    // function's answer (English).
    ...(() => {
      const base = 'The network fee for a token send is normally paid in ETH (test ETH on test networks), not in the token';
      const oldJoin = (labels) => (labels.length <= 2 ? labels.join(' and ') : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`);
      const labels = TGM.tokenGasAnyNetworkLabels();
      const oldFee = (ls) => (ls.length === 0 ? `${base}.` : `${base}; on ${oldJoin(ls)}, a smart-account send can pay it in ${'USDC'} instead ` + 'when the Send screen offers that choice.');
      const oldSwitcher = (a) => `Active account: ${a.name}${a.watchOnly ? ', watch-only, no key in this wallet' : ''}${a.multisig ? ', multi-signature account, operations need co-signers' : ''}. Switch account`;
      const acct = (watchOnly, multisig) => ({ name: 'Account 1', watchOnly, multisig });
      return {
        'settings.tokens.fee': [oldFee([]), en['settings.tokens.fee']],
        'settings.tokens.feeUsdc': [oldFee(labels), labels.length > 0 ? TGM.settingsTokensFeeSentence() : 'no USDC network'],
        'accounts.switcher.label': [oldSwitcher(acct(false, false)), ACC.accountSwitcherLabel(acct(false, false))],
        'accounts.switcher.labelWatchOnly': [oldSwitcher(acct(true, false)), ACC.accountSwitcherLabel(acct(true, false))],
        'accounts.switcher.labelMultisig': [oldSwitcher(acct(false, true)), ACC.accountSwitcherLabel(acct(false, true))],
        'accounts.switcher.labelWatchOnlyMultisig': [oldSwitcher(acct(true, true)), ACC.accountSwitcherLabel(acct(true, true))],
      };
    })(),
    // Slice p29-M (base 2598fe4): the sentences of the wallet modules (and two notes of the Approvals screen) that
    // were assembled from parts, each built exactly as the 2598fe4 code built it, beside the migrated function's
    // answer (English).
    ...(() => {
      const addr = ['0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222', '0x3333333333333333333333333333333333333333'];
      const set = (weights, threshold, delaySeconds) => ({ guardians: weights.map((w, i) => ({ address: addr[i], weight: w })), threshold, delaySeconds });
      const oldWeaker = (r) => `That is fewer than the ${r} guardian${r === 1 ? '' : 's'} your threshold needs for a recovery: the ` +
        'deployed guardian contract lets the last signature repeat an earlier signer, so the heaviest ' +
        'member of a group counts twice. No wallet setting can change this.';
      const oldRecovery = (s) => {
        const r = M_REC.describeGuardianExposure(s).exposure.recoveryMinimumGuardians;
        const total = s.guardians.reduce((sum, g) => sum + g.weight, 0);
        return `Replacing your key needs ${r} guardian${r === 1 ? '' : 's'} (threshold ${s.threshold} of total ` +
          `weight ${total}). ` +
          (s.delaySeconds > 0
            ? `They approve on-chain first; the change can execute ${M_REC.formatDuration(s.delaySeconds)} later, ` +
              'and until it executes you can veto it from this wallet.'
            : 'With no delay this happens in one operation and you cannot veto it.');
      };
      const oldPending = (approvedWeight, threshold) => {
        const weight = threshold !== null ? `approved weight ${approvedWeight} of ${threshold}` : `approved weight ${approvedWeight}`;
        return `Pending: not approved on-chain yet (${weight}). You can veto it.`;
      };
      const ongoing = { status: 'ongoing', approvedWeight: 1, validAfter: 0, passed: false };
      const oldCoverage = (result) => {
        const start = result.startsAtInstall
          ? `from block ${result.startBlock} (when the heirs were installed)`
          : `from block ${result.startBlock} (the first check; earlier blocks were not scanned)`;
        const last = result.scannedTo !== null ? ` This check read blocks ${result.scannedFrom}–${result.scannedTo}.` : '';
        const left =
          result.remainingBlocks > 0n
            ? ` ${result.remainingBlocks} newer block${result.remainingBlocks === 1n ? ' is' : 's are'} not scanned yet: check again to continue.`
            : ' Every block up to the latest one has been scanned.';
        return `Scanning ${start}.${last}${left} Only approvals sent directly to the guardian contract are found.`;
      };
      const cov = (startsAtInstall, read, remainingBlocks) => ({ startBlock: 9000100n, startsAtInstall, remainingBlocks,
        scannedFrom: read ? 9000100n : null, scannedTo: read ? 9000159n : null });
      const coverage = (c) => [oldCoverage(c), M_INH.takeoverCoverageText(c)];
      const oldSpam = (n) => `${n} collection${n === 1 ? '' : 's'} flagged as spam ` + 'by the NFT indexer were not checked.';
      const oldRule = (alert, symbol) => `${symbol} ${alert.direction} ${M_PA.thresholdText(alert.threshold)}`;
      const NOW = 1_790_000_000_000;
      const oldState = (alert, symbol, nowMs) => {
        const next =
          `the next time ${symbol} crosses ${M_PA.thresholdText(alert.threshold)} after first moving back ` +
          `${M_PA.PRICE_ALERT_REARM_PERCENT.toString()}% to the other side`;
        return alert.firedAt !== undefined
          ? `Fired ${M_PRICES.describeAge(Math.max(60_000, nowMs - alert.firedAt))} at ${M_PA.priceText(alert.firedPrice)}; it fires again ${next}.`
          : `The price was already past this alert when you set it; it fires ${next}.`;
      };
      const tripped = (o) => ({ id: 'a1', assetId: 'x', direction: 'above', threshold: '2500', state: 'tripped', createdAt: 0, ...o });
      return {
        'recovery.exposure.weakerThanRecovery': [oldWeaker(3), M_REC.describeGuardianExposure(set([1, 1, 1], 3, 3600)).weaker],
        'recovery.exposure.needsOneGuardian': [oldRecovery(set([1], 1, 86_400)), M_REC.describeGuardianExposure(set([1], 1, 86_400)).recovery],
        'recovery.exposure.needsGuardians': [oldRecovery(set([1, 1, 1], 3, 0)), M_REC.describeGuardianExposure(set([1, 1, 1], 3, 0)).recovery],
        'recovery.proposal.pendingOfThreshold': [oldPending(1, 3), M_REC.proposalStatusText(ongoing, 3, 1_800_000_000)],
        'recovery.proposal.pendingWeightOnly': [oldPending(1, null), M_REC.proposalStatusText(ongoing, null, 1_800_000_000)],
        'inherit.coverage.fromInstallBlock': coverage(cov(true, false, 0n)),
        'inherit.coverage.fromFirstCheckBlock': coverage(cov(false, true, 1n)),
        'inherit.coverage.newerBlockUnscanned': coverage(cov(true, true, 1n)),
        'inherit.coverage.newerBlocksUnscanned': coverage(cov(false, false, 1234n)),
        'inherit.coverage.everyBlockScanned': coverage(cov(false, true, 0n)),
        'inherit.coverage.directApprovalsOnly': coverage(cov(true, true, 1234n)),
        'approvals.note.spamCollectionSkipped': [oldSpam(1), I.t('approvals.note.spamCollectionSkipped', { count: 1 })],
        'approvals.note.spamCollectionsSkipped': [oldSpam(4), I.t('approvals.note.spamCollectionsSkipped', { count: 4 })],
        'priceAlerts.rule.aboveThreshold': [oldRule({ direction: 'above', threshold: '3000' }, 'ETH'), M_PA.alertRuleText({ direction: 'above', threshold: '3000' }, 'ETH')],
        'priceAlerts.rule.belowThreshold': [oldRule({ direction: 'below', threshold: '0.5' }, 'ETH'), M_PA.alertRuleText({ direction: 'below', threshold: '0.5' }, 'ETH')],
        'priceAlerts.state.firedWillFireAgain': [oldState(tripped({ firedAt: NOW - 3_600_000, firedPrice: '2505.97' }), 'ETH', NOW), M_PA.alertStateText(tripped({ firedAt: NOW - 3_600_000, firedPrice: '2505.97' }), 'ETH', NOW)],
        'priceAlerts.state.alreadyPastWhenSet': [oldState(tripped({}), 'ETH', NOW), M_PA.alertStateText(tripped({}), 'ETH', NOW)],
      };
    })(),
    ...p29nCompositeOld(),
    ...p29pCompositeOld(),
    ...p29qCompositeOld(),
  };
  const bad = Object.entries(old).filter(([, [a, b]]) => a !== b).map(([id, [a, b]]) => `${id}: ${a} ≠ ${b}`);
  check(`the ${Object.keys(old).length} composites assemble to exactly the old text`, bad.length === 0, bad.join('; '));
  check('…and every composite in the fixture is assembled here (or is the banner, checked below)',
    Object.keys(FIXTURE.composite).every((id) => id in old || id === 'banner.testnet'));
}

// Slice p29-K: the entries whose English a screen shows from an exported constant of a wallet module that is built
// by string concatenation (so its English stands at no single call site): [id, module under src, export name].
const P29K_CONSTANT_SOURCES = [
  ['tokens.find.warning', 'wallet/token-discovery.ts', 'FIND_TOKENS_WARNING'],
  ['importKey.intro', 'wallet/imported-keys.ts', 'IMPORT_KEY_INTRO'],
  ['importKey.warning', 'wallet/imported-keys.ts', 'IMPORT_KEY_TRUST_WARNING'],
  ['importKey.clipboardNote', 'wallet/imported-keys.ts', 'IMPORT_KEY_CLIPBOARD_WARNING'],
  ['importedKey.reveal.clipboardNote', 'wallet/imported-keys.ts', 'REVEAL_IMPORTED_COPY_NOTE'],
  ['send.minimumFeeRehearsal.warning', 'wallet/send.ts', 'MINIMUM_FEE_REHEARSAL_WARNING'],
  ['pending.unreadable', 'wallet/pending-transactions.ts', 'PENDING_READ_ONLY_MESSAGE'],
  ['pending.solana.cannotReplace', 'wallet/pending-transactions.ts', 'SOLANA_NO_REPLACEMENT_SENTENCE'],
  ['pending.replace.cancelExplainer', 'wallet/pending-transactions.ts', 'CANCEL_EXPLAINER'],
  ['pending.replace.speedUpExplainer', 'wallet/pending-transactions.ts', 'SPEED_UP_EXPLAINER'],
  ['pending.replace.spendingNote', 'wallet/pending-transactions.ts', 'REPLACEMENT_SPENDING_NOTE'],
  ['portfolio.fiatOff', 'wallet/portfolio.ts', 'PORTFOLIO_FIAT_OFF_NOTE'],
  ['portfolio.watched.note', 'wallet/portfolio.ts', 'PORTFOLIO_WATCHED_NOTE'],
  ['portfolio.notCounted', 'wallet/portfolio.ts', 'PORTFOLIO_NOT_COUNTED_NOTE'],
  ['priceAlerts.intro', 'wallet/price-alerts.ts', 'PRICE_ALERTS_INTRO'],
  ['priceAlerts.damaged', 'wallet/price-alerts.ts', 'PRICE_ALERTS_DAMAGED_MESSAGE'],
  ['priceAlerts.how.check', 'wallet/price-alerts.ts', 'PRICE_ALERTS_CHECK_NOTE'],
  ['priceAlerts.how.rearm', 'wallet/price-alerts.ts', 'PRICE_ALERTS_HYSTERESIS_NOTE'],
  ['priceAlerts.how.notifyOn', 'wallet/price-alerts.ts', 'PRICE_ALERTS_NOTIFY_ON_NOTE'],
  ['priceAlerts.how.notifyOff', 'wallet/price-alerts.ts', 'PRICE_ALERTS_NOTIFY_OFF_NOTE'],
  ['priceAlerts.how.expoGo', 'wallet/price-alerts.ts', 'PRICE_ALERTS_EXPO_GO_NOTE'],
  ['inbox.unreadable', 'wallet/inbox.ts', 'INBOX_LOAD_FAILED_MESSAGE'],
  ['preview.aaBatch.note', 'wallet/aa.ts', 'PREVIEW_AA_BATCH_NOTE'],
  ['subscriptions.handover.clipboard', 'wallet/subscriptions.ts', 'SUBSCRIPTION_KEY_CLIPBOARD_WARNING'],
];
// The size of slice p29-K's block: the ids recorded from c6e0446, and how many are literals, templates and composites.
const P29K_COUNT = 354;
const P29K_KINDS = '265,89,0';
const P29K_CONSTANTS = {};
for (const [id, mod, name] of P29K_CONSTANT_SOURCES) P29K_CONSTANTS[id] = (await import(`../src/${mod}`))[name];
// Slice p29-L: the same for the entries that slice added (an exported wallet constant built by concatenation).
const P29L_CONSTANT_SOURCES = [
  ['inherit.removeNote', 'wallet/inheritance.ts', 'INHERITANCE_REMOVE_NOTE'],
  ['inherit.ack', 'wallet/inheritance.ts', 'INHERITANCE_ACK_TEXT'],
  ['inherit.testnetOnly', 'wallet/inheritance.ts', 'INHERITANCE_TESTNET_ONLY'],
  ['inherit.productionNeeds', 'wallet/inheritance.ts', 'INHERITANCE_PRODUCTION_NEEDS'],
  ['rotation.warning', 'wallet/recovery.ts', 'OWNER_ROTATION_OLD_KEY_WARNING'],
  ['guardians.recordNote', 'wallet/recovery.ts', 'RECOVERY_RECORD_NOTE'],
  ['guardians.auditNote', 'wallet/recovery.ts', 'GUARDIANS_AUDIT_NOTE'],
  ['guardians.mainnetCondition', 'wallet/recovery.ts', 'GUARDIANS_MAINNET_CONDITION'],
  ['guardians.mainnetAck', 'wallet/recovery.ts', 'GUARDIANS_MAINNET_ACK'],
  ['guardians.noVetoAck', 'wallet/recovery.ts', 'NO_VETO_ACK_TEXT'],
  ['inherit.heirsOnGuardians', 'wallet/inheritance.ts', 'HEIRS_ON_GUARDIANS_NOTE'],
  ['guardians.discovery', 'wallet/recovery.ts', 'PROPOSAL_DISCOVERY_NOTE'],
  ['guardians.importedNotOffered', 'wallet/recovery.ts', 'OWNER_ROTATION_IMPORTED_NOT_OFFERED'],
  ['approveRec.warning', 'wallet/recovery.ts', 'APPROVER_WARNING'],
  ['inherit.risk', 'wallet/inheritance.ts', 'INHERITANCE_RISK_STATEMENT'],
  ['inherit.heirSide', 'wallet/inheritance.ts', 'HEIR_SIDE_NOTE'],
  ['inherit.heirNewOwner', 'wallet/inheritance.ts', 'HEIR_NEW_OWNER_NOTE'],
  ['recover.newWalletPays', 'wallet/recovery.ts', 'NEW_WALLET_PAYS_NOTE'],
  ['recover.guardianSubmits', 'wallet/recovery.ts', 'GUARDIAN_SUBMITS_NOTE'],
  ['recovery.tradeOff', 'wallet/recovery.ts', 'GUARDIANS_TRADE_OFF'],
  ['recovery.trust.anyKey', 'wallet/recovery.ts', 'GUARDIANS_TRUST_LINES.0'],
  ['recovery.trust.signMessages', 'wallet/recovery.ts', 'GUARDIANS_TRUST_LINES.1'],
  ['recovery.trust.choose', 'wallet/recovery.ts', 'GUARDIANS_TRUST_LINES.2'],
  ['coldSign.qrContents', 'wallet/cold-signing.ts', 'COLD_SIGN_QR_CONTENTS'],
  ['coldSign.checkOnSigner', 'wallet/cold-signing.ts', 'COLD_SIGN_CHECK_ON_SIGNER'],
  ['coldSign.format', 'wallet/cold-signing.ts', 'COLD_SIGN_FORMAT_NOTE'],
  ['coldSign.scanNote', 'wallet/cold-signing.ts', 'COLD_SIGN_SCAN_NOTE'],
  ['coldSign.keptWhileOpen', 'wallet/cold-signing.ts', 'COLD_SIGN_REVIEW_AGAIN_NOTE'],
  ['wc.perm.erc7715Note', 'wallet/sessions.ts', 'ERC7715_LIMITATION_NOTE'],
  ['approvals.intro', 'wallet/approvals.ts', 'APPROVALS_EXPLAINER'],
  ['approvals.revokeErc20Note', 'wallet/approvals.ts', 'REVOKE_ERC20_NOTE'],
  ['approvals.revokeOperatorNote', 'wallet/approvals.ts', 'REVOKE_OPERATOR_NOTE'],
  ['sessions.recurring.startsWhen', 'wallet/recurring.ts', 'RECURRING_START_NOTE'],
  ['sessions.subscription.startsWhen', 'wallet/subscriptions.ts', 'SUBSCRIPTION_START_NOTE'],
  ['sessions.recurring.audit', 'wallet/recurring.ts', 'RECURRING_AUDIT_NOTE'],
  ['sessions.subscription.audit', 'wallet/subscriptions.ts', 'SUBSCRIPTION_AUDIT_NOTE'],
  ['delegation.setCodeWarning', 'wallet/delegation.ts', 'SET_CODE_WARNING'],
  ['delegation.receiveNote', 'wallet/delegation.ts', 'UPGRADE_RECEIVE_NOTE'],
  ['dca.form.intro', 'wallet/dca.ts', 'DCA_FORM_INTRO'],
  ['dca.whileOpen', 'wallet/dca.ts', 'DCA_WHILE_OPEN_NOTE'],
  ['dca.spendingNote', 'wallet/dca.ts', 'DCA_SPENDING_NOTE'],
  ['dca.startsWhen', 'wallet/dca.ts', 'DCA_START_NOTE'],
  ['dca.confirmEach', 'wallet/dca.ts', 'DCA_PAY_PROMPT_NOTE'],
  ['dca.audit', 'wallet/dca.ts', 'DCA_AUDIT_NOTE'],
  ['dca.setupGas', 'wallet/dca.ts', 'DCA_INSTALL_PADDING_NOTE'],
  ['upgrade.pendingNotDeployed', 'wallet/delegation.ts', 'PENDING_UPGRADE_UNAVAILABLE_WARNING'],
  ['upgrade.noSimulation.upgrade', 'wallet/delegation.ts', 'SET_CODE_NO_SIMULATION_NOTE'],
  ['upgrade.noSimulation.revoke', 'wallet/delegation.ts', 'REVOKE_NO_SIMULATION_NOTE'],
  ['upgrade.revokeNote', 'wallet/delegation.ts', 'REVOKE_NOTE'],
  ['passkey.wipeNote', 'wallet/passkeys.ts', 'PASSKEY_WIPE_NOTE'],
];
// The size of slice p29-L's block: the ids recorded from 44c7e43, and how many are literals, templates and composites.
const P29L_COUNT = 721;
const P29L_KINDS = '557,164,0';
const P29L_CONSTANTS = {};
// A name of the form NAME.N is element N of an exported array of sentences (recovery.ts GUARDIANS_TRUST_LINES).
for (const [id, mod, name] of P29L_CONSTANT_SOURCES) {
  const [exported, index] = name.split('.');
  const value = (await import(`../src/${mod}`))[exported];
  P29L_CONSTANTS[id] = index === undefined ? value : value?.[Number(index)];
}

// Slice p29-M: the entries whose English a screen shows from an exported constant of a wallet or config module.
const P29M_CONSTANT_SOURCES = [
  ['approvals.note.nftIndexerMissing', 'wallet/approvals.ts', 'NFT_UNCONFIGURED_NOTE'],
  ['network.failure.noAnswerSentence', 'config/endpoint-probe.ts', 'NO_ANSWER_SENTENCE'],
  ['network.failure.endpointErrorAnswer', 'config/endpoint-probe.ts', 'ENDPOINT_ERROR_ANSWER_SENTENCE'],
];
const P29M_CONSTANTS = {};
for (const [id, mod, name] of P29M_CONSTANT_SOURCES) P29M_CONSTANTS[id] = (await import(`../src/${mod}`))[name];

// Slice p29-N: the entries whose English a screen shows from an exported constant of a wallet, config or screen module
// (a name of the form NAME.N is element N of an exported array). A screen file cannot be imported under Node, so its
// constant is read from the source: the string literals of its `export const` joined as the source joins them.
const P29N_CONSTANT_SOURCES = [
  ['approvals.scope.testnetChecked', 'wallet/approvals.ts', 'TESTNET_APPROVALS_SCOPE_NOTE'],
  ['approvals.scope.trackedOnly', 'wallet/approvals.ts', 'APPROVALS_SCOPE_NOTE'],
  ['risk.age.uncheckedLine', 'wallet/risk.ts', 'CONTRACT_AGE_UNKNOWN_LINE'],
  ['risk.first.noneFound', 'wallet/risk.ts', 'FIRST_INTERACTION_NONE_FOUND'],
  ['multisig.refusal.messageSigningOff', 'wallet/multisig.ts', 'MULTISIG_ERC1271_REFUSAL'],
  ['inherit.how.heirStartsClock', 'wallet/inheritance.ts', 'INHERITANCE_HOW_IT_WORKS.0'],
  ['inherit.how.approvalsUnannounced', 'wallet/inheritance.ts', 'INHERITANCE_HOW_IT_WORKS.1'],
  ['inherit.how.noProofOfLife', 'wallet/inheritance.ts', 'INHERITANCE_HOW_IT_WORKS.2'],
  ['inherit.how.oneGuardianSet', 'wallet/inheritance.ts', 'INHERITANCE_HOW_IT_WORKS.3'],
  ['passkey.gate.expoGoNoModule', 'wallet/passkeys.ts', 'PASSKEY_GATE_NOTE_NO_MODULE'],
  ['passkey.gate.rpIdUnset', 'wallet/passkeys.ts', 'PASSKEY_GATE_NOTE_NO_RP_ID'],
  ['browser.residuals.cannotPrevent', 'screens/BrowserScreen.tsx', 'BROWSER_RESIDUALS'],
];
/** The value of `export const NAME = '…' + '…'` in a source file (string literals and `+` only), or undefined. */
function exportedStringFromSource(rel, name) {
  const sf = ts.createSourceFile(rel, read(`src/${rel}`), ts.ScriptTarget.Latest, true, rel.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const fold = (e) => {
    if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text;
    if (ts.isParenthesizedExpression(e)) return fold(e.expression);
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const a = fold(e.left);
      const b = fold(e.right);
      return a === undefined || b === undefined ? undefined : a + b;
    }
    return undefined;
  };
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st) || !st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return fold(d.initializer);
  }
  return undefined;
}
const P29N_CONSTANTS = {};
for (const [id, mod, name] of P29N_CONSTANT_SOURCES) {
  const [exported, index] = name.split('.');
  if (mod.startsWith('screens/') || mod.startsWith('components/')) {
    P29N_CONSTANTS[id] = exportedStringFromSource(mod, exported);
    continue;
  }
  const value = (await import(`../src/${mod}`))[exported];
  P29N_CONSTANTS[id] = index === undefined ? value : value?.[Number(index)];
}
{
  // Two texts held inside a module's data rather than in a constant of their own.
  const PKM = await import('../src/wallet/passkeys.ts');
  const unsupported = PKM.passkeyGate({ rpId: 'wallet.example.com', nativePresent: true, platformSupported: false });
  P29N_CONSTANTS['passkey.gate.deviceUnsupported'] = unsupported.ok ? undefined : unsupported.reason;
  const DEF = await import('../src/config/defaults.ts');
  P29N_CONSTANTS['settings.endpoint.dogecoinNoKeyless'] = DEF.DEFAULT_NETWORKS.find((n) => n.chainId === 'bip122:1a91e3dace36e2be3bf030a65679fe82')?.note;
}
/**
 * Slice p29-N's composites, assembled from the English the 15500d2 modules gave: for each composite entry, the
 * first golden output (or listed constant) in which the entry's template, with its placeholders as wildcards,
 * stands as a whole stretch of text; the template filled with the values found there must give that stretch back.
 */
function p29nCompositeOld() {
  const texts = [];
  const collect = (v) => {
    if (typeof v === 'string') texts.push(v);
    else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') Object.values(v).forEach(collect);
  };
  // The golden cases of slice p29-N (recorded from the 15500d2 modules), and the composites whose English is an
  // exported constant rather than a function's output.
  for (const c of JSON.parse(read('scripts/fixtures/i18n-p29n-golden.json')).cases) collect(c.out);
  texts.push(P29N_DEL.UPGRADE_EXPLANATION);
  // The Apps header of 15500d2 was the JSX text "Apps on " followed by {describeChain(evmChain.caip2)}, which React
  // renders as one string; the fixture's record locates the JSX text in that checkout.
  texts.push(`Apps on ${P29N_WC.describeChain('eip155:11155111')}`);
  const out = {};
  for (const [id, f] of Object.entries(FIXTURE.composite)) {
    if (f.base !== '15500d2') continue;
    const names = [];
    const pattern = en[id].split(/(\{[A-Za-z][A-Za-z0-9]*\})/).map((part) => {
      const m = /^\{([A-Za-z][A-Za-z0-9]*)\}$/.exec(part);
      if (!m) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (names.includes(m[1])) return `\\k<${m[1]}>`;
      names.push(m[1]);
      return `(?<${m[1]}>.+?)`;
    }).join('');
    const re = new RegExp(`(?:^|(?<= ))${pattern}(?=$| |\\.)`);
    let hit = null;
    for (const x of texts) { hit = re.exec(x); if (hit) break; }
    out[id] = hit ? [hit[0], I.fill(en[id], hit.groups ?? {})] : [`(no 15500d2 text matches ${id})`, en[id]];
  }
  return out;
}

// Slice p29-P: the entries whose English a screen shows from a value a wallet module (or the engine) exports, so its
// English stands at no call site of the screen that draws it: [id, the value]. The Bridge trust statements are the
// engine's own (packages/chains-evm, re-exported as BRIDGE_TRUST); a screen shows one through its entry only when it is
// exactly that text, so these equalities are what keeps the Spanish draft tied to the engine's words.
const P29P_LZ = P29P_ENGINE.LAYERZERO_OFT_TRUST;
const P29P_CCTP = P29P_ENGINE.CCTP_V2_TRUST;
const P29P_CONSTANT_SOURCES = [
  ['portfolio.note.readsBounded', P29P_PF.PORTFOLIO_READS_NOTE],
  ['bridge.trust.layerzeroVerification', P29P_LZ?.verification],
  ['bridge.trust.layerzeroControl', P29P_LZ?.control],
  ['bridge.trust.layerzeroRefundRule', P29P_LZ?.refundRule],
  ['bridge.trust.cctpVerification', P29P_CCTP?.verification],
  ['bridge.trust.cctpControl', P29P_CCTP?.control],
  ['bridge.trust.cctpRefundRule', P29P_CCTP?.refundRule],
  ['staking.statement.lidoRisksIntro', STK.LIDO_RISK_STATEMENT?.intro],
  ['staking.statement.rocketFaqIntro', STK.ROCKET_POOL_RISK_STATEMENT?.intro],
  ['browser.site.uniswapDescription', P29P_BS.BROWSER_SITES.find((x) => x.origin === 'https://app.uniswap.org')?.description],
  ['browser.site.uniswapReason', P29P_BS.BROWSER_SITES.find((x) => x.origin === 'https://app.uniswap.org')?.reason],
  ['browser.site.ensDescription', P29P_BS.BROWSER_SITES.find((x) => x.origin === 'https://app.ens.dev')?.description],
  ['browser.site.ensReason', P29P_BS.BROWSER_SITES.find((x) => x.origin === 'https://app.ens.dev')?.reason],
  ['subscriptions.preset.twoMinutesTesting', subsMod.SUBSCRIPTION_PERIOD_PRESETS[0]?.label],
  ['subscriptions.preset.oneDay', subsMod.SUBSCRIPTION_PERIOD_PRESETS[2]?.label],
  ['subscriptions.preset.thirtyDays', subsMod.SUBSCRIPTION_PERIOD_PRESETS[4]?.label],
];
const P29P_CONSTANTS = Object.fromEntries(P29P_CONSTANT_SOURCES);
/**
 * Slice p29-P's composites, assembled from the English the 9dbc218 modules gave (scripts/fixtures/i18n-p29p-golden.json),
 * on the same terms as p29nCompositeOld: the entry's template, with its placeholders as wildcards, must stand as a
 * whole stretch of one golden output, and the template filled with the values found there must give that stretch back.
 */
function p29pCompositeOld() {
  const texts = [];
  const collect = (v) => {
    if (typeof v === 'string') texts.push(v);
    else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') Object.values(v).forEach(collect);
  };
  for (const c of JSON.parse(read('scripts/fixtures/i18n-p29p-golden.json')).cases) collect(c.out);
  const out = {};
  for (const [id, f] of Object.entries(FIXTURE.composite)) {
    if (f.base !== '9dbc218') continue;
    const names = [];
    const pattern = en[id].split(/(\{[A-Za-z][A-Za-z0-9]*\})/).map((part) => {
      const m = /^\{([A-Za-z][A-Za-z0-9]*)\}$/.exec(part);
      if (!m) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (names.includes(m[1])) return `\\k<${m[1]}>`;
      names.push(m[1]);
      return `(?<${m[1]}>.+?)`;
    }).join('');
    // Anchored on both sides to a whole output: each p29-P composite is a whole line (or, for the scan progress, the
    // line after the "already read" prefix).
    const re = new RegExp(`(?:^|(?<= ))${pattern}$`);
    let hit = null;
    for (const x of texts) { hit = re.exec(x); if (hit) break; }
    out[id] = hit ? [hit[0], I.fill(en[id], hit.groups ?? {})] : [`(no 9dbc218 text matches ${id})`, en[id]];
  }
  return out;
}

/**
 * Slice p29-Q's composites. The module-built ones (the NFT tile's copies, the switcher's multisig row) on the same
 * terms as p29pCompositeOld, against the English the 95ee0e2 modules gave (scripts/fixtures/i18n-p29q-golden.json); the
 * Contacts scanner sentence against the template ContactsScreen.tsx built at 95ee0e2, copied here with the article
 * helper it called, for a label taking "a" and one taking "an".
 */
function p29qCompositeOld() {
  const texts = [];
  const collect = (v) => {
    if (typeof v === 'string') texts.push(v);
    else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') Object.values(v).forEach(collect);
  };
  for (const c of JSON.parse(read('scripts/fixtures/i18n-p29q-golden.json')).cases) collect(c.out);
  const oldRationale = (label) => `Point the camera at ${P29Q_AR.englishIndefiniteArticle(label)} ${label} address QR code. The camera is only used to read the code.`;
  const inline = {
    'contacts.scan.cameraRationale': [oldRationale('Base Sepolia'), I.fill(en['contacts.scan.cameraRationale'], { network: 'Base Sepolia' })],
    'contacts.scan.cameraRationaleAn': [oldRationale('Ethereum Sepolia'), I.fill(en['contacts.scan.cameraRationaleAn'], { network: 'Ethereum Sepolia' })],
  };
  const out = {};
  for (const [id, f] of Object.entries(FIXTURE.composite)) {
    if (f.base !== '95ee0e2') continue;
    if (inline[id]) {
      out[id] = inline[id];
      continue;
    }
    const names = [];
    const pattern = en[id].split(/(\{[A-Za-z][A-Za-z0-9]*\})/).map((part) => {
      const m = /^\{([A-Za-z][A-Za-z0-9]*)\}$/.exec(part);
      if (!m) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (names.includes(m[1])) return `\\k<${m[1]}>`;
      names.push(m[1]);
      return `(?<${m[1]}>.+?)`;
    }).join('');
    // Anchored on both sides to a whole output: each p29-Q module composite is a whole spoken label.
    const re = new RegExp(`^${pattern}$`);
    let hit = null;
    for (const x of texts) { hit = re.exec(x); if (hit) break; }
    out[id] = hit ? [hit[0], I.fill(en[id], hit.groups ?? {})] : [`(no 95ee0e2 text matches ${id})`, en[id]];
  }
  return out;
}

// The pinned constants of the wallet modules (the older suites read these).
const CONSTANTS = {
  'inbox.title': inbox.INBOX_TITLE, 'inbox.intro': inbox.INBOX_INTRO, 'inbox.pinNote': inbox.INBOX_PIN_NOTE,
  'inbox.scheduledNote': inbox.INBOX_SCHEDULED_NOTE, 'inbox.scheduledNoteIos': inbox.INBOX_SCHEDULED_NOTE_IOS, 'inbox.empty': inbox.INBOX_EMPTY, 'inbox.readOnly': inbox.INBOX_READ_ONLY_MESSAGE,
  'inbox.reset.title': inbox.INBOX_RESET_TITLE, 'inbox.reset.body': inbox.INBOX_RESET_BODY, 'inbox.markAllRead': inbox.INBOX_MARK_ALL_READ,
  'inbox.recurringDue.title': notif.RECURRING_DUE_TITLE, 'inbox.recurringDue.body': notif.RECURRING_DUE_BODY,
  'inbox.swapDue.title': notif.RECURRING_SWAP_DUE_TITLE, 'inbox.swapDue.body': notif.RECURRING_SWAP_DUE_BODY,
  'inbox.takeover.title': notif.TAKEOVER_TITLE, 'inbox.takeover.body': notif.TAKEOVER_BODY,
  'inbox.kind.priceAlert': notif.PRICE_ALERT_TITLE, 'inbox.priceAlert.body': notif.PRICE_ALERT_BODY,
  'settings.notifications': notif.NOTIFICATIONS_SECTION_TITLE,
  'settings.notifications.offWithPin': duress.NOTIFICATIONS_OFF_WITH_PIN,
  'settings.screenProtection.withPin': duress.SCREEN_PROTECTION_WITH_PIN_NOTE,
  'settings.autoLock.withPinNote': duress.AUTO_LOCK_WITH_PIN_NOTE,
  'settings.autoLock.hintWithPin': lock.AUTO_LOCK_HINT_WITH_PIN,
  'settings.notifications.offWithPassphrase': duress.NOTIFICATIONS_OFF_WITH_PASSPHRASE,
  'settings.screenProtection.withPassphrase': duress.SCREEN_PROTECTION_WITH_PASSPHRASE_NOTE,
  'settings.autoLock.withPassphraseNote': duress.AUTO_LOCK_WITH_PASSPHRASE_NOTE,
  'settings.autoLock.hintWithPassphrase': lock.AUTO_LOCK_HINT_WITH_PASSPHRASE,
  'inbox.passphraseNote': inbox.INBOX_PASSPHRASE_NOTE,
  'lock.hint.startedLocked': lock.lockScreenHint(true), 'lock.hint.background': lock.lockScreenHint(false),
  'lock.pin.prompt': duress.PIN_PAD_TITLE, 'lock.phr.prompt': duress.lockCopy('phr').lockScreenPrompt,
  'lock.pin.checking': duress.lockCopy('pin').checking, 'lock.phr.checking': duress.lockCopy('phr').checking,
  'lock.pin.waitOver': pin.PIN_WAIT_OVER_MESSAGE, 'lock.phr.waitOver': pin.PASSPHRASE_WAIT_OVER_MESSAGE,
  'readiness.duress-pin.reason': duress.DURESS_READINESS_REASON,
  'settings.section.privacy': sp.SCREEN_PROTECTION_TITLE, 'settings.screenProtection.switch': sp.SCREEN_PROTECTION_SWITCH_LABEL,
  'settings.screenProtection.platform': sp.SCREEN_PROTECTION_PLATFORM_NOTE, 'settings.screenProtection.always': sp.SCREEN_PROTECTION_ALWAYS_NOTE,
  'settings.screenProtection.applying': sp.describeScreenProtectionStatus({ state: 'applying' }),
  'settings.screenProtection.on': sp.describeScreenProtectionStatus({ state: 'on' }),
  'settings.screenProtection.releasing': sp.describeScreenProtectionStatus({ state: 'releasing' }),
  'settings.screenProtection.off': sp.describeScreenProtectionStatus({ state: 'off' }),
  'notice.importedKey': ids.IMPORTED_KEY_NOT_BACKED_UP, 'notice.watchOnly': ids.WATCH_ONLY_NOTICE,
  'home.noChain.imported': ids.IMPORTED_KEY_NO_CHAIN, 'home.noChain.watchOnly': ids.WATCH_ONLY_NO_CHAIN, 'home.noChain.multisig': ids.MULTISIG_NO_CHAIN,
  'home.multisig.notice': wo.MULTISIG_ACCOUNT_NOTICE, 'receive.multisig.note': wo.MULTISIG_RECEIVE_NOTE,
  'receive.watched.note': wo.WATCHED_ADDRESS_RECEIVE_NOTE, 'receive.title.watched': wo.WATCHED_ADDRESS_TITLE,
  'receive.recovered.note': RECOVERED_NOT_DERIVABLE_NOTE,
  'receive.smart.notDeployed': aa.SMART_ACCOUNT_NOT_DEPLOYED_NOTE, 'receive.smart.deployed': aa.SMART_ACCOUNT_DEPLOYED_NOTE,
  'receive.smart.label.recovered': aa.smartAccountAddressLabel({ recovered: true, accountType: 'kernel-v3.3' }),
  'receive.smart.label.kernel': aa.smartAccountAddressLabel({ accountType: 'kernel-v3.3' }),
  'receive.smart.label.simple': aa.smartAccountAddressLabel({ accountType: 'simple' }),
  'receive.smart.label': aa.smartAccountAddressLabel({ accountType: 'kernel-7702' }),
  'home.rebasing': REBASING_TOKEN_NOTE,
  'home.link.coldSign': COLD_SIGN_HOME_LINK.replace(/\s+↗$/, ''), 'home.link.coldSign.hint': COLD_SIGN_LINK_HINT,
  'activity.row.unavailable': as.ROW_DETAILS_UNAVAILABLE_LINE, 'activity.row.loading': as.ROW_DETAILS_LOADING_LABEL,
  'activity.failedIncoming': as.FAILED_INCOMING_TITLE, 'activity.loadMoreRetry': LOAD_MORE_RETRY_FOOTER,
  'activity.note.privacy': NOTE_PRIVACY_LINE,
  'activity.direction.in': directionLabel('in'), 'inbox.kind.sent': directionLabel('out'), 'activity.direction.self': directionLabel('self'),
  'readiness.blockers': R.PLAIN_BLOCKERS, 'readiness.blockers.protected': R.PLAIN_BLOCKERS_PROTECTED, 'readiness.blockers.unprotected': R.PLAIN_BLOCKERS_UNPROTECTED,
  'readiness.status.mainnetOk': R.READINESS_STATUS_LABEL['mainnet-ok'], 'readiness.status.testnetOnly': R.READINESS_STATUS_LABEL['testnet-only'],
  'readiness.status.blocked': R.READINESS_STATUS_LABEL.blocked,
  // Pass p22b: the cheap migrations whose English a wallet module exports.
  'settings.section.recordsBackup': RECORDS_BACKUP_SECTION_TITLE,
  'settings.section.appPin': duress.APP_PIN_SECTION_TITLE, 'settings.appLock.switch': duress.APP_LOCK_SWITCH_LABEL,
  'send.recipient.namesHint': SEND_RECIPIENT_NAMES_HINT,
  'send.recipient.placeholder.names': sendRecipientPlaceholder({ namesOffered: true, ethereum: true, symbol: 'ETH' }),
  'settings.autoLock.off': AUTO_LOCK_CHOICES[0].label, 'settings.autoLock.1min': AUTO_LOCK_CHOICES[1].label, 'settings.autoLock.5min': AUTO_LOCK_CHOICES[2].label,
  // Phase 23 item 8 (the second pass): the smart-account confirm's module
  // labels and notes, shown through the Row / WarningBox sinks or localize.
  'aa.fee.selfPaid': aa.AA_SELF_PAID_FEE_SENTENCE, 'aa.deposit.row': aa.AA_DEPOSIT_ROW_LABEL, 'aa.deposit.note': aa.AA_DEPOSIT_NOTE,
  'aa.kernelNote.alchemy': aa.KERNEL_BUNDLER_NOTE, 'aa.kernelNote.neutral': aa.KERNEL_DEPLOYMENT_NEUTRAL_NOTE, 'aa.kernelNote.noBundler': aa.KERNEL_DEPLOYMENT_NO_BUNDLER_NOTE,
  'aa.sender.multisig': aa.aaSenderLabel({ accountType: 'kernel-multisig' }), 'aa.sender.7702': aa.aaSenderLabel({ eip7702: { delegate: '0x' } }),
  'aa.sender.recovered': aa.aaSenderLabel({ recovered: true }), 'aa.sender.smart': aa.aaSenderLabel({}),
  'aa.accountType.kernel7702': aa.aaAccountTypeLabel('kernel-7702'), 'aa.accountType.multisig': aa.aaAccountTypeLabel('kernel-multisig'),
  'aa.accountType.kernel': aa.aaAccountTypeLabel('kernel-v3.3'), 'aa.accountType.simple': aa.aaAccountTypeLabel('simple'),
  'settings.custom.symbolNote': cnets.NATIVE_SYMBOL_NOTE, 'settings.custom.readOnly': cnets.CUSTOM_NETWORKS_READ_ONLY_MESSAGE,
  'settings.insecureEndpoint': INSECURE_ENDPOINT_MESSAGE,
  'settings.passkey.explanation': passkeys.PASSKEY_EXPLANATION, 'settings.passkey.risk': passkeys.PASSKEY_SELF_CALL_RISK, 'settings.passkey.audit': passkeys.PASSKEY_AUDIT_NOTE,
  'settings.multisig.listHint': wo.MULTISIG_LIST_HINT, 'settings.multisig.blurb': MULTISIG_SETTINGS_BLURB,
  'settings.spending.hint': SPENDING_SETTINGS_HINT, 'settings.spending.honesty': SPENDING_HONESTY_SENTENCE,
  'settings.dev.minFee.switch': MINIMUM_FEE_REHEARSAL_SWITCH_LABEL, 'settings.dev.minFee.hint': MINIMUM_FEE_REHEARSAL_HINT,
  'settings.protect.title': ppc.PROTECT_CONFIRM_TITLE, 'settings.protect.titleButton': ppc.PROTECT_BUTTON_TITLE, 'settings.protect.message': ppc.PROTECT_CONFIRM_MESSAGE,
  'settings.protect.cancelled': ppc.CANCELLED_TEXT, 'settings.protect.notAttempted': ppc.NOT_ATTEMPTED_TEXT, 'settings.protect.noStrongBiometrics': ppc.NO_STRONG_BIOMETRICS_TEXT,
  'settings.protect.policyOff': ppc.POLICY_OFF_TEXT, 'settings.protect.reverted': ppc.REVERTED_TEXT, 'settings.protect.standardCopy': ppc.STANDARD_COPY_NOTE,
  'settings.wc.status.saved': wcm.WC_PROJECT_ID_SAVED_STATUS, 'settings.wc.status.builtIn': wcm.WC_PROJECT_ID_BUILT_IN_STATUS,
  'settings.wc.clear.label': wcm.WC_PROJECT_ID_CLEAR_LABEL, 'settings.wc.clear.a11y': wcm.WC_PROJECT_ID_CLEAR_A11Y_LABEL,
  'settings.wc.clear.title': wcm.WC_PROJECT_ID_CLEAR_CONFIRM_TITLE, 'settings.wc.clear.message': wcm.WC_PROJECT_ID_CLEAR_CONFIRM_MESSAGE,
  // The app lock's copy of both kinds (duress.ts LOCK_COPY and its constants) and the refusals (pin.ts).
  'settings.appLock.kind.pin': duress.APP_LOCK_KIND_CHOICES.pin, 'settings.appLock.kind.phr': duress.APP_LOCK_KIND_CHOICES.phr,
  'settings.appLock.kindLabel': duress.APP_LOCK_KIND_CHOICE_LABEL, 'settings.appLock.offStatus': duress.APP_LOCK_OFF_STATUS,
  'settings.appLock.backupNote': duress.APP_LOCK_BACKUP_NOTE, 'settings.appLock.strength': duress.LOCK_STRENGTH_NOTE,
  'settings.appLock.passphraseAdvice': duress.PASSPHRASE_ADVICE, 'settings.appLock.keyboardNote': duress.PASSPHRASE_KEYBOARD_NOTE,
  'settings.appLock.sameKind': duress.LOCK_SAME_KIND_NOTE, 'settings.appLock.noCopy': duress.PASSPHRASE_NO_COPY_NOTE,
  'settings.duress.funding': duress.DURESS_FUNDING_NOTE, 'settings.duress.mustDiffer': duress.DURESS_MUST_DIFFER,
  'settings.appLock.notCompleted': duress.PIN_ACTION_NOT_COMPLETED, 'settings.appLock.backupMismatch': duress.PIN_BACKUP_MISMATCH,
  'settings.appPin.what': duress.LOCK_COPY.pin.whatNote, 'settings.appPin.limits': duress.LOCK_COPY.pin.limitsNote, 'settings.appPin.costs': duress.LOCK_COPY.pin.costsNote,
  'settings.appPin.on': duress.LOCK_COPY.pin.onStatus, 'settings.appPin.change': duress.LOCK_COPY.pin.changeButton, 'settings.appPin.switch': duress.LOCK_COPY.pin.switchButton,
  'settings.duress.pin.title': duress.LOCK_COPY.pin.duressTitle, 'settings.duress.pin.explanation': duress.LOCK_COPY.pin.duressExplanation,
  'settings.duress.pin.claim': duress.LOCK_COPY.pin.duressHonestClaim, 'settings.duress.pin.backup': duress.LOCK_COPY.pin.duressBackupNote,
  'settings.duress.pin.needs': duress.LOCK_COPY.pin.duressNeeds, 'settings.duress.pin.set': duress.LOCK_COPY.pin.duressSetStatus,
  'settings.duress.pin.notSet': duress.LOCK_COPY.pin.duressNotSetStatus, 'settings.duress.pin.add': duress.LOCK_COPY.pin.addDuressButton,
  'settings.duress.pin.change': duress.LOCK_COPY.pin.changeDuressButton, 'settings.duress.pin.remove': duress.LOCK_COPY.pin.removeDuressButton,
  'settings.appPin.remove.title': duress.LOCK_COPY.pin.removeTitle, 'settings.appLock.remove.body': duress.LOCK_COPY.pin.removeBody,
  'settings.appPin.remove.withDuress': duress.LOCK_COPY.pin.removeWithDuressBody, 'settings.duress.pin.remove.title': duress.LOCK_COPY.pin.removeDuressTitle,
  'settings.duress.pin.remove.body': duress.LOCK_COPY.pin.removeDuressBody,
  'settings.appPin.prompt.current': duress.LOCK_COPY.pin.prompts.current, 'settings.appPin.prompt.choose': duress.LOCK_COPY.pin.prompts.choose,
  'settings.appPin.prompt.chooseAgain': duress.LOCK_COPY.pin.prompts.chooseAgain, 'settings.duress.pin.prompt.choose': duress.LOCK_COPY.pin.prompts.chooseDuress,
  'settings.duress.pin.prompt.chooseAgain': duress.LOCK_COPY.pin.prompts.chooseDuressAgain,
  'settings.appPin.result.on': duress.LOCK_COPY.pin.results.on, 'settings.appPin.result.changed': duress.LOCK_COPY.pin.results.changed,
  'settings.appPin.result.off': duress.LOCK_COPY.pin.results.off, 'settings.duress.pin.result.set': duress.LOCK_COPY.pin.results.duressSet,
  'settings.duress.pin.result.changed': duress.LOCK_COPY.pin.results.duressChanged, 'settings.duress.pin.result.removed': duress.LOCK_COPY.pin.results.duressRemoved,
  'settings.appPin.result.switched': duress.LOCK_COPY.pin.results.switched,
  'settings.appPassphrase.title': duress.LOCK_COPY.phr.sectionTitle, 'settings.appPassphrase.what': duress.LOCK_COPY.phr.whatNote,
  'settings.appPassphrase.limits': duress.LOCK_COPY.phr.limitsNote, 'settings.appPassphrase.costs': duress.LOCK_COPY.phr.costsNote,
  'settings.appPassphrase.on': duress.LOCK_COPY.phr.onStatus, 'settings.appPassphrase.change': duress.LOCK_COPY.phr.changeButton,
  'settings.appPassphrase.switch': duress.LOCK_COPY.phr.switchButton, 'settings.duress.phr.title': duress.LOCK_COPY.phr.duressTitle,
  'settings.duress.phr.explanation': duress.LOCK_COPY.phr.duressExplanation, 'settings.duress.phr.claim': duress.LOCK_COPY.phr.duressHonestClaim,
  'settings.duress.phr.backup': duress.LOCK_COPY.phr.duressBackupNote, 'settings.duress.phr.needs': duress.LOCK_COPY.phr.duressNeeds,
  'settings.duress.phr.set': duress.LOCK_COPY.phr.duressSetStatus, 'settings.duress.phr.notSet': duress.LOCK_COPY.phr.duressNotSetStatus,
  'settings.duress.phr.add': duress.LOCK_COPY.phr.addDuressButton, 'settings.duress.phr.change': duress.LOCK_COPY.phr.changeDuressButton,
  'settings.duress.phr.remove': duress.LOCK_COPY.phr.removeDuressButton, 'settings.appPassphrase.remove.title': duress.LOCK_COPY.phr.removeTitle,
  'settings.appPassphrase.remove.withDuress': duress.LOCK_COPY.phr.removeWithDuressBody, 'settings.duress.phr.remove.title': duress.LOCK_COPY.phr.removeDuressTitle,
  'settings.duress.phr.remove.body': duress.LOCK_COPY.phr.removeDuressBody,
  'settings.appPassphrase.prompt.current': duress.LOCK_COPY.phr.prompts.current, 'settings.appPassphrase.prompt.choose': duress.LOCK_COPY.phr.prompts.choose,
  'settings.appPassphrase.prompt.chooseAgain': duress.LOCK_COPY.phr.prompts.chooseAgain, 'settings.duress.phr.prompt.choose': duress.LOCK_COPY.phr.prompts.chooseDuress,
  'settings.duress.phr.prompt.chooseAgain': duress.LOCK_COPY.phr.prompts.chooseDuressAgain,
  'settings.appPassphrase.result.on': duress.LOCK_COPY.phr.results.on, 'settings.appPassphrase.result.changed': duress.LOCK_COPY.phr.results.changed,
  'settings.appPassphrase.result.off': duress.LOCK_COPY.phr.results.off, 'settings.duress.phr.result.set': duress.LOCK_COPY.phr.results.duressSet,
  'settings.duress.phr.result.changed': duress.LOCK_COPY.phr.results.duressChanged, 'settings.duress.phr.result.removed': duress.LOCK_COPY.phr.results.duressRemoved,
  'settings.appPassphrase.result.switched': duress.LOCK_COPY.phr.results.switched,
  'settings.appLock.pin.format': pinm.PIN_FORMAT_MESSAGE, 'settings.appLock.pin.notUsable': pinm.PIN_NOT_USABLE_MESSAGE, 'settings.appLock.pin.mismatch': pinm.PIN_MISMATCH_MESSAGE,
  'settings.appLock.phr.length': pinm.PASSPHRASE_LENGTH_MESSAGE, 'settings.appLock.phr.edgeSpace': pinm.PASSPHRASE_EDGE_SPACE_MESSAGE,
  'settings.appLock.phr.control': pinm.PASSPHRASE_CONTROL_MESSAGE, 'settings.appLock.phr.invalidText': pinm.PASSPHRASE_INVALID_TEXT_MESSAGE,
  'settings.appLock.phr.notUsable': pinm.PASSPHRASE_NOT_USABLE_MESSAGE, 'settings.appLock.phr.phraseWords': pinm.PASSPHRASE_PHRASE_WORDS_MESSAGE,
  'settings.appLock.phr.mismatch': pinm.PASSPHRASE_MISMATCH_MESSAGE,
  'settings.notifications.switch': notif.NOTIFICATIONS_SWITCH_LABEL, 'settings.notifications.what': notif.NOTIFICATIONS_WHAT_NOTE,
  'settings.notifications.privacy': notif.NOTIFICATIONS_PRIVACY_NOTE, 'settings.notifications.limits': notif.NOTIFICATIONS_LIMITS_NOTE, 'settings.notifications.limitsIos': notif.NOTIFICATIONS_LIMITS_NOTE_IOS,
  'settings.notifications.statusOff': notif.describeNotificationsStatus({ state: 'off' }), 'settings.notifications.statusOn': notif.describeNotificationsStatus({ state: 'on' }),
  'settings.notifications.denied': notif.NOTIFICATIONS_DENIED_TEXT,
  'accounts.watch.intro': wo.WATCH_ADDRESS_INTRO, 'accounts.watch.privacy': wo.WATCH_ADDRESS_PRIVACY_NOTE, 'accounts.watchOnly.listHint': wo.WATCH_ONLY_LIST_HINT,
  'accounts.watch.buttonHint': wo.WATCH_ADDRESS_BUTTON_HINT, 'accounts.watchOnly.rowNote': wo.WATCH_ONLY_ACCOUNTS_ROW_NOTE,
  'accounts.watchedWas': wo.PHRASE_ACCOUNT_WAS_WATCHED_TITLE, 'accounts.stopWatching.title': wo.REMOVE_WATCH_ONLY_TITLE,
  'accounts.revealImported.message': ikeys.REVEAL_IMPORTED_MESSAGE, 'accounts.revealImported.title': ikeys.REVEAL_IMPORTED_TITLE,
  'accounts.removeImported.title': ikeys.REMOVE_IMPORTED_TITLE, 'accounts.removeImported.confirmTitle': ikeys.REMOVE_IMPORTED_CONFIRM_TITLE,
  'accounts.removeImported.confirmMessage': ikeys.REMOVE_IMPORTED_CONFIRM_MESSAGE, 'accounts.importedWas': ikeys.PHRASE_ACCOUNT_WAS_IMPORTED_TITLE,
  'accounts.multisig.listHint': MULTISIG_ACCOUNTS_LIST_HINT,
  'recordsBackup.what': rbk.RECORDS_BACKUP_WHAT_NOTE, 'recordsBackup.key': rbk.RECORDS_BACKUP_KEY_NOTE, 'recordsBackup.notIncluded': rbk.RECORDS_BACKUP_NOT_INCLUDED_NOTE,
  'recordsBackup.merge': rbk.RECORDS_BACKUP_MERGE_NOTE, 'recordsBackup.file': rbk.RECORDS_BACKUP_FILE_NOTE, 'recordsBackup.export': rbk.RECORDS_BACKUP_EXPORT_BUTTON,
  'recordsBackup.import': rbk.RECORDS_BACKUP_IMPORT_BUTTON, 'recordsBackup.confirmTitle': rbk.RECORDS_BACKUP_CONFIRM_TITLE,
  'sessions.audit': sessionsMod.SESSIONS_AUDIT_NOTE, 'sessions.wipeWarning': sessionsMod.SESSIONS_WIPE_WARNING, 'sessions.installMode': sessionsMod.SESSIONS_INSTALL_MODE_NOTE,
  'sessions.subscription.keyWarning': subsMod.SUBSCRIPTION_KEY_WARNING, 'sessions.installedPermissionId': subsMod.INSTALLED_PERMISSION_ID_LABEL,
  'sessions.subscription.expiredUnhanded': subsMod.SUBSCRIPTION_EXPIRED_UNHANDED_TEXT,
  'sessions.recurring.cardNote': recMod.RECURRING_CARD_NOTE, 'sessions.recurring.completed': recMod.RECURRING_COMPLETED_TEXT,
  'sessions.recurring.intro': recMod.RECURRING_FORM_INTRO, 'sessions.recurring.reminders': recMod.RECURRING_LATER_SLICE_NOTE,
  'sessions.recurring.payPrompt': recMod.RECURRING_PAY_PROMPT_NOTE, 'sessions.recurring.spending': recMod.RECURRING_SPENDING_NOTE,
  'sessions.recurring.whileOpen': recMod.RECURRING_WHILE_OPEN_NOTE, 'sessions.dca.reservation': dcaMod.DCA_ESTIMATE_RESERVATION_NOTE,
  'dca.cardNote': dcaMod.DCA_CARD_NOTE, 'dca.completed': dcaMod.DCA_COMPLETED_TEXT,
  'coldAa.requestCaption': coldAa.COLD_AA_REQUEST_CAPTION, 'coldAa.switch': coldAa.COLD_AA_SWITCH_LABEL, 'coldAa.switch.hint': coldAa.COLD_AA_SWITCH_HINT,
  'coldAa.accountNote': coldAa.COLD_AA_ACCOUNT_NOTE, 'coldAa.paymasterNotUsed': coldAa.COLD_AA_PAYMASTER_NOT_USED_NOTE, 'coldAa.ownerRow': coldAa.COLD_AA_OWNER_ROW_LABEL,
  'coldAa.qrContents': coldAa.COLD_AA_QR_CONTENTS, 'coldAa.checkOnSigner': coldAa.COLD_AA_CHECK_ON_SIGNER, 'coldAa.formatNote': coldAa.COLD_AA_FORMAT_NOTE,
  'coldAa.feesFixed': coldAa.COLD_AA_FEES_FIXED_NOTE, 'coldAa.scanNote': coldAa.COLD_AA_SCAN_NOTE, 'coldAa.reviewAgain': coldAa.COLD_AA_REVIEW_AGAIN_NOTE,
  'coldAa.submit': coldAa.COLD_AA_SUBMIT_BUTTON, 'coldAa.scanRationale': coldAa.COLD_AA_SCAN_RATIONALE,
  'send.aa.estimatePassed': coldAa.COLD_AA_ESTIMATE_PASSED,
  'broadcast.unknown.title': bcast.BROADCAST_OUTCOME_UNKNOWN_TITLE, 'broadcast.handedOver.title': bcast.BROADCAST_ALREADY_HANDED_OVER_TITLE,
  'broadcast.handedOver': bcast.BROADCAST_ALREADY_HANDED_OVER_SENTENCE,
  'broadcast.handedOverUnlisted': bcast.BROADCAST_ALREADY_HANDED_OVER_UNLISTED_SENTENCE,
  'broadcast.open.title': bcast.BROADCAST_OUTCOME_OPEN_TITLE, 'broadcast.tx.openUnlisted': bcast.BROADCAST_TX_OPEN_UNLISTED_SENTENCE,
  'broadcast.userop.open': bcast.BROADCAST_USEROP_OPEN_SENTENCE, 'broadcast.userop.openUnlisted': bcast.BROADCAST_USEROP_OPEN_UNLISTED_SENTENCE,
  'broadcast.open': bcast.BROADCAST_OPEN_SENTENCE,
  // Slice p31-10: the "nonce too low" outcome whose lookup by hash failed.
  'broadcast.nonceUsed.title': bcast.BROADCAST_OUTCOME_NONCE_USED_TITLE, 'broadcast.tx.nonceUsedUnlisted': bcast.BROADCAST_TX_NONCE_USED_UNLISTED_SENTENCE,
  // Phase 23 item 8 (the third pass): the constants Bridge, Multisig and Home show through the accessor.
  'home.delegation.foreign': FOREIGN_DELEGATE_WARNING,
  'bridge.intro': BR.BRIDGE_INTRO, 'bridge.choiceNote': BR.BRIDGE_CHOICE_NOTE, 'bridge.timeNotPromise': BR.BRIDGE_TIME_NOT_PROMISE,
  'bridge.feeBeforeQuote': BR.BRIDGE_FEE_BEFORE_QUOTE, 'bridge.singleProvider': BR.BRIDGE_SINGLE_PROVIDER_NOTE,
  'bridge.amount.placeholder': BR.BRIDGE_AMOUNT_PLACEHOLDER, 'bridge.amount.placeholderUsdc': BR.BRIDGE_USDC_AMOUNT_PLACEHOLDER,
  'bridge.records.note': BR.BRIDGE_RECORDS_NOTE, 'bridge.records.readOnly': BR.BRIDGE_RECORDS_READ_ONLY_MESSAGE,
  'bridge.providerComing': BR.BRIDGE_PROVIDER_COMING_NOTE, 'bridge.refusal.nativeSmart': BR.BRIDGE_NATIVE_SMART_RECIPIENT_REFUSAL,
  'bridge.logTooOld': BR.BRIDGE_LOG_TOO_OLD, 'bridge.logTooOldCctp': BR.BRIDGE_LOG_TOO_OLD_CCTP,
  'bridge.userop.waiting': BR.BRIDGE_USEROP_WAITING, 'bridge.userop.notIncluded': BR.BRIDGE_USEROP_NOT_INCLUDED,
  'bridge.userop.reverted': BR.BRIDGE_USEROP_REVERTED, 'bridge.userop.malformed': BR.BRIDGE_USEROP_RECEIPT_MALFORMED,
  'bridge.cctp.firstMintPaymaster': BR.CCTP_FIRST_MINT_PAYMASTER_NOTE,
  'multisig.freshDeploy': MS.MULTISIG_FRESH_DEPLOY_NOTE, 'multisig.feesLine': MS.MULTISIG_FEES_LINE, 'multisig.unaudited': MS.MULTISIG_UNAUDITED_NOTE,
  'multisig.deployNote': MS.MULTISIG_DEPLOY_NOTE, 'multisig.fundAndRetry': MS.MULTISIG_FUND_AND_RETRY, 'multisig.phraseSignerOnly': MS.MULTISIG_PHRASE_SIGNER_ONLY,
  'multisig.config.singleSigner': MS.MULTISIG_SINGLE_SIGNER_REFUSAL, 'multisig.approval.submitter': MS.MULTISIG_SUBMITTER_APPROVAL_REFUSAL,
  'multisig.storeDamaged': MS.MULTISIG_STORE_DAMAGED, 'multisig.remove.title': MS.REMOVE_MULTISIG_TITLE,
  'multisig.chain.match': MS.MULTISIG_DEPLOYED_MATCH_NOTE, 'multisig.chain.notVisible': MS.MULTISIG_DEPLOYED_NOT_VISIBLE_NOTE,
  'multisig.depositNote': MS.MULTISIG_DEPOSIT_NOTE, 'multisig.funding.recordedDeploy': MS.MULTISIG_RECORDED_DEPLOY_COST_NOTE,
  'multisig.funding.recordedLater': MS.MULTISIG_RECORDED_LATER_COST_NOTE, 'multisig.preview.note': MS.MULTISIG_PREVIEW_NOTE,
  'multisig.preview.undeployed': MS.MULTISIG_PREVIEW_UNDEPLOYED_NOTE, 'multisig.qr.tooLarge': MS.MULTISIG_QR_TOO_LARGE,
  'multisig.scan.request': MS.MULTISIG_SCAN_REQUEST_TITLE, 'multisig.scan.approval': MS.MULTISIG_SCAN_APPROVAL_TITLE,
  'multisig.scan.record': MS.MULTISIG_SCAN_RECORD_TITLE, 'multisig.scan.next': MS.MULTISIG_SCAN_NEXT_TITLE,
  'multisig.scan.startOver': MS.MULTISIG_SCAN_START_OVER_TITLE, 'multisig.scan.requestRationale': MS.MULTISIG_SCAN_REQUEST_RATIONALE,
  'multisig.scan.approvalRationale': MS.MULTISIG_SCAN_APPROVAL_RATIONALE, 'multisig.scan.recordRationale': MS.MULTISIG_SCAN_RECORD_RATIONALE,
  'multisig.scan.requestNote': MS.MULTISIG_SCAN_REQUEST_NOTE, 'multisig.scan.recordNote': MS.MULTISIG_SCAN_RECORD_NOTE,
  'multisig.scan.approvalNote': MS.MULTISIG_SCAN_APPROVAL_NOTE, 'multisig.unverifiedNetwork': MULTISIG_UNVERIFIED_NETWORK_NOTE,
  'multisig.refused.guardians': MS.multisigFeatureRefusal('guardians'), 'multisig.refused.inheritance': MS.multisigFeatureRefusal('inheritance'),
  'multisig.refused.passkeys': MS.multisigFeatureRefusal('passkeys'), 'multisig.refused.sessionKeys': MS.multisigFeatureRefusal('session-keys'),
  'multisig.refused.eip7702': MS.multisigFeatureRefusal('eip7702'), 'multisig.refused.ownerRotation': MS.multisigFeatureRefusal('owner-rotation'),
  // Phase 23 item 8 (the fourth pass): the module constants the migrated functions now read through the table.
  'tokenGas.circle.spreadNote': TGM.TOKEN_GAS_SPREAD_NOTE, 'tokenGas.oracle.baseSepolia': TGM.TOKEN_GAS_FIXED_ORACLE_NOTE,
  'tokenGas.circle.estimateAfterApproval': TGM.TOKEN_GAS_ESTIMATE_AFTER_APPROVAL, 'tokenGas.erc7677.markupLabel': TGM.ERC7677_MARKUP_LABEL,
  'tokenGas.erc7677.markupValue': TGM.ERC7677_MARKUP_VALUE, 'settings.custom.remove.kept': cnets.KEPT_ON_REMOVAL_SENTENCE,
  'settings.protect.unreadable': PHRASE_UNREADABLE_MESSAGE, 'accounts.backupHint.phraseOnly': ikeys.ACCOUNTS_PHRASE_ONLY_HINT,
  'accounts.backupHint.imported': ikeys.ACCOUNTS_WITH_IMPORTED_HINT, 'sessions.holder.merchant': subsMod.SUBSCRIPTION_KEY_HOLDER_TEXT,
  'sessions.holder.phoneOnly': recMod.RECURRING_KEY_HOLDER_TEXT, 'settings.pinCost.button': PCOST.PIN_COST_BUTTON,
  'settings.pinCost.stop': PCOST.PIN_COST_STOP_BUTTON, 'settings.pinCost.nativeStop': PCOST.PIN_COST_NATIVE_STOP_NOTE,
  // Phase 28 item 5: the spending-limit, preview and Solana constants the modules export (the screens localize them).
  'limits.blockTitle': SPP.SPENDING_BLOCK_TITLE, 'limits.unreadable.title': SPP.SPENDING_UNREADABLE_TITLE,
  'limits.unreadable.message': SPP.SPENDING_UNREADABLE_MESSAGE, 'limits.override.allowed': SPP.SPENDING_OVERRIDE_ALLOWED_SENTENCE,
  'limits.override.off': SPP.SPENDING_OVERRIDE_OFF_SENTENCE, 'limits.quoteBasis': SPP.SPENDING_QUOTE_BASIS_NOTE,
  'limits.reviewChecked': SPP.SPENDING_REVIEW_CHECKED_NOTE, 'limits.notCountedBefore': SPP.SPENDING_NOT_COUNTED_BEFORE_NOTE,
  'limits.screenExplainer': SPP.SPENDING_SCREEN_EXPLAINER, 'limits.noOnchain': SPP.SPENDING_NO_ONCHAIN_NOTE,
  'preview.title': SIMM.PREVIEW_TITLE, 'preview.unsupported': SIMM.PREVIEW_UNSUPPORTED_NOTE, 'preview.malformed': SIMM.PREVIEW_MALFORMED_NOTE,
  'preview.noEndpoint': SIMM.PREVIEW_NO_ENDPOINT_NOTE, 'preview.noChanges': SIMM.PREVIEW_NO_CHANGES, 'preview.footnote': SIMM.PREVIEW_FOOTNOTE,
  'preview.aaNote': SIMM.PREVIEW_AA_NOTE, 'preview.unreachable': SIMM.PREVIEW_UNREACHABLE_NOTE,
  'spl.devnetHint': SPLT.SPL_DEVNET_HINT, 'spl.mintInvalid': SPLT.SPL_MINT_ADDRESS_INVALID,
  ...P29K_CONSTANTS,
  ...P29L_CONSTANTS,
  ...P29M_CONSTANTS,
  ...P29N_CONSTANTS,
  ...P29P_CONSTANTS,
};
{
  const bad = Object.entries(CONSTANTS).filter(([id, v]) => en[id] !== v).map(([id, v]) => `${id}: ${JSON.stringify(en[id])} ≠ ${JSON.stringify(v)}`);
  check(`the ${Object.keys(CONSTANTS).length} entries that the wallet modules also export equal those constants byte for byte`, bad.length === 0, bad.slice(0, 4).join('; '));
  check('…the smart-account label for an unknown type is "Smart account" (the fall-through)', aa.smartAccountAddressLabel({ accountType: 'other' }) === 'Smart account');
}

// ---------------------------------------------------------------------------
console.log('check-i18n: the same English from the new text functions as from the old ones');
// ---------------------------------------------------------------------------
{
  const phrases = ['unknown', 'protected', 'unprotected'];
  const bad = [];
  for (const f of R.FEATURE_READINESS) {
    if (RT.readinessTitleText(f) !== f.title) bad.push(`${f.id} title`);
    for (const ph of phrases) if (RT.readinessReasonText(f, ph) !== R.readinessDisplayReason(f, ph)) bad.push(`${f.id} reason (${ph})`);
    if (RT.readinessStatusText(f.status) !== R.READINESS_STATUS_LABEL[f.status]) bad.push(`${f.id} status`);
    const oldNote = f.status === 'mainnet-ok' ? 'Cleared by the checklist.' : f.enforced
      ? 'Switched off on main networks in this build; it works on the test networks.'
      : 'Still works on mainnet in this build; not yet cleared for real funds.';
    if (RT.readinessEnforcementText(f) !== oldNote) bad.push(`${f.id} note`);
    if (RT.readinessEvidenceText(f) !== R.readinessEvidenceLine(f)) bad.push(`${f.id} evidence`);
    if (RT.readinessCardTitleText(f) !== `${f.title}: test networks only`) bad.push(`${f.id} card`);
  }
  check(`readiness: all ${R.FEATURE_READINESS.length} rows — title, reason for each of the 3 phrase states, status chip, enforcement line, evidence line, card title — equal the old text`,
    bad.length === 0, bad.join(', '));
  check('readiness: the intro and the hint equal READINESS_INTRO and READINESS_TESTNET_HINT',
    RT.readinessIntroText() === R.READINESS_INTRO && RT.readinessHintText() === R.READINESS_TESTNET_HINT);
  check('readiness: every row has a title and a reason entry', R.FEATURE_READINESS.every((f) => RT.readinessTitleId(f.id) in en && RT.readinessReasonId(f.id) in en));
}
{
  const oldUnread = (n) => (n === 0 ? 'No unread entries.' : n === 1 ? '1 unread entry.' : `${n} unread entries.`);
  const oldLink = (n) => (n > 0 ? `Inbox (${n} unread)` : 'Inbox');
  const oldKind = { 'recurring-due': 'Recurring payment', 'swap-due': 'Recurring swap', takeover: 'Security alert', 'price-alert': 'Price alert', sent: 'Sent', replacement: 'Speed-up or cancellation' };
  const oldVia = { 'in-app': 'shown in the wallet', notification: 'phone notification', scheduled: 'phone reminder set for this time' };
  const oldTarget = { Sessions: 'Opens the Sessions screen', Inheritance: 'Opens the Inheritance screen', PriceAlerts: 'Opens the price alerts', Activity: 'Opens Activity' };
  check('inbox: the unread line, the Home link and the kind / via / target labels are the old text',
    [0, 1, 2, 41].every((n) => inbox.inboxUnreadText(n) === oldUnread(n) && inbox.inboxLinkText(n) === oldLink(n)) &&
      Object.entries(oldKind).every(([k, v]) => inbox.inboxKindLabel(k) === v) &&
      Object.entries(oldVia).every(([k, v]) => inbox.inboxViaLabel(k) === v) &&
      Object.entries(oldTarget).every(([k, v]) => inbox.inboxTargetHint(k) === v));
  const now = 1_000_000;
  check('lock: the PIN and passphrase messages are the old text (wrong, wrong with a wait, too many, wait over, no PIN)',
    pin.pinAttemptMessage({ kind: 'wrong', fails: 1, until: 0 }, now) === 'Wrong PIN. Try again.' &&
      pin.pinAttemptMessage({ kind: 'wrong', fails: 5, until: now + 30_000 }, now) === 'Wrong PIN. Try again in 30 seconds.' &&
      pin.pinAttemptMessage({ kind: 'wait', until: now + 1_000 }, now) === 'Too many wrong PINs. Try again in 1 second.' &&
      pin.pinAttemptMessage({ kind: 'wait', until: now + 3_600_000 }, now) === 'Too many wrong PINs. Try again in 60 minutes.' &&
      pin.pinAttemptMessage({ kind: 'wait', until: now - 1 }, now) === pin.PIN_WAIT_OVER_MESSAGE &&
      pin.pinAttemptMessage({ kind: 'wrong', fails: 1, until: 0, lock: 'phr' }, now) === 'Wrong passphrase. Try again.' &&
      pin.pinAttemptMessage({ kind: 'wait', until: now + 29_000, lock: 'phr' }, now) === 'Too many wrong passphrases. Try again in 29 seconds.' &&
      pin.pinAttemptMessage({ kind: 'no-pin' }, now) === 'No app PIN is set on this phone.');
  check('a11y: links are spoken as before ("Send ↗" → "Send"), the Send hint names the coin, the second row of a transaction says so',
    spokenLinkText('Send ↗') === 'Send' && spokenLinkText('Passkey ✓') === 'Passkey' && spokenLinkText('Upgraded ✓') === 'Upgraded' &&
      spokenLinkText('Inheritance (demonstration)') === 'Inheritance (demonstration)' && sendLinkHint('test ETH') === 'Sends test ETH' &&
      activityRowSpokenLead({ sentence: 'x', loading: false, sameAsAbove: true, loadingLabel: 'y' }) === 'Same transaction as the row above. ');
  const banners = EVM_PROFILES.map((p) => p.bannerText).filter((b) => b !== null);
  const custom = 'TESTNET — Linea Sepolia test mode is on (a network you added). Amounts are test ETH, not real funds.';
  check(`the TESTNET banner: every built-in profile's sentence (${banners.length}) and a network the user added are shown unchanged in English`,
    banners.length === EVM_TEST_PROFILES.length && [...banners, custom, 'Something else'].every((b) => testnetBannerText(b) === b) &&
      banners.every((b) => b === I.t('banner.testnet', { network: /^TESTNET — (.+) test mode/.exec(b)[1] })));
  check('…in Spanish the network name (even a typed one) is put back unchanged into the Spanish sentence', (() => {
    I.setActiveLanguage('es');
    try {
      return testnetBannerText(custom) === 'RED DE PRUEBA: el modo de prueba Linea Sepolia está activado (una red que añadiste). Los importes son ETH de prueba, no fondos reales.' &&
        testnetBannerText(banners[0]).includes('Sepolia') && testnetBannerText('Something else') === 'Something else';
    } finally {
      I.setActiveLanguage('en');
    }
  })());
}

// ---------------------------------------------------------------------------
console.log('check-i18n: formatting (times follow the language; amounts never do)');
// ---------------------------------------------------------------------------
{
  const now = Date.UTC(2026, 9, 19, 12, 0, 0);
  const s = Math.floor(now / 1000);
  const entries = [
    { timestamp: null, confirmed: false }, { timestamp: null, confirmed: true, blockHeight: 1234 }, { timestamp: s - 5, confirmed: true },
    { timestamp: s - 600, confirmed: true }, { timestamp: s - 7_200, confirmed: true }, { timestamp: s - 86_400 * 3, confirmed: true },
    { timestamp: Date.UTC(2026, 0, 1, 12) / 1000, confirmed: true }, { timestamp: Date.UTC(2025, 8, 30, 12) / 1000, confirmed: true },
  ];
  check(`English Activity times are history.ts timestampLabel byte for byte (${entries.length} cases)`, entries.every((e) => localTimestampLabel(e, now, 'en') === timestampLabel(e, now)));
  const esOut = entries.map((e) => localTimestampLabel(e, now, 'es', false));
  check('Spanish times use the Spanish words (fixed month table without Intl)',
    esOut[0] === 'pendiente' && esOut[1] === 'bloque 1234' && esOut[2] === 'justo ahora' && esOut[3] === 'hace 10 min' && esOut[4] === 'hace 2 h' &&
      esOut[6] === '1 ene 2026' && esOut[7] === '30 sept 2025', JSON.stringify(esOut));
  const viaIntl = localTimestampLabel(entries[6], now, 'es', true);
  const intlDirect = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(entries[6].timestamp * 1000));
  check('with Intl, the Spanish date is Intl.DateTimeFormat("es", day / short month / year) exactly', viaIntl === intlDirect, viaIntl);
  const realIntl = globalThis.Intl;
  globalThis.Intl = undefined;
  const noIntl = localTimestampLabel(entries[6], now, 'es', true);
  const noIntlSep = decimalSeparatorsFor('es');
  globalThis.Intl = realIntl;
  check('without Intl the date falls back to the fixed table, and the separators to their defaults', noIntl === '1 ene 2026' && noIntlSep.decimal === ',' && noIntlSep.group === '.');
  check('the locale separators are read (en "." and ","; es "," and "."), for a later slice', JSON.stringify(decimalSeparatorsFor('en')) === JSON.stringify({ decimal: '.', group: ',' }) &&
    JSON.stringify(decimalSeparatorsFor('es')) === JSON.stringify({ decimal: ',', group: '.' }));
  // The exact-amount rules: the same strings whatever the language.
  const amounts = () => [
    aa.exactAmountText(123_456_789_012_345_678n, 18), aa.exactAmountText(1n, 18), aa.exactAmountText(1_500_000n, 6),
    formatBalanceDisplay(107_672_250_846n, 18), formatBalanceDisplay(1_234_567_890_000_000_000_000n, 18), formatBalanceDisplay(0n, 8),
  ];
  const enAmounts = amounts();
  I.setActiveLanguage('es');
  const esAmounts = amounts();
  I.setActiveLanguage('en');
  check('the exact amount strings are byte-identical in English and in Spanish (no amount is localized)',
    JSON.stringify(enAmounts) === JSON.stringify(esAmounts) && enAmounts[0] === '0.123456789012345678' && enAmounts[1] === '0.000000000000000001' && enAmounts[3] === '< 0.000001',
    JSON.stringify(esAmounts));
  check('…and under English they are the strings the older suites pin', enAmounts[2] === '1.5' && enAmounts[5] === '0');
}

// ---------------------------------------------------------------------------
console.log('check-i18n: source scans (the accessor is the one door to the tables)');
// ---------------------------------------------------------------------------
function sourceFiles() {
  const out = [{ f: 'App.tsx', src: read('App.tsx') }];
  (function walk(dir) {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push({ f: relative(APP, p), src: readFileSync(p, 'utf8') });
    }
  })(SRC);
  return out;
}
const FILES = sourceFiles();
function collapseJsx(raw) {
  const lines = raw.split(/\r\n|\n|\r/);
  let last = 0;
  for (let i = 0; i < lines.length; i++) if (/[^ \t]/.test(lines[i])) last = i;
  let str = '';
  for (let i = 0; i < lines.length; i++) {
    let x = lines[i].replace(/\t/g, ' ');
    if (i !== 0) x = x.replace(/^[ ]+/, '');
    if (i !== lines.length - 1) x = x.replace(/[ ]+$/, '');
    if (x) { if (i !== last) x += ' '; str += x; }
  }
  return str.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}
/** Every use of the accessor's call-site forms in one file. */
function scanFile({ f, src }) {
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const r = { tx: [], tIds: [], tLiteral: [], tExpr: [], tOutsideText: [], literals: new Set() };
  const strOf = (n) => (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : null);
  (function visit(n, inText) {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const name = n.expression.text;
      const arg = n.arguments[0] ? strOf(n.arguments[0]) : null;
      if (name === 'tx' && arg !== null) r.tx.push(arg);
      if (name === 't' && arg !== null) r.tIds.push(arg);
    }
    const s = strOf(n);
    if (s !== null) r.literals.add(s);
    if (ts.isJsxText(n)) {
      const c = collapseJsx(n.text);
      if (c.trim()) { r.literals.add(c); r.literals.add(c.trim()); }
    }
    let text = inText;
    if (ts.isJsxElement(n)) {
      const tag = n.openingElement.tagName.getText(sf);
      if (tag === 'Text') text = true;
      if (tag === 'T') {
        if (!inText) r.tOutsideText.push(sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1);
        for (const c of n.children) {
          if (ts.isJsxText(c)) { const v = collapseJsx(c.text).trim(); if (v) r.tLiteral.push(v); }
          else if (ts.isJsxExpression(c) && c.expression) r.tExpr.push(c.expression.getText(sf));
        }
      }
    }
    ts.forEachChild(n, (ch) => visit(ch, text));
  })(sf, false);
  return r;
}
const SCANS = FILES.map((x) => ({ f: x.f, ...scanFile(x) }));
const isEntryOrDecorated = (text) => I.idOfEnglish(text) !== null || I.localizeIn('es', text) !== text;
{
  const app = SCANS.filter((s) => !s.f.startsWith('src/i18n/'));
  const txAll = app.flatMap((s) => s.tx.map((v) => [s.f, v]));
  const txBad = txAll.filter(([, v]) => I.idOfEnglish(v) === null);
  check(`every tx('…') literal is a placeholder-free English entry (${txAll.length} calls)`, txAll.length >= 60 && txBad.length === 0, txBad.slice(0, 3).map((x) => x.join(': ')).join('; '));
  const tLit = app.flatMap((s) => s.tLiteral.map((v) => [s.f, v]));
  const tLitBad = tLit.filter(([, v]) => !isEntryOrDecorated(v));
  check(`every <T>text</T> is an English entry (or a decorated one) (${tLit.length} uses)`, tLit.length >= 30 && tLitBad.length === 0, tLitBad.slice(0, 3).map((x) => x.join(': ')).join('; '));
  const tExpr = app.flatMap((s) => s.tExpr.map((v) => [s.f, v]));
  const allowedCalls = /^lockScreenHint\(reconciled\.startedLocked\)$/;
  const exportedNames = new Map(Object.entries({
    INBOX_INTRO: 'inbox.intro', INBOX_PIN_NOTE: 'inbox.pinNote', INBOX_PASSPHRASE_NOTE: 'inbox.passphraseNote',
    NOTIFICATIONS_OFF_WITH_PASSPHRASE: 'settings.notifications.offWithPassphrase', AUTO_LOCK_HINT_WITH_PASSPHRASE: 'settings.autoLock.hintWithPassphrase',
    AUTO_LOCK_WITH_PASSPHRASE_NOTE: 'settings.autoLock.withPassphraseNote', SCREEN_PROTECTION_WITH_PASSPHRASE_NOTE: 'settings.screenProtection.withPassphrase', INBOX_EMPTY: 'inbox.empty', INBOX_SCHEDULED_NOTE: 'inbox.scheduledNote',
    NOTIFICATIONS_SECTION_TITLE: 'settings.notifications', NOTIFICATIONS_OFF_WITH_PIN: 'settings.notifications.offWithPin',
    AUTO_LOCK_HINT_WITH_PIN: 'settings.autoLock.hintWithPin', AUTO_LOCK_WITH_PIN_NOTE: 'settings.autoLock.withPinNote',
    SCREEN_PROTECTION_TITLE: 'settings.section.privacy', SCREEN_PROTECTION_SWITCH_LABEL: 'settings.screenProtection.switch',
    SCREEN_PROTECTION_WITH_PIN_NOTE: 'settings.screenProtection.withPin', SCREEN_PROTECTION_PLATFORM_NOTE: 'settings.screenProtection.platform',
    SCREEN_PROTECTION_ALWAYS_NOTE: 'settings.screenProtection.always', SPENDING_SECTION_TITLE: 'settings.section.spending',
    WATCHED_ADDRESS_RECEIVE_NOTE: 'receive.watched.note', MULTISIG_RECEIVE_NOTE: 'receive.multisig.note', RECOVERED_NOT_DERIVABLE_NOTE: 'receive.recovered.note',
    ROW_DETAILS_UNAVAILABLE_LINE: 'activity.row.unavailable', LOAD_MORE_RETRY_FOOTER: 'activity.loadMoreRetry',
    RECORDS_BACKUP_SECTION_TITLE: 'settings.section.recordsBackup', SEND_RECIPIENT_NAMES_HINT: 'send.recipient.namesHint',
  }));
  // `text` is Home's cardLink (its callers pass English literals, scanned as literals below).
  // Phase 22 polish: an app-lock note picked by the lock's kind,
  // `<kind> === 'phr' ? <passphrase constant> : <PIN constant>`, both known.
  const lockKindPick = (v) => {
    const m = /^(settingsLockKind|inboxLockKind) === 'phr' \? ([A-Z_]+) : ([A-Z_]+)$/.exec(v);
    return m !== null && exportedNames.has(m[2]) && exportedNames.has(m[3]) && m[2].includes('PASSPHRASE') && m[3].includes('PIN');
  };
  const tExprBad = tExpr.filter(([, v]) => !(v === 'text' || allowedCalls.test(v) || exportedNames.has(v) || lockKindPick(v) || P29K_T_EXPRS.has(v) || P29L_T_EXPRS.has(v) || P29N_T_EXPRS.has(v) || P29P_T_EXPRS.has(v)));
  check(`every <T>{…}</T> is a known constant, a PIN / passphrase pair picked by the lock's kind, lockScreenHint(…), Home's link text or one of the slice p29-K, p29-L, p29-N and p29-P expressions (${tExpr.length} uses)`, tExprBad.length === 0, tExprBad.map((x) => x.join(': ')).join('; '));
  const picks = tExpr.filter(([, v]) => lockKindPick(v));
  check(`…the kind-picked app-lock notes: Settings' auto-lock hint and note, screen protection and notifications, and the inbox note (${picks.length})`,
    picks.length === 5 && ['AUTO_LOCK_HINT_WITH_PASSPHRASE', 'AUTO_LOCK_WITH_PASSPHRASE_NOTE', 'SCREEN_PROTECTION_WITH_PASSPHRASE_NOTE', 'NOTIFICATIONS_OFF_WITH_PASSPHRASE', 'INBOX_PASSPHRASE_NOTE']
      .every((n) => picks.some(([, v]) => v.includes(`? ${n} :`))));
  check('…mutant caught (polish): a pair whose passphrase branch is a PIN constant', !lockKindPick("settingsLockKind === 'phr' ? AUTO_LOCK_HINT_WITH_PIN : AUTO_LOCK_HINT_WITH_PIN"));
  const { SPENDING_SECTION_TITLE } = await import('../src/wallet/spending-policy.ts');
  check('…and each of those constants is an entry with the same English (the spending title too)',
    [...exportedNames.values()].every((id) => id in en && (CONSTANTS[id] === undefined || CONSTANTS[id] === en[id])) && SPENDING_SECTION_TITLE === en['settings.section.spending']);
  const outside = app.flatMap((s) => s.tOutsideText.map((l) => `${s.f}:${l}`));
  check('every <T> sits inside a <Text> (it renders a bare string)', outside.length === 0, outside.join(', '));
  const tIds = app.flatMap((s) => s.tIds.map((v) => [s.f, v]));
  const tIdBad = tIds.filter(([, v]) => !(v in en));
  check(`every t('id') names an existing entry (${tIds.length} calls)`, tIds.length >= 80 && tIdBad.length === 0, tIdBad.slice(0, 3).map((x) => x.join(': ')).join('; '));
  const tables = FILES.filter((x) => !x.f.startsWith('src/i18n/') && /from '[^']*i18n\/(en|es)(\.ts)?'/.test(x.src)).map((x) => x.f);
  check('only the accessor reads the tables (no file outside src/i18n imports en.ts or es.ts)', tables.length === 0, tables.join(', '));
}
// Pass p22b: the cheap migrations. Each English text is the one the app
// showed at the fixture's base (literal entries), each has a Spanish line,
// and each call site goes through the accessor.
{
  const P22B = {
    'accounts.title': 'Cuentas',
    'settings.section.recordsBackup': 'Copia de seguridad de los registros',
    'settings.section.appPin': 'PIN de la aplicación',
    'settings.appLock.switch': 'Usar un PIN o una contraseña para desbloquear',
    'settings.customNetworks.add': 'Añadir una red personalizada',
    // Slice p29-N replaced the Spanish draft "0x… o nombre ENS" with a shorter one; the English is unchanged.
    'send.recipient.placeholder.names': '0x… o ENS',
    'send.recipient.namesHint': 'Introduce una dirección de Ethereum (0x…) o un nombre ENS como nick.eth.',
    'receive.request.title': 'Solicitar un importe',
  };
  check('p22b: eight more entries, each a literal of the base commit, each with its Spanish line',
    Object.entries(P22B).every(([id, spanish]) => FIXTURE.literal[id] !== undefined && FIXTURE.literal[id].en === en[id] && es[id] === spanish && I.localizeIn('es', en[id]) === spanish));
  const src = (rel) => read(rel);
  const sites = {
    accountsSection: src('src/components/AccountsSection.tsx').includes('<T>Accounts</T>'),
    switcher: src('src/components/AccountSwitcher.tsx').includes('<T>Accounts</T>'),
    recordsBackup: src('src/screens/RecordsBackupSection.tsx').includes('<T>{RECORDS_BACKUP_SECTION_TITLE}</T>'),
    appPin: src('src/screens/SettingsScreen.tsx').includes('{localizeText(copy.sectionTitle)}') && (src('src/screens/SettingsScreen.tsx').match(/localizeText\(APP_LOCK_SWITCH_LABEL\)/g) ?? []).length === 2,
    customNetwork: src('src/screens/SettingsScreen.tsx').includes('<Button title="Add a custom network"'),
    sendPlaceholder: src('src/screens/SendScreen.tsx').includes('placeholder={localize(sendRecipientPlaceholder({'),
    sendHint: src('src/screens/SendScreen.tsx').includes('<T>{SEND_RECIPIENT_NAMES_HINT}</T>'),
    receive: src('src/components/PaymentRequestViews.tsx').includes('<T>Request an amount</T>') && src('src/components/PaymentRequestViews.tsx').includes('title="Request an amount"'),
  };
  check('…and every call site goes through the accessor (<T>, localize, or the Button sink)', Object.values(sites).every(Boolean), JSON.stringify(sites));
  check('…mutant caught (p22b): a Spanish line missing for one of them', !(() => { const e2 = { ...es }; delete e2['accounts.title']; return Object.keys(P22B).every((id) => e2[id] !== undefined); })());
}
// No unused ids: every entry is reached from the app's source.
function unusedIds(table, scans) {
  const app = scans.filter((s) => !s.f.startsWith('src/i18n/en') && !s.f.startsWith('src/i18n/es'));
  const literals = new Set(app.flatMap((s) => [...s.literals]));
  const decorated = new Set([...literals].map((v) => /^(✓\s+)?(.*?)(\s+[↗✓])?$/s.exec(v)?.[2]).filter(Boolean));
  const idRefs = new Set([...literals].filter((v) => v in table));
  const computed = new Set(R.FEATURE_READINESS.flatMap((f) => [RT.readinessTitleId(f.id), RT.readinessReasonId(f.id)]));
  // Constants: an entry whose English is exported by a wallet module and shown through a sink.
  const constants = new Set(Object.keys(CONSTANTS));
  return Object.keys(table).filter((id) => {
    const text = table[id];
    return !(idRefs.has(id) || computed.has(id) || constants.has(id) || literals.has(text) || decorated.has(text));
  });
}
{
  const unused = unusedIds(en, SCANS);
  check('no unused ids: every entry is named by id, computed for a readiness row, exported by a wallet module, or its English still stands at a call site',
    unused.length === 0, unused.join(', '));
}

// Phase 23 item 8 (the third pass): the multisig functions whose text is
// shared or stored, which must build no text through the accessor.
const SHARED_TEXT_FUNCTIONS = ['exportMultisigAccount', 'multisigRequestShareText', 'encodeMultisigRequestPayload', 'encodeMultisigApprovalPayload', 'multisigShapeLabel', 'multisigDisplayName', 'describeMultisigCall'];
function fnBodyOf(src, name) {
  const at = src.indexOf(`export function ${name}(`);
  return at < 0 ? '' : src.slice(at, src.indexOf('\n}\n', at) + 2);
}
function sharedTextsPlainFor(src) {
  return SHARED_TEXT_FUNCTIONS.every((n) => fnBodyOf(src, n) !== '' && !/\b(?:t|tx|localize)\(/.test(fnBodyOf(src, n)));
}

let ITEM8_MUTANTS = 0;
let ITEM8_CAUGHT = 0;
function caught8(name, wasCaught) {
  ITEM8_MUTANTS += 1;
  if (wasCaught) ITEM8_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
// ---------------------------------------------------------------------------
console.log('check-i18n: the second localisation pass (phase 23 item 8)');
// ---------------------------------------------------------------------------
// The entries migrated in this pass were located in the checkout of commit
// 5cb4601 (the fixture records "base": "5cb4601" on each of them); every one
// is checked above against that record like the groundwork's entries. Here:
// the ids, their Spanish draft, the screens they come from, the sentences the
// wallet modules now build through the table, and four mutants.
{
  const ITEM8 = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '5cb4601').map(([id]) => id));
  const AREAS = ['send.aa.', 'aa.', 'staking.', 'settings.', 'accounts.', 'recordsBackup.', 'sessions.', 'dca.', 'subscriptionKey.', 'swap.', 'broadcast.', 'coldAa.'];
  check(`phase 23 item 8: ${ITEM8.length} ids migrated from 5cb4601, each from the screens of this pass, each with a Spanish draft that differs from the id`,
    ITEM8.length >= 650 && ITEM8.every((id) => AREAS.some((a) => id.startsWith(a)) && typeof es[id] === 'string' && es[id] !== id),
    ITEM8.filter((id) => !AREAS.some((a) => id.startsWith(a)) || typeof es[id] !== 'string').slice(0, 5).join(', '));
  check('…the fixture of the groundwork is untouched: its own entries keep no "base" (they are the c5baff6 record)',
    Object.keys(FIXTURE.literal).filter((id) => FIXTURE.literal[id].base === undefined).length === 336 && FIXTURE.base === 'c5baff6');
  // A handful of exact English entries, one per screen (the rest is the fixture's job).
  const EXACT = {
    'send.aa.button.send': 'Send {symbol} from smart account',
    'send.aa.included': 'Included on-chain.',
    'settings.appPassphrase.title': 'App passphrase',
    'settings.wipe.sure.body': 'Without your written recovery phrase, the funds controlled by this wallet will be unrecoverable by anyone, forever.',
    'accounts.row.derivation': '{address} · derivation index {index}',
    'sessions.field.payments': 'Number of payments (1–{max}; sets the expiry)',
    'swap.sold': 'Sold {sell} {sellSymbol} for at least {minBuy} {buySymbol} (guaranteed minimum after slippage). The exact amount received is on the transaction.',
    'staking.source': 'Source: {source}, read {read}.',
    'broadcast.detail': '{sentence}\n\nTechnical detail: {technical}',
  };
  check('…exact English for one entry of each screen (Send, Settings incl. "App passphrase", Accounts, Sessions, Swap, Staking, the broadcast outcome)',
    Object.entries(EXACT).every(([id, v]) => en[id] === v), Object.entries(EXACT).filter(([id, v]) => en[id] !== v).map(([id]) => id).join(', '));
  check('…the phase-22 leftover "App passphrase" is shown through the table, in Spanish "Contraseña de la aplicación"',
    duress.LOCK_COPY.phr.sectionTitle === en['settings.appPassphrase.title'] && I.localizeIn('es', 'App passphrase') === 'Contraseña de la aplicación');
  // Sentences a wallet module now builds through t(): the same English as before.
  const fmt = (w) => `${w} wei`;
  check('aa.ts aaSelfPaidFeeSentence: the three sentences are the earlier English (no deposit / deposit covers / deposit first)',
    aa.aaSelfPaidFeeSentence({ fee: 10n }, fmt) === aa.AA_SELF_PAID_FEE_SENTENCE &&
      aa.aaSelfPaidFeeSentence({ fee: 10n, deposit: 20n }, fmt) === `The smart account's EntryPoint deposit (20 wei) covers this whole worst-case fee, so nothing for gas comes from its balance; the deposit is reduced by what the operation actually uses.` &&
      aa.aaSelfPaidFeeSentence({ fee: 10n, deposit: 3n }, fmt) === `The fee comes first from the smart account's EntryPoint deposit (3 wei); its balance tops the deposit up by the rest of the worst case, up to 7 wei. What the operation does not use stays in the deposit for later fees; it does not return to the balance.`);
  check('duress.ts backupCheckLabel: "word 3 and word 9" in English, the Spanish words in Spanish', (() => {
    const enLabel = duress.backupCheckLabel([2, 8]);
    I.setActiveLanguage('es');
    try {
      return enLabel === 'word 3 and word 9' && duress.backupCheckLabel([2, 8]) === 'la palabra 3 y la palabra 9';
    } finally {
      I.setActiveLanguage('en');
    }
  })());
  const pseudoUnknown = { name: 'BroadcastOutcomeUnknownError', kind: 'tx', hash: '0xab', chain: 'eip155:11155111', recorded: true, technical: 'timed out' };
  const outcome = bcast.describeBroadcastOutcome(pseudoUnknown);
  const handed = bcast.describeBroadcastOutcome({ name: 'BroadcastAlreadyHandedOverError' });
  check('broadcast-outcome.ts: the title and the sentence through the table are the constants, the technical line as before',
    outcome.title === bcast.BROADCAST_OUTCOME_UNKNOWN_TITLE && outcome.detail === `${bcast.BROADCAST_TX_UNKNOWN_SENTENCE}\n\nTechnical detail: Transaction hash: 0xab. timed out` &&
      handed.title === bcast.BROADCAST_ALREADY_HANDED_OVER_TITLE && handed.detail === bcast.BROADCAST_ALREADY_HANDED_OVER_SENTENCE &&
      I.t('broadcast.userop.unknown', { seconds: 60 }) === bcast.BROADCAST_USEROP_UNKNOWN_SENTENCE &&
      I.t('broadcast.tx.unknownUnlisted', { seconds: 60 }) === bcast.BROADCAST_TX_UNKNOWN_UNLISTED_SENTENCE &&
      I.t('broadcast.userop.unknownUnlisted', { seconds: 60 }) === bcast.BROADCAST_USEROP_UNKNOWN_UNLISTED_SENTENCE &&
      I.t('broadcast.unknown', { seconds: 60 }) === bcast.BROADCAST_UNKNOWN_SENTENCE);
  // The bounded-broadcast follow-ups: the open-outcome forms (an HTTP 5xx or a
  // dropped connection) through the table equal the module's constants.
  const openErr = { name: 'BroadcastOutcomeUnknownError', kind: 'userop', hash: '0xcd', chain: 'eip155:11155111', recorded: false, technical: 'x', reason: 'server-error' };
  const openOut = bcast.describeBroadcastOutcome(openErr);
  check('broadcast-outcome.ts: an open outcome (server error / dropped connection) has its own title and sentences through the table, never "within 60 seconds"',
    I.t('broadcast.tx.open', { poll: 15 }) === bcast.BROADCAST_TX_OPEN_SENTENCE &&
      bcast.broadcastOutcomeSentence('tx', true, 'connection') === bcast.BROADCAST_TX_OPEN_SENTENCE &&
      bcast.broadcastOutcomeSentence('userop', false, 'server-error') === bcast.BROADCAST_USEROP_OPEN_UNLISTED_SENTENCE &&
      bcast.broadcastOutcomeSentence('tx', true) === bcast.BROADCAST_TX_UNKNOWN_SENTENCE &&
      openOut.title === bcast.BROADCAST_OUTCOME_OPEN_TITLE && openOut.detail === `${bcast.BROADCAST_USEROP_OPEN_UNLISTED_SENTENCE}\n\nTechnical detail: UserOperation hash: 0xcd. x` &&
      ['broadcast.open.title', 'broadcast.tx.open', 'broadcast.tx.openUnlisted', 'broadcast.userop.open', 'broadcast.userop.openUnlisted', 'broadcast.open'].every((id) => !/within \{seconds\}|60 seconds/.test(en[id]) && typeof es[id] === 'string' && es[id] !== en[id]));
  // Slice p31-10: the 'nonce-used' outcome of a regular transaction (a "nonce too low" answer whose lookup by hash
  // failed) through the table equals the module's constants, has its own title, and in Spanish differs from English.
  const nonceErr = { name: 'BroadcastOutcomeUnknownError', kind: 'tx', hash: '0xef', chain: 'eip155:11155111', recorded: true, technical: 'y', reason: 'nonce-used' };
  const nonceOut = bcast.describeBroadcastOutcome(nonceErr);
  check('broadcast-outcome.ts (slice p31-10): the nonce-used outcome has its own title and sentences through the table, never "within 60 seconds" and never "not sent"',
    I.t('broadcast.tx.nonceUsed', { poll: 15 }) === bcast.BROADCAST_TX_NONCE_USED_SENTENCE &&
      bcast.broadcastOutcomeSentence('tx', true, 'nonce-used') === bcast.BROADCAST_TX_NONCE_USED_SENTENCE &&
      bcast.broadcastOutcomeSentence('tx', false, 'nonce-used') === bcast.BROADCAST_TX_NONCE_USED_UNLISTED_SENTENCE &&
      bcast.broadcastOutcomeReasonOf(nonceErr) === 'nonce-used' &&
      nonceOut.title === bcast.BROADCAST_OUTCOME_NONCE_USED_TITLE && nonceOut.detail === `${bcast.BROADCAST_TX_NONCE_USED_SENTENCE}\n\nTechnical detail: Transaction hash: 0xef. y` &&
      P31_10_NEW.every((id) => !/within \{seconds\}|60 seconds|not sent|nothing was sent/i.test(en[id]) && typeof es[id] === 'string' && es[id] !== en[id]));
  // Call sites: the shared receipt lines and the Row sinks.
  const sendSrc = read('src/screens/SendScreen.tsx');
  const stakingSrc = read('src/screens/StakingScreen.tsx');
  const receipt = "{aaResult.success === true ? tx('Included on-chain — succeeded.') : tx('Included on-chain.')}";
  check('the smart-account receipt line goes through the table in Send, Staking and Swap alike', [sendSrc, stakingSrc, read('src/screens/SwapScreen.tsx')].every((s) => s.includes(receipt)));
  const rowSinks = ['src/screens/SessionsScreen.tsx', 'src/screens/SwapScreen.tsx', 'src/screens/StakingViews.tsx'].filter((f) => !/\{localized?\(label\)\}/.test(read(f)));
  check('…the Sessions, Swap and Staking rows localize their label (an English entry is shown in the chosen language)', rowSinks.length === 0, rowSinks.join(', '));
  check('…texts for someone else stay English: biometric prompt titles keep their literal (Staking approve, the Settings reveal), share texts are not migrated',
    stakingSrc.includes('requireLocalAuth(`Approve exactly ${exact18(approval.amount)} ${approval.symbol} for ${plan.contractLabel}`)') &&
      read('src/screens/SettingsScreen.tsx').includes("requireLocalAuth('Reveal recovery phrase', { kind: 'phrase' })") &&
      read('src/screens/SettingsScreen.tsx').includes("Share.share({ message: text, title: 'Recovery records' })"));
  // Mutants (each must be caught by the checks above).
  const esMissing8 = { ...es };
  delete esMissing8['sessions.feeBudget.lowered'];
  caught8('item 8: a Spanish line missing for a migrated id', EN_IDS.some((id) => typeof esMissing8[id] !== 'string'));
  caught8('item 8: an English entry changed by one character (the wipe dialog\'s title without its "?")',
    fixtureProblems({ ...en, 'settings.wipe.title': 'Wipe wallet' }, FIXTURE).length >= 1);
  const enUnused8 = { ...en, 'swap.unusedLine': 'A swap sentence no screen shows.' };
  caught8('item 8: an unused id added to the table', unusedIds(enUnused8, SCANS).includes('swap.unusedLine') && fixtureProblems(enUnused8, FIXTURE).length === 1);
  const sendMutant = sendSrc.replace(receipt, "Included on-chain{aaResult.success === true ? ' — succeeded.' : '.'}");
  caught8('item 8: the old English-only receipt line in Send', ![sendMutant, stakingSrc].every((s) => s.includes(receipt)));
}

// ---------------------------------------------------------------------------
console.log('check-i18n: the third localisation pass (phase 23 item 8: Bridge, Multisig, the rest of Home)');
// ---------------------------------------------------------------------------
// The entries migrated in this pass were located in the checkout of commit
// 6a1d2bb (the fixture records "base": "6a1d2bb" on each of them); every one
// is checked above against that record like the earlier passes' entries.
// Here: the ids, their Spanish draft, the two earlier passes untouched, one
// exact English entry per screen, the sentences the wallet modules now build
// through the table (the English before, byte for byte), the texts for
// someone else kept English, and mutants of its own.
let THIRD_MUTANTS = 0;
let THIRD_CAUGHT = 0;
function caught3(name, wasCaught) {
  THIRD_MUTANTS += 1;
  if (wasCaught) THIRD_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
{
  const THIRD = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '6a1d2bb').map(([id]) => id));
  const AREAS3 = ['home.', 'bridge.', 'multisig.'];
  const all3 = [...THIRD, ...THIRD_PASS_NEW];
  check(`third pass: ${THIRD.length} ids migrated from 6a1d2bb plus ${THIRD_PASS_NEW.length} new, each from Home, Bridge or Multisig, each with a Spanish draft that differs from the id`,
    THIRD.length === 474 && all3.every((id) => AREAS3.some((a) => id.startsWith(a)) && typeof en[id] === 'string' && typeof es[id] === 'string' && es[id] !== id),
    all3.filter((id) => !AREAS3.some((a) => id.startsWith(a)) || typeof es[id] !== 'string').slice(0, 5).join(', '));
  const perScreen = Object.fromEntries(AREAS3.map((a) => [a, all3.filter((id) => id.startsWith(a)).length]));
  check(`…per screen: Home ${perScreen['home.']}, Bridge ${perScreen['bridge.']}, Multisig ${perScreen['multisig.']}`,
    perScreen['home.'] === 20 && perScreen['bridge.'] === 179 && perScreen['multisig.'] === 276);
  const second = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '5cb4601'));
  check('…the earlier passes are untouched: 690 entries of the second pass (5cb4601) and the 336 of the groundwork (c5baff6) keep their record',
    second.length === 690 && Object.keys(FIXTURE.literal).filter((id) => FIXTURE.literal[id].base === undefined).length === 336 && FIXTURE.base === 'c5baff6');
  const EXACT3 = {
    'home.footer.multisig': '{name} is a multi-signature account: its operations are built on the Multisig screen and need its co-signers’ approvals. Balances come from the RPC endpoints in Settings; pull down to refresh. Activity and NFTs read this address from the indexers in Settings.',
    'bridge.mint.button': 'Mint on {destination}',
    'bridge.title': 'Bridge (test networks)',
    'multisig.cosigner.heading': 'Co-signer {n}',
    'multisig.cosigner.scanLabel': 'Co-signer {n}, Ethereum address',
  };
  check('…exact English for one entry of each screen (Home, Bridge, Multisig) and for the new spoken scan label',
    Object.entries(EXACT3).every(([id, v]) => en[id] === v), Object.entries(EXACT3).filter(([id, v]) => en[id] !== v).map(([id]) => id).join(', '));
  // Sentences a wallet module now builds through t(): the English before (from the 6a1d2bb modules, recorded here).
  const S1 = '0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F';
  const cfg = { signers: [{ address: S1, weight: 1 }, { address: '0x69F0000000000000000000000000000000007E8a', weight: 1 }, { address: '0xCCB4000000000000000000000000000000000107', weight: 1 }], threshold: 2 };
  check('watch-only.ts multisigFooterText, bridge.ts noRouteNote and bridgeAmountHint, multisig.ts multisigExposureLine: the English before, byte for byte',
    wo.multisigFooterText('Multisig 2 (2-of-3)') === 'Multisig 2 (2-of-3) is a multi-signature account: its operations are built on the Multisig screen and need its co-signers’ approvals. Balances come from the RPC endpoints in Settings; pull down to refresh. Activity and NFTs read this address from the indexers in Settings.' &&
      BR.noRouteNote('Ethereum Sepolia', 'OP Sepolia') === 'Does not serve Ethereum Sepolia → OP Sepolia in this wallet.' &&
      BR.bridgeAmountHint('usdc') === 'USDC has 6 decimal places; an amount with more is refused, not rounded.' &&
      MS.multisigExposureLine(cfg, S1) === 'Any 2 of the 3 signers together can send an operation — including the 2 co-signers without this phone; for messages the deployed validator needs only 1, so this account must never be used to sign logins, orders or token permits — the wallet refuses that.' &&
      delegationLabelSuffix({ kind: 'kernel-v3.3' }) === ' · upgraded (Kernel v3.3)' &&
      tokenSendFeeSentence('eip155:560048') === 'The network fee for a token send is normally paid in test ETH, not in the token.');
  check('…and in Spanish the same functions answer in Spanish, while the shape label, the display name and the call description (stored, shared) stay English', (() => {
    const enShape = MS.multisigShapeLabel(cfg);
    I.setActiveLanguage('es');
    try {
      return BR.noRouteNote('Ethereum Sepolia', 'OP Sepolia') === I.t('bridge.noRoute', { source: 'Ethereum Sepolia', destination: 'OP Sepolia' }) &&
        BR.noRouteNote('Ethereum Sepolia', 'OP Sepolia') !== en['bridge.noRoute'].replace('{source}', 'Ethereum Sepolia').replace('{destination}', 'OP Sepolia') &&
        MS.multisigShapeLabel(cfg) === enShape && enShape === '2-of-3';
    } finally {
      I.setActiveLanguage('en');
    }
  })());
  const bridgeSrc = read('src/screens/BridgeScreen.tsx');
  const receipt3 = "{aaResult.success === true ? tx('Included on-chain — succeeded.') : tx('Included on-chain.')}";
  check('the Bridge screen\'s smart-account receipt line is the shared one through the table (as in Send, Staking and Swap)', bridgeSrc.includes(receipt3));
  check('…the Bridge prompt titles stay English (a biometric prompt is the system\'s, read by the device)',
    !/requireLocalAuth\((?:t|tx|localize)\(/.test(bridgeSrc) && !/requireLocalAuth\((?:t|tx|localize)\(/.test(read('src/screens/MultisigScreen.tsx')));
  // Mutants (each must be caught by the checks above).
  const esMissing3 = { ...es };
  delete esMissing3['bridge.mint.button'];
  caught3('third pass: a Spanish line missing for a migrated id', all3.some((id) => typeof esMissing3[id] !== 'string'));
  caught3('third pass: an English entry changed by one character (Bridge title without its closing parenthesis)',
    fixtureProblems({ ...en, 'bridge.title': 'Bridge (test networks' }, FIXTURE).length >= 1);
  const enUnused3 = { ...en, 'multisig.unusedLine': 'A multisig sentence no screen shows.' };
  caught3('third pass: an unused id added to the table', unusedIds(enUnused3, SCANS).includes('multisig.unusedLine') && fixtureProblems(enUnused3, FIXTURE).length === 1);
  caught3('third pass: the old English-only receipt line in Bridge', !bridgeSrc.replace(receipt3, "Included on-chain{aaResult.success === true ? ' — succeeded.' : '.'}").includes(receipt3));
  const msSrc3 = read('src/wallet/multisig.ts');
  const shapeMutant = msSrc3.replace(/(export function multisigShapeLabel\([^)]*\)[^{]*\{\n)/, "$1  void t('multisig.cosigner.heading', { n: 1 });\n");
  caught3('third pass: a share text (the shape label) built through the accessor', shapeMutant !== msSrc3 && !sharedTextsPlainFor(shapeMutant));
}
check(`third pass: at least four mutants of its own, all caught (${THIRD_CAUGHT} of ${THIRD_MUTANTS})`, THIRD_MUTANTS >= 4 && THIRD_CAUGHT === THIRD_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: the fourth localisation pass (phase 23 item 8: the sentences built inside the wallet modules)');
// ---------------------------------------------------------------------------
// The entries migrated in this pass were located in the checkout of commit
// a9998cc (the fixture records "base": "a9998cc" on each of them); every one
// is checked above against that record like the earlier passes' entries.
// Here: the ids per module, their Spanish draft, the earlier passes untouched,
// one exact English entry per module, the GOLDEN CASES (each migrated
// function called with the arguments the a9998cc module was called with,
// requiring that module's English output: scripts/fixtures/
// i18n-fourth-pass-golden.json), the prompt titles and the stored summaries
// kept English, and mutants of its own.
let FOURTH_MUTANTS = 0;
let FOURTH_CAUGHT = 0;
function caught4(name, wasCaught) {
  FOURTH_MUTANTS += 1;
  if (wasCaught) FOURTH_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
const GOLDEN = JSON.parse(read('scripts/fixtures/i18n-fourth-pass-golden.json'));
const GOLDEN_FNS = {
  wei: (x) => `${x} wei`,
  payee: (a) => (a.startsWith('0x69') ? 'Payee' : null),
  // Slice p29-M: the labels a guardian or heir set is shown with (a label the user typed, or none).
  labelAlice: (a) => (a.toLowerCase().startsWith('0x1111') ? 'Alice' : null),
  labelAll: (a) => ({ '0x11': 'Alice', '0x22': 'Bob', '0x33': 'Carol' })[a.toLowerCase().slice(0, 4)] ?? null,
};
function goldenArg(v) {
  if (Array.isArray(v)) return v.map(goldenArg);
  if (v && typeof v === 'object') {
    if (typeof v.$b === 'string') return BigInt(v.$b);
    if (v.$u === 1) return undefined;
    if (typeof v.$f === 'string') return GOLDEN_FNS[v.$f];
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, goldenArg(x)]));
  }
  return v;
}
const goldenSer = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? `${x}n` : x));
/** The golden cases whose migrated function no longer gives the recorded English. */
async function goldenProblems(cases, modules) {
  const bad = [];
  for (const c of cases) {
    const fn = modules[c.module]?.[c.fn];
    if (typeof fn !== 'function') { bad.push(`${c.module} ${c.fn}: no such function`); continue; }
    const out = fn(...goldenArg(c.args));
    if (goldenSer(out) !== goldenSer(c.out)) bad.push(`${c.module} ${c.fn}: ${goldenSer(out).slice(0, 120)} ≠ ${goldenSer(c.out).slice(0, 120)}`);
  }
  return bad;
}
const FOURTH_MODULE_FILES = ['wallet/token-gas.ts', 'wallet/aa.ts', 'wallet/send.ts', 'wallet/custom-networks.ts', 'wallet/phrase-protection-copy.ts', 'wallet/imported-keys.ts',
  'wallet/watch-only.ts', 'wallet/staking.ts', 'wallet/sessions.ts', 'wallet/subscriptions.ts', 'wallet/recurring.ts', 'wallet/dca.ts', 'wallet/pin-cost.ts', 'wallet/pin-native-scrypt.ts'];
const FOURTH_MODULES = Object.fromEntries(await Promise.all(FOURTH_MODULE_FILES.map(async (f) => [f, await import(`../src/${f}`)])));
{
  const FOURTH = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === 'a9998cc').map(([id]) => id));
  // Ids per module (the module whose sentences they are).
  const GROUPS = {
    'wallet/token-gas.ts': (id) => id.startsWith('tokenGas.'),
    'wallet/aa.ts': (id) => ['aa.maxAdjustment', 'settings.aa.bundlerVerified', 'settings.aa.bundlerVerifiedOld'].includes(id),
    'wallet/send.ts': (id) => id === 'send.maxAdjustment',
    'wallet/custom-networks.ts (incl. the Developer hint moved from SettingsScreen.tsx)': (id) => id.startsWith('settings.custom.') || id.startsWith('settings.dev.'),
    'config/evm-chain.ts customNetworkNote (built in custom-networks.ts)': (id) => id === 'settings.customNote' || id.startsWith('settings.customNote.'),
    'wallet/phrase-protection-copy.ts (and storage.ts\'s unreadable message)': (id) => id.startsWith('settings.protect.'),
    'wallet/imported-keys.ts and wallet/watch-only.ts': (id) => id.startsWith('accounts.'),
    'wallet/staking.ts': (id) => id.startsWith('staking.'),
    'wallet/sessions.ts and components/SessionGrantViews.tsx': (id) => id.startsWith('sessions.grant.') || id.startsWith('sessions.holder.'),
    'wallet/subscriptions.ts': (id) => id.startsWith('sessions.subscription.'),
    'wallet/recurring.ts': (id) => id.startsWith('sessions.recurring.'),
    'wallet/dca.ts': (id) => id.startsWith('dca.'),
    'wallet/pin-cost.ts and wallet/pin-native-scrypt.ts': (id) => id.startsWith('settings.pinCost.') || id.startsWith('settings.pinHash.'),
  };
  const EXPECTED = { 'wallet/token-gas.ts': 33, 'wallet/aa.ts': 3, 'wallet/send.ts': 1, 'wallet/custom-networks.ts (incl. the Developer hint moved from SettingsScreen.tsx)': 23,
    'config/evm-chain.ts customNetworkNote (built in custom-networks.ts)': 6, 'wallet/phrase-protection-copy.ts (and storage.ts\'s unreadable message)': 25,
    'wallet/imported-keys.ts and wallet/watch-only.ts': 9, 'wallet/staking.ts': 15, 'wallet/sessions.ts and components/SessionGrantViews.tsx': 32, 'wallet/subscriptions.ts': 3,
    'wallet/recurring.ts': 16, 'wallet/dca.ts': 11, 'wallet/pin-cost.ts and wallet/pin-native-scrypt.ts': 27 };
  const counts = Object.fromEntries(Object.entries(GROUPS).map(([g, f]) => [g, FOURTH.filter(f).length]));
  const ungrouped = FOURTH.filter((id) => !Object.values(GROUPS).some((f) => f(id)));
  check(`fourth pass: ${FOURTH.length} ids migrated from a9998cc, each in one module's group, each with a Spanish draft that differs from the id`,
    FOURTH.length === 204 && ungrouped.length === 0 && FOURTH.every((id) => typeof en[id] === 'string' && typeof es[id] === 'string' && es[id] !== id),
    [...ungrouped, ...FOURTH.filter((id) => typeof es[id] !== 'string')].slice(0, 5).join(', '));
  check(`…per module: ${Object.entries(counts).map(([g, n]) => `${g.split(' ')[0]} ${n}`).join(', ')}`,
    Object.entries(EXPECTED).every(([g, n]) => counts[g] === n), JSON.stringify(counts));
  const second = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '5cb4601'));
  const third = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '6a1d2bb'));
  check('…the earlier passes are untouched: 474 entries of the third pass (6a1d2bb), 690 of the second (5cb4601) and the 336 of the groundwork (c5baff6) keep their record, and nothing of this pass is listed as new or changed',
    third.length === 474 && second.length === 690 && Object.keys(FIXTURE.literal).filter((id) => FIXTURE.literal[id].base === undefined).length === 336 && FIXTURE.base === 'c5baff6' &&
      !FOURTH.some((id) => FIXTURE.new.includes(id) || id in (FIXTURE.changed ?? {})));
  const EXACT4 = {
    'tokenGas.circle.fee': 'Network fee paid in {symbol}: up to {max} {symbol}; the unused part is refunded in the same transaction; no ETH is needed for the fee.',
    'aa.maxAdjustment': "The amount was lowered from {requested} to {amount} because the network fee rose after you tapped Max. The amount plus the worst-case fee now fits the smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee.",
    'send.maxAdjustment': 'The amount was lowered from {requested} to {amount} because the network fee rose after you tapped Max. The amount plus the worst-case fee now equals your balance.',
    'settings.custom.blockTimeNone': 'Block time: not measured, so the warning about recently created contracts is not shown on this network (the rule for every network the wallet has no figure for).',
    'settings.customNote.noExplorer': 'No block explorer was given, so the wallet shows no explorer links here.',
    'settings.protect.imported.notBackedUp': 'The recovery phrase does not back up imported keys.',
    'accounts.stopWatching.message': '{name} ({address}) is removed from this wallet. Nothing secret is deleted, because the wallet never held a key for it, and nothing on-chain changes. You can watch it again at any time.',
    'accounts.backupHint.except': 'Every account here except the {kinds} ones comes from your one recovery phrase — backing up the phrase backs up all of those.',
    'staking.action.claim': 'Claim finished Lido withdrawals',
    'sessions.grant.perCall': 'The cap is per call, not a total: the session may repeat this call until it expires.',
    'sessions.subscription.finalTerms': 'Final terms: the first payment can be taken from {start}, then one more every {period} ({count} in total); nothing after {end}.',
    'sessions.recurring.review.keyCannotSign': 'The payment key cannot sign messages, logins or permits for your account.',
    'dca.market.router': 'Router: Uniswap SwapRouter02, {router}.',
    'settings.pinCost.total': 'Total time: {ms} ms (wall clock).',
    'settings.pinHash.checking': 'PIN hashing path: checking…',
  };
  check('…exact English for one entry of each module (token-gas, aa, send, custom networks, the custom-network note, phrase protection, imported keys, watch-only, the accounts\' backup hint, staking, sessions, subscriptions, recurring, DCA, the PIN measurement and its hashing path)',
    Object.entries(EXACT4).every(([id, v]) => en[id] === v), Object.entries(EXACT4).filter(([id, v]) => en[id] !== v).map(([id]) => id).join(', '));
  // The golden cases: the a9998cc English of every migrated function, branch by branch.
  check('the golden replay runs in UTC whatever the machine\'s zone (process.env.TZ pinned before any date is formatted; timestamp 0 labels as 1970-01-01), so the recorded dates hold on CI and on this Mac alike',
    process.env.TZ === 'UTC' && new Date(0).getFullYear() === 1970 && new Date(0).getDate() === 1
      && GOLDEN.cases.some((c) => c.module === 'wallet/phrase-protection-copy.ts' && c.fn === 'protectionDate' && goldenSer(c.args) === '[0]' && c.out === '1970-01-01'));
  const perModule = {};
  for (const c of GOLDEN.cases) perModule[c.module] = (perModule[c.module] ?? 0) + 1;
  const goldenBad = await goldenProblems(GOLDEN.cases, FOURTH_MODULES);
  check(`the golden cases (${GOLDEN.cases.length}, recorded from the a9998cc modules): every migrated function gives exactly the English it gave there — ${Object.entries(perModule).map(([m, n]) => `${m.replace(/^.*\//, '')} ${n}`).join(', ')}`,
    GOLDEN.base === 'a9998cc' && GOLDEN.cases.length >= 600 && FOURTH_MODULE_FILES.every((f) => perModule[f] > 0) && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  const goldenFns = new Set(GOLDEN.cases.map((c) => `${c.module} ${c.fn}`));
  const MIGRATED_FNS = ['wallet/token-gas.ts tokenGasConfirmLines', 'wallet/token-gas.ts tokenGasChargedLine', 'wallet/token-gas.ts tokenGasMaxAdjustmentSentence',
    'wallet/aa.ts aaMaxAdjustmentSentence', 'wallet/aa.ts bundlerVerifiedLine', 'wallet/send.ts maxAdjustmentSentence', 'wallet/custom-networks.ts blockTimeLine',
    'wallet/custom-networks.ts removalConfirmationText', 'wallet/custom-networks.ts describeRemoval', 'wallet/phrase-protection-copy.ts describeProtectionStatus',
    'wallet/imported-keys.ts accountsBackupHint', 'wallet/imported-keys.ts removeImportedMessage', 'wallet/watch-only.ts removeWatchOnlyMessage',
    'wallet/staking.ts stakingActionTitle', 'wallet/staking.ts stakingActionLabel', 'wallet/sessions.ts describeAllowedCall', 'wallet/sessions.ts describeGrantLimits',
    'wallet/subscriptions.ts subscriptionShortWindowWarning', 'wallet/subscriptions.ts subscriptionFinalDatesLine', 'wallet/recurring.ts recurringReview',
    'wallet/recurring.ts recurringShortWindowWarning', 'wallet/recurring.ts recurringFinalDatesLine', 'wallet/dca.ts dcaMarketLines', 'wallet/dca.ts dcaKeyOnlyLine',
    'wallet/dca.ts dcaReview', 'wallet/dca.ts dcaShortWindowWarning', 'wallet/dca.ts dcaFinalDatesLine', 'wallet/pin-cost.ts pinCostHint', 'wallet/pin-cost.ts pinCostRowText',
    'wallet/pin-cost.ts pinCostPlatformText', 'wallet/pin-cost.ts pinCostPlatformSpokenText', 'wallet/pin-cost.ts pinCostFailedText', 'wallet/pin-native-scrypt.ts pinHashPathLine'];
  check(`…the golden cases cover every migrated function (${MIGRATED_FNS.length})`, MIGRATED_FNS.every((f) => goldenFns.has(f)), MIGRATED_FNS.filter((f) => !goldenFns.has(f)).join(', '));
  // The functions whose English twin stays in place: the same English.
  const notes = [{ label: 'Linea Sepolia', testnet: true, custom: { explorerBase: 'https://sepolia.lineascan.build' } }, { label: 'Polygon PoS', testnet: false, custom: { explorerBase: null } }];
  check('custom-networks.ts: testNetworkTickNote() is TEST_NETWORK_TICK_NOTE, customNetworkNoteText is evm-chain.ts customNetworkNote (every branch), developerTestNetworkHint() is the old Settings constant',
    cnets.testNetworkTickNote() === cnets.TEST_NETWORK_TICK_NOTE &&
      notes.every((p) => [{}, { smartAccountRefusal: 'Refused.' }].every((o) => cnets.customNetworkNoteText(p, o) === EVMC.customNetworkNote(p, o))) &&
      cnets.developerTestNetworkHint() === oldDeveloperHint(EVM_TEST_PROFILES));
  // In Spanish the migrated functions answer in Spanish, with no placeholder left.
  const spanish = (() => {
    I.setActiveLanguage('es');
    try {
      const tgFix = { decimals: 6, symbol: 'USDC', maxTokenCharge: 60070n, tokenBalance: 1n, source: 'circle', nativeTokenPrice: 3000000000n, feeSpreadBips: 0n,
        paymaster: '0x31BE08D380A21fc740883c0BC434FcFc88740b58', estimationGasCeiling: 1n, paymasterVerificationGasLimit: 1n, paymasterPostOpGasLimit: 1n, additionalGasCharge: 1n };
      return [
        TGM.tokenGasConfirmLines(tgFix, { chainCaip2: 'eip155:84532', nativeSymbol: 'test ETH', maxFeePerGas: 1n }).feeSentence,
        cnets.blockTimeLine(12000), cnets.removalConfirmationText('Linea Sepolia', '59141', true), cnets.developerTestNetworkHint(),
        ppc.describeProtectionStatus({ phrase: 'protected', reason: null, detail: null, biometricsAvailable: true, protectedSince: 1791000000000, standardCopyPresent: false, sessionKeys: 'standard', policy: 'opt-in', canProtectNow: true,
          importedKeys: { total: 2, standard: 1, protected: 1, unreadable: 0, damaged: false } }).importedNote,
        ikeys.accountsBackupHint(true, { watchOnly: true, multisig: true }), STK.stakingActionLabel({ kind: 'wrap', amount: 10n ** 15n }, 'test ETH'),
        PCOST.pinCostRowText({ log2N: 16, status: 'skipped', reason: 'ceiling' }), PNS.pinHashPathLine(null),
      ];
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('…in Spanish they answer in Spanish ("Comisión de red pagada en USDC…", "Tiempo de bloque…", "¿Eliminar «Linea Sepolia»…"), with no {placeholder} left',
    spanish[0].startsWith('Comisión de red pagada en USDC') && spanish[1].startsWith('Tiempo de bloque') && spanish[2].startsWith('¿Eliminar «Linea Sepolia»') &&
      spanish[6] === 'Envolver 0.001 stETH en wstETH' && spanish.every((x) => typeof x === 'string' && !/\{[A-Za-z]+\}/.test(x)), spanish.find((x) => /\{[A-Za-z]+\}/.test(x)) ?? '');
  // Prompt titles stay English; what is stored or shared stays English.
  const stakingSrc4 = read('src/screens/StakingScreen.tsx');
  const promptsEnglish = (src) =>
    src.includes('requireLocalAuth(stakingActionTitle(plan.action, symbol))') && src.includes('requireLocalAuth(`${stakingActionTitle(plan.action, symbol)} from your smart account`)') &&
    src.includes('requireLocalAuth(`Approve exactly ${exact18(approval.amount)} ${approval.symbol} for ${plan.contractLabel}`)') && !/requireLocalAuth\([^)]*stakingActionLabel/.test(src);
  check('the staking prompt titles stay English (stakingActionTitle reads the English table; buttons and the success line use stakingActionLabel)',
    promptsEnglish(stakingSrc4) && (() => {
      I.setActiveLanguage('es');
      try {
        return STK.stakingActionTitle({ kind: 'claim' }, 'test ETH') === 'Claim finished Lido withdrawals' && STK.stakingActionLabel({ kind: 'claim' }, 'test ETH') === es['staking.action.claim'];
      } finally {
        I.setActiveLanguage('en');
      }
    })());
  const STORED_SUMMARIES = { 'src/wallet/subscriptions.ts': ['subscriptionSummary'], 'src/wallet/recurring.ts': ['recurringSummary'], 'src/wallet/dca.ts': ['dcaSummary'] };
  const summariesPlain = (sources) => Object.entries(STORED_SUMMARIES).every(([f, names]) => names.every((n) => fnBodyOf(sources[f], n) !== '' && !/\b(?:t|tx|localize)\(/.test(fnBodyOf(sources[f], n))));
  const summarySources = Object.fromEntries(Object.keys(STORED_SUMMARIES).map((f) => [f, read(f)]));
  check('…the one-line summaries the cards and records keep (subscription, recurring payment, recurring swap) are built without the accessor', summariesPlain(summarySources));
  const grantViews = read('src/components/SessionGrantViews.tsx');
  check('SessionGrantViews: the review\'s own lines through the table, the key holder through localize, the old JSX text gone',
    grantViews.includes("t('sessions.grant.onlyOne')") && grantViews.includes("t('sessions.grant.onlyMany', { count: grant.calls.length })") &&
      grantViews.includes("t('sessions.grant.keyHeldBy', { holder: localize(sessionKeyHolder) })") && grantViews.includes("t('sessions.grant.permissionId', { id: permissionId })") &&
      !grantViews.includes('The session may ONLY do the following ('));
  // Mutants (each must be caught by the checks above).
  const esMissing4 = { ...es };
  delete esMissing4['tokenGas.circle.fee'];
  caught4('fourth pass: a Spanish line missing for a migrated id', FOURTH.some((id) => typeof esMissing4[id] !== 'string'));
  caught4('fourth pass: an English entry changed by one character (the block-time line without its final period)',
    fixtureProblems({ ...en, 'settings.custom.blockTimeNone': en['settings.custom.blockTimeNone'].slice(0, -1) }, FIXTURE).length >= 1);
  const enUnused4 = { ...en, 'sessions.grant.unusedLine': 'A grant sentence no screen shows.' };
  caught4('fourth pass: an unused id added to the table', unusedIds(enUnused4, SCANS).includes('sessions.grant.unusedLine') && fixtureProblems(enUnused4, FIXTURE).length === 1);
  const driftedCase = GOLDEN.cases.find((c) => c.module === 'wallet/send.ts' && typeof c.out === 'string');
  caught4('fourth pass: a migrated function whose English drifted from a9998cc (a golden case one character off)',
    (await goldenProblems([{ ...driftedCase, out: `${driftedCase.out}x` }], FOURTH_MODULES)).length === 1);
  caught4('fourth pass: a staking prompt title built through the label (it would follow the language)',
    !promptsEnglish(stakingSrc4.replace('requireLocalAuth(stakingActionTitle(plan.action, symbol))', 'requireLocalAuth(stakingActionLabel(plan.action, symbol))')));
  caught4('fourth pass: a stored summary built through the accessor',
    !summariesPlain({ ...summarySources, 'src/wallet/recurring.ts': summarySources['src/wallet/recurring.ts'].replace(/(export function recurringSummary\([^)]*\)[^{]*\{\n)/, "$1  void t('dca.market.router', { router: 'x' });\n") }));
}
check(`fourth pass: at least four mutants of its own, all caught (${FOURTH_CAUGHT} of ${FOURTH_MUTANTS})`, FOURTH_MUTANTS >= 4 && FOURTH_CAUGHT === FOURTH_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: the fifth localisation pass (phase 23 item 8: the Settings endpoint tag and its fallback note)');
// ---------------------------------------------------------------------------
// The fourth pass left config/endpoint-probe.ts describeDefaultChoice and
// describeDefaultFallbackNote, and Settings' endpoint tag, in English while
// the log-window fix owned that file. They were located in the checkout of
// commit 337c60c (the fixture records "base": "337c60c"); every entry is
// checked above against that record like the earlier passes' entries. Here:
// the ids, their Spanish draft, the earlier passes untouched, exact English,
// the GOLDEN CASES (each function called with the arguments the 337c60c module
// was called with, requiring that module's English output: scripts/fixtures/
// i18n-fifth-pass-golden.json, every branch), the call sites, hosts passing
// through untouched, and mutants of its own.
let FIFTH_MUTANTS = 0;
let FIFTH_CAUGHT = 0;
function caught5(name, wasCaught) {
  FIFTH_MUTANTS += 1;
  if (wasCaught) FIFTH_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
const GOLDEN5 = JSON.parse(read('scripts/fixtures/i18n-fifth-pass-golden.json'));
const FIFTH_MODULES = { 'config/endpoint-probe.ts': EP };
const FIFTH_IDS = ['settings.endpoint.tag.default', 'settings.endpoint.tag.custom', 'settings.endpoint.tag.choice', 'settings.endpoint.tag.choiceBehind',
  'settings.endpoint.fallback.allStale', 'settings.endpoint.fallback.noneAnswered', 'settings.endpoint.fallback.primaryStale', 'settings.endpoint.fallback.primaryUnreachable'];
/** A template's English as a whole-string pattern, each placeholder any text. */
const templatePattern = (text) => new RegExp(`^${text.split(/\{[A-Za-z][A-Za-z0-9]*\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+?')}$`);
{
  const FIFTH = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '337c60c').map(([id]) => id));
  check(`fifth pass: ${FIFTH.length} ids migrated from 337c60c (2 literals, 4 templates, 2 composites), exactly the endpoint tag and fallback-note ids, each with a Spanish draft that differs from the English`,
    FIFTH.length === 8 && FIFTH_IDS.every((id) => FIFTH.includes(id)) &&
      FIFTH_IDS.filter((id) => FIXTURE.literal[id]).length === 2 && FIFTH_IDS.filter((id) => FIXTURE.template[id]).length === 4 && FIFTH_IDS.filter((id) => FIXTURE.composite[id]).length === 2 &&
      FIFTH.every((id) => typeof en[id] === 'string' && typeof es[id] === 'string' && es[id] !== id && es[id] !== en[id]),
    FIFTH.filter((id) => typeof es[id] !== 'string').join(', '));
  const count = (base) => ['literal', 'template', 'composite'].flatMap((s) => Object.values(FIXTURE[s]).filter((f) => f.base === base)).length;
  check('…the earlier passes are untouched: 204 entries of the fourth pass (a9998cc), 474 of the third (6a1d2bb), 690 of the second (5cb4601) and the 336 of the groundwork (c5baff6) keep their record, and nothing of this pass is listed as new or changed',
    count('a9998cc') === 204 && count('6a1d2bb') === 474 && count('5cb4601') === 690 &&
      Object.keys(FIXTURE.literal).filter((id) => FIXTURE.literal[id].base === undefined).length === 336 && FIXTURE.base === 'c5baff6' &&
      !FIFTH_IDS.some((id) => FIXTURE.new.includes(id) || id in (FIXTURE.changed ?? {})));
  const EXACT5 = {
    'settings.endpoint.tag.default': 'default',
    'settings.endpoint.tag.custom': 'custom',
    'settings.endpoint.tag.choiceBehind': 'default ({index} of {total}: {host}, behind the chain)',
    'settings.endpoint.fallback.primaryStale': 'The primary default ({primary}) is behind the chain right now (its newest block is older than expected), so a fallback default is in use. The primary is tried again on the next app launch or whenever the fallback fails.',
  };
  check('…exact English for the two tag literals, the stale tag and the primary-stale note',
    Object.entries(EXACT5).every(([id, v]) => en[id] === v), Object.entries(EXACT5).filter(([id, v]) => en[id] !== v).map(([id]) => id).join(', '));
  // The golden cases: the 337c60c English of both functions, branch by branch.
  const goldenBad = await goldenProblems(GOLDEN5.cases, FIFTH_MODULES);
  const fns = new Set(GOLDEN5.cases.map((c) => c.fn));
  check(`the golden cases (${GOLDEN5.cases.length}, recorded from the 337c60c module): describeDefaultChoice and describeDefaultFallbackNote give exactly the English they gave there`,
    GOLDEN5.base === '337c60c' && GOLDEN5.cases.length >= 60 && GOLDEN5.cases.every((c) => c.module === 'config/endpoint-probe.ts') &&
      fns.has('describeDefaultChoice') && fns.has('describeDefaultFallbackNote') && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  // Every branch is among the cases: each id endpoint-probe.ts builds matches some recorded output, and the note's null answer is there too.
  const outs = GOLDEN5.cases.map((c) => c.out);
  const probeIds = FIFTH_IDS.filter((id) => id !== 'settings.endpoint.tag.custom');
  const uncovered = probeIds.filter((id) => !outs.some((o) => typeof o === 'string' && templatePattern(en[id]).test(o)));
  check(`…the golden cases cover every branch: the plain "default", both tags, the four notes (${probeIds.length}) and the note's null answer`,
    uncovered.length === 0 && GOLDEN5.cases.some((c) => c.fn === 'describeDefaultFallbackNote' && c.out === null), uncovered.join(', '));
  check('…hosts pass through untouched (a host with braces and "$&" in it reads back exactly; a non-http URL is shown whole)',
    GOLDEN5.cases.some((c) => typeof c.out === 'string' && c.out.includes('{host}.example')) &&
      EP.describeDefaultChoice({ url: 'https://{host}.example/$&', index: 0, total: 1, healthy: true, primaryUnreachable: false }) === 'default (1 of 1: {host}.example)' &&
      EP.describeDefaultFallbackNote({ url: 'x', index: 1, total: 2, healthy: true, primaryUnreachable: true }, ['wss://a.example/$1']) ===
        'The primary default (wss://a.example/$1) is unreachable right now, so a fallback default is in use. The primary is tried again on the next app launch or whenever the fallback fails.');
  // The call sites: the two functions build no English of their own; Settings' tag goes through the table.
  const probeSrc = read('src/config/endpoint-probe.ts');
  const fnPlain = (src) => ['describeDefaultChoice', 'describeDefaultFallbackNote'].every((n) => {
    const body = fnBodyOf(src, n);
    return body !== '' && !/'default'|behind the chain|None of the|The primary default|fallback default/.test(body) && /\bt\('settings\.endpoint\./.test(body);
  });
  check('endpoint-probe.ts: describeDefaultChoice and describeDefaultFallbackNote build their text only through t() (no English left in their bodies)', fnPlain(probeSrc));
  const settingsSrc5 = read('src/screens/SettingsScreen.tsx');
  const TAG_LINE = "const tag = isOverride ? t('settings.endpoint.tag.custom') : defaultChoice ? describeDefaultChoice(defaultChoice) : t('settings.endpoint.tag.default');";
  const tagThroughTable = (src) => src.includes(TAG_LINE) && !/isOverride \? 'custom'/.test(src);
  check('SettingsScreen: the endpoint tag goes through the table (custom, the chosen default, plain default), the old English-only line gone', tagThroughTable(settingsSrc5));
  // In Spanish they answer in Spanish, hosts and numbers unchanged, no placeholder left.
  const spanish5 = (() => {
    I.setActiveLanguage('es');
    try {
      return [
        EP.describeDefaultChoice({ url: 'https://0xrpc.io/sep', index: 2, total: 4, healthy: false, primaryUnreachable: true, stale: true }),
        EP.describeDefaultChoice({ url: null, index: -1, total: 0, healthy: false, primaryUnreachable: false }),
        EP.describeDefaultFallbackNote({ url: 'https://0xrpc.io/sep', index: 2, total: 4, healthy: false, primaryUnreachable: true, stale: true }, ['https://ethereum-sepolia-rpc.publicnode.com']),
        EP.describeDefaultFallbackNote({ url: 'https://b.example', index: 1, total: 2, healthy: true, primaryUnreachable: true, primaryFailureKind: 'stale' }, ['https://a.example']),
        I.t('settings.endpoint.tag.custom'),
      ];
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('…in Spanish they answer in Spanish ("predeterminado (3 de 4: 0xrpc.io, por detrás de la cadena)", "Ninguno de los 4 puntos de conexión…", "personalizado"), hosts and numbers unchanged, with no {placeholder} left',
    spanish5[0] === 'predeterminado (3 de 4: 0xrpc.io, por detrás de la cadena)' && spanish5[1] === 'predeterminado' &&
      spanish5[2].startsWith('Ninguno de los 4 puntos de conexión') && spanish5[2].includes('(0xrpc.io)') && spanish5[3].includes('(a.example)') && spanish5[4] === 'personalizado' &&
      spanish5.every((x) => typeof x === 'string' && !/\{[A-Za-z]+\}/.test(x)), spanish5.join(' | '));
  // Mutants (each must be caught by the checks above).
  const esMissing5 = { ...es };
  delete esMissing5['settings.endpoint.fallback.noneAnswered'];
  caught5('fifth pass: a Spanish line missing for a migrated id', FIFTH_IDS.some((id) => typeof esMissing5[id] !== 'string'));
  caught5('fifth pass: an English entry changed (the stale tag with "the" dropped)',
    fixtureProblems({ ...en, 'settings.endpoint.tag.choiceBehind': 'default ({index} of {total}: {host}, behind chain)' }, FIXTURE).length >= 1);
  const drifted5 = GOLDEN5.cases.find((c) => c.fn === 'describeDefaultFallbackNote' && typeof c.out === 'string');
  caught5('fifth pass: a function whose English drifted from 337c60c (a golden case one character off)',
    (await goldenProblems([{ ...drifted5, out: `${drifted5.out}x` }], FIFTH_MODULES)).length === 1);
  caught5('fifth pass: the old English-only tag line restored in Settings',
    !tagThroughTable(settingsSrc5.replace(TAG_LINE, "const tag = isOverride ? 'custom' : defaultChoice ? describeDefaultChoice(defaultChoice) : 'default';")));
  caught5('fifth pass: the old stale-tag literal restored in describeDefaultChoice',
    !fnPlain(probeSrc.replace("return t('settings.endpoint.tag.default');", "return 'default';")));
  const enUnused5 = { ...en, 'settings.endpoint.tag.unused': 'an endpoint tag no screen shows' };
  caught5('fifth pass: an unused id added to the table', unusedIds(enUnused5, SCANS).includes('settings.endpoint.tag.unused') && fixtureProblems(enUnused5, FIXTURE).length === 1);
}
check(`fifth pass: at least four mutants of its own, all caught (${FIFTH_CAUGHT} of ${FIFTH_MUTANTS})`, FIFTH_MUTANTS >= 4 && FIFTH_CAUGHT === FIFTH_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: phase 23 item 8, the hygiene slice — the wallet\'s own period words (wallet/period-text.ts)');
// ---------------------------------------------------------------------------
let PERIOD_MUTANTS = 0;
let PERIOD_CAUGHT = 0;
function caughtP(name, wasCaught) {
  PERIOD_MUTANTS += 1;
  if (wasCaught) PERIOD_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
{
  const { describePeriod } = await import('@shiba-wallet/chains-evm');
  const PT = await import('../src/wallet/period-text.ts');
  const REC = await import('../src/wallet/recurring.ts');
  const SUB = await import('../src/wallet/subscriptions.ts');
  const WANT_EN = { 'period.second': '{count} second', 'period.seconds': '{count} seconds', 'period.minute': '{count} minute', 'period.minutes': '{count} minutes',
    'period.hour': '{count} hour', 'period.hours': '{count} hours', 'period.day': '{count} day', 'period.days': '{count} days' };
  const WANT_ES = { 'period.second': '{count} segundo', 'period.seconds': '{count} segundos', 'period.minute': '{count} minuto', 'period.minutes': '{count} minutos',
    'period.hour': '{count} hora', 'period.hours': '{count} horas', 'period.day': '{count} día', 'period.days': '{count} días' };
  check('the eight period ids, English and Spanish (exact)', PERIOD_NEW.every((id) => en[id] === WANT_EN[id] && es[id] === WANT_ES[id]));
  // Golden equality with the engine: every period the forms offer (the
  // presets, the custom minutes / hours / days from 1 up to 365 days, the
  // 60-second test minimum) and every total and remaining time the
  // short-window warnings print (any whole second below 2 hours), plus the
  // edges (0, 1, a non-whole number).
  const periods = new Set([0, 1, 59.5, 120, 3600, 86400, 7 * 86400, 30 * 86400, 365 * 86400, ...SUB.SUBSCRIPTION_PERIOD_PRESETS.map((x) => x.seconds)]);
  for (let s2 = 1; s2 <= 7200; s2 += 1) periods.add(s2);
  for (const u of SUB.SUBSCRIPTION_PERIOD_UNITS) for (let n = 1; n * u.seconds <= SUB.SUBSCRIPTION_MAX_PERIOD_SECONDS; n += 1) periods.add(n * u.seconds);
  const englishDiffs = [...periods].filter((x) => PT.periodText(x) !== describePeriod(x));
  check(`in English periodText equals the engine's describePeriod for every period the forms offer and every total the warnings print (${periods.size} periods)`,
    periods.size > 500_000 && englishDiffs.length === 0, englishDiffs.slice(0, 3).join(', '));
  const spanish = (() => {
    I.setActiveLanguage('es');
    try {
      return {
        one: [1, 60, 3600, 86400].map((x) => PT.periodText(x)),
        many: [2, 120, 7200, 7 * 86400].map((x) => PT.periodText(x)),
        recShort: REC.recurringShortWindowWarning({ startAt: 1_800_000_000, validUntil: 1_800_000_000 + 3 * 120, periodSeconds: 120 }),
        subShort: SUB.subscriptionShortWindowWarning({ startAt: 1_800_000_000, validUntil: 1_800_000_000 + 2 * 120, periodSeconds: 120 }),
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('…in Spanish the period is Spanish ("1 segundo", "2 minutos", "7 días"), never the engine\'s English',
    JSON.stringify(spanish.one) === JSON.stringify(['1 segundo', '1 minuto', '1 hora', '1 día']) &&
      JSON.stringify(spanish.many) === JSON.stringify(['2 segundos', '2 minutos', '2 horas', '7 días']), JSON.stringify(spanish));
  check('…the Spanish short-window warnings carry Spanish periods ("cada 2 minutos"), no English unit and no {placeholder}',
    typeof spanish.recShort === 'string' && spanish.recShort.includes('cada 2 minutos') && typeof spanish.subShort === 'string' && spanish.subShort.includes('cada 2 minutos') &&
      ![spanish.recShort, spanish.subShort].some((x) => /\b(minutes?|hours?|days?|seconds?)\b|\{[A-Za-z]+\}/.test(x)), `${spanish.recShort} | ${spanish.subShort}`);
  // Source: the table sentences use periodText; the stored one-line
  // summaries and the engine keep describePeriod (English by rule).
  const PERIOD_SITES = {
    'src/wallet/recurring.ts': ['recurringReview', 'recurringShortWindowWarning', 'recurringFinalDatesLine'],
    'src/wallet/dca.ts': ['dcaShortWindowWarning', 'dcaFinalDatesLine'],
    'src/wallet/subscriptions.ts': ['subscriptionShortWindowWarning', 'subscriptionFinalDatesLine'],
  };
  const SUMMARY_SITES = { 'src/wallet/recurring.ts': ['recurringSummary'], 'src/wallet/dca.ts': ['dcaSummary'], 'src/wallet/subscriptions.ts': ['subscriptionSummary'] };
  const periodSites = (sources) =>
    Object.entries(PERIOD_SITES).every(([f, names]) => names.every((n) => { const b = fnBodyOf(sources[f], n); return b !== '' && b.includes('periodText(') && !b.includes('describePeriod('); })) &&
      Object.entries(SUMMARY_SITES).every(([f, names]) => names.every((n) => { const b = fnBodyOf(sources[f], n); return b !== '' && b.includes('describePeriod(') && !b.includes('periodText('); }));
  const periodSources = Object.fromEntries(Object.keys(PERIOD_SITES).map((f) => [f, read(f)]));
  check('…the seven table sentences build their periods with periodText; the three stored one-line summaries keep the engine\'s describePeriod', periodSites(periodSources));
  // Mutants.
  caughtP('the old engine period restored in recurringFinalDatesLine',
    !periodSites({ ...periodSources, 'src/wallet/recurring.ts': periodSources['src/wallet/recurring.ts'].replace('    period: periodText(sub.periodSeconds),\n    count,\n    end: formatUtc(recurringEndOf(sub)),', '    period: describePeriod(sub.periodSeconds),\n    count,\n    end: formatUtc(recurringEndOf(sub)),') }));
  caughtP('a stored summary built with the translated period',
    !periodSites({ ...periodSources, 'src/wallet/dca.ts': periodSources['src/wallet/dca.ts'].replace('`${describePeriod(terms.periodSeconds)} (at least', '`${periodText(terms.periodSeconds)} (at least') }));
  caughtP('a Spanish period line missing', PERIOD_NEW.some((id) => typeof ({ ...es, 'period.days': undefined })[id] !== 'string'));
  caughtP('an English period word that differs from the engine ("{count} mins")',
    [120, 300].some((x) => I.fill('{count} mins', { count: x / 60 }) !== describePeriod(x)));
}
check(`hygiene slice: at least four mutants of its own, all caught (${PERIOD_CAUGHT} of ${PERIOD_MUTANTS})`, PERIOD_MUTANTS >= 4 && PERIOD_CAUGHT === PERIOD_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: phase 28 item 5 — the Spanish gaps of passes p27-emu1 / p27-emu2 and the p28-emu1 fixes');
// ---------------------------------------------------------------------------
// The spending limits (both halves, the window chips, the over-limit sentences and alerts), the cancel alert, the
// balance-change preview's and the risk card's headings, the Solana devnet card and switch, the Solana token send's
// app-built sentences, the coin-address placeholders and the ENS renewal's risk line: 131 entries recorded from
// df6926b, their English proven byte for byte by the fixture (literals, template parts, composites assembled the old
// way above) and by i18n-sixth-pass-golden.json, replayed here against the migrated modules.
let SIXTH_MUTANTS = 0;
let SIXTH_CAUGHT = 0;
function caught6(name, wasCaught) {
  SIXTH_MUTANTS += 1;
  if (wasCaught) SIXTH_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
const GOLDEN6 = JSON.parse(read('scripts/fixtures/i18n-sixth-pass-golden.json'));
const SIXTH_MODULES = { 'wallet/spending-policy.ts': SPP, 'wallet/simulation.ts': SIMM, 'wallet/spl-tokens.ts': SPLT, 'wallet/risk.ts': RISKM, 'wallet/ens-names.ts': ENSN };
// One Spanish entry may equal its English: "Mint", the Solana term the Spanish screens keep.
const SIXTH_SAME_IN_SPANISH = ['spl.row.mint'];
{
  const SIXTH = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === 'df6926b').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => SIXTH.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (x.match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  check(`phase 28 item 5: ${SIXTH.length} ids migrated from df6926b (86 literals, 33 templates, 12 composites), each with a Spanish draft keeping the placeholders`,
    SIXTH.length === 131 && kinds.join() === '86,33,12' &&
      SIXTH.every((id) => typeof en[id] === 'string' && typeof es[id] === 'string' && ph(es[id]) === ph(en[id]) && (es[id] !== en[id] || SIXTH_SAME_IN_SPANISH.includes(id))),
    SIXTH.filter((id) => typeof es[id] !== 'string' || ph(es[id]) !== ph(en[id]) || (es[id] === en[id] && !SIXTH_SAME_IN_SPANISH.includes(id))).join(', '));
  check('…and the one new line (bridge.mint.recipientOther) with a Spanish draft keeping its placeholders, none of these listed as changed',
    P28_FIX_NEW.every((id) => typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id])) &&
      !SIXTH.some((id) => FIXTURE.new.includes(id) || id in (FIXTURE.changed ?? {})));
  const enSrc6 = read('src/i18n/en.ts');
  const esSrc6 = read('src/i18n/es.ts');
  const block6 = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN phase 28 item 5 and the p28-emu1 fixes');
    const e = src.lastIndexOf('// ---- END phase 28 item 5 and the p28-emu1 fixes ----');
    return b > 0 && e > b && [...SIXTH, ...P28_FIX_NEW].every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('…all 132 in one delimited block at the end of each table', block6(enSrc6) && block6(esSrc6));
  // The golden cases: the df6926b English of every module-built sentence, call by call.
  const goldenBad = await goldenProblems(GOLDEN6.cases, SIXTH_MODULES);
  const fns6 = new Set(GOLDEN6.cases.map((c) => `${c.module} ${c.fn}`));
  check(`the golden cases (${GOLDEN6.cases.length}, recorded from the df6926b modules): 22 functions give exactly the English they gave there`,
    GOLDEN6.base === 'df6926b' && GOLDEN6.cases.length >= 80 && fns6.size === 22 && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  // The window words: the limits' window follows the wallet's period words (24 hours stays 24 hours), so a Spanish
  // screen no longer mixes "1 hour" into a Spanish sentence (pass p27-emu1).
  const spanish6 = (() => {
    I.setActiveLanguage('es');
    try {
      return {
        hour: SPP.windowLabel(3600),
        day: SPP.windowLabel(86400),
        week: SPP.windowLabel(7 * 86400),
        hint: I.t('spendingSol.windowHint', { window: SPP.windowLabel(3600) }),
        alert: SPP.spendingBlockAlertText({ status: 'blocked', overrideAllowed: false, title: null, message: 'x' }),
        alertOverride: SPP.spendingBlockAlertText({ status: 'blocked', overrideAllowed: true, title: null, message: 'x' }),
        cancelled: I.t('auth.cancelled'),
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('…in Spanish the window is Spanish ("1 hora", "24 horas", "7 días") and the window hint has no English unit left',
    spanish6.hour === '1 hora' && spanish6.day === '24 horas' && spanish6.week === '7 días' &&
      spanish6.hint === 'El intervalo es móvil: un envío cuenta durante 1 hora después de enviarse.' && !/\b(hours?|days?|minutes?)\b/.test(spanish6.hint), JSON.stringify(spanish6));
  check('…in English the window keeps the old words ("1 hour", "24 hours", "7 days", "30 days")',
    SPP.windowLabel(3600) === '1 hour' && SPP.windowLabel(86400) === '24 hours' && SPP.windowLabel(7 * 86400) === '7 days' && SPP.windowLabel(30 * 86400) === '30 days' &&
      PTX.spendingWindowText(86400) === '24 hours' && PTX.spendingWindowText(90) === '90 seconds');
  check('…a hard spending refusal ends "Nothing was signed." (Spanish: "No se firmó nada."), and one that offers Send anyway does not',
    SPP.spendingBlockAlertText({ status: 'blocked', overrideAllowed: false, title: null, message: 'x' }).message === 'x\n\nNothing was signed.' &&
      SPP.spendingBlockAlertText({ status: 'blocked', overrideAllowed: true, title: null, message: 'x' }).message === 'x' &&
      spanish6.alert.message === 'x\n\nNo se firmó nada.' && spanish6.alertOverride.message === 'x' && spanish6.alert.title === es['limits.blockTitle'] &&
      spanish6.cancelled === es['auth.cancelled'] && en['auth.cancelled'] === 'Authentication cancelled.');
  // Source: the chips of both halves of Spending limits use windowLabel; the module builds its window with the
  // wallet's period words; the devnet switch's label is the table's; the alert goes through spendingBlockAlertText.
  const spSrc = read('src/wallet/spending-policy.ts');
  const limitsSrc = read('src/screens/SpendingLimitsScreen.tsx');
  const viewsSrc = read('src/components/SpendingPolicyViews.tsx');
  const settingsSrc6 = read('src/screens/SettingsScreen.tsx');
  const windowThroughPeriod = (src) => { const b = fnBodyOf(src, 'windowLabel'); return b.includes('spendingWindowText(') && !/'hour'|'day'|' hours'|' days'/.test(b); };
  check('spending-policy.ts: windowLabel builds its words with period-text.ts (no English left in its body)', windowThroughPeriod(spSrc));
  check('SpendingLimitsScreen: the custom-window caption and the window chips go through the table',
    limitsSrc.includes("t('limits.customLength', { unit: localize(customUnit) })") && !limitsSrc.includes('`Custom window length in ${customUnit}`'));
  const alertThroughText = (src) => src.includes('spendingBlockAlertText(') && !/Alert\.alert\(check\.title/.test(src);
  check('SpendingPolicyViews: the blocked alert takes its title and message from spendingBlockAlertText', alertThroughText(viewsSrc));
  // Both the visible text and the switch's spoken label come from the table; the English is never in the screen.
  const devnetThroughTable = (src) => src.split("t('settings.solanaDevnet.label')").length - 1 === 2 && !src.includes('Use Solana devnet');
  check('SettingsScreen: the Solana devnet switch\'s label and notes come from the table', devnetThroughTable(settingsSrc6) &&
    settingsSrc6.includes("t('settings.solanaDevnet.onNote')") && settingsSrc6.includes("t('settings.solanaDevnet.offNote')"));
  // Mutants.
  const esMissing6 = { ...es };
  delete esMissing6['limits.summary'];
  caught6('phase 28 item 5: a Spanish line missing for a migrated id', SIXTH.some((id) => typeof esMissing6[id] !== 'string'));
  caught6('phase 28 item 5: an English entry changed by one character (the over-limit preview with "the" dropped)',
    fixtureProblems({ ...en, 'limits.preview.askAnyway': 'Tapping Send will ask whether to send anyway' }, FIXTURE).length >= 1);
  const drifted6 = GOLDEN6.cases.find((c) => c.fn === 'policySummary');
  caught6('phase 28 item 5: a module whose English drifted from df6926b (a golden case one character off)',
    (await goldenProblems([{ ...drifted6, out: `${drifted6.out}x` }], SIXTH_MODULES)).length === 1);
  caught6('phase 28 item 5: the old English-only windowLabel restored',
    !windowThroughPeriod(spSrc.replace(/export function windowLabel\(seconds: number\): string \{[\s\S]*?\n\}/, "export function windowLabel(seconds: number): string {\n  return `${seconds / 3600} hours`;\n}")));
  caught6('phase 28 item 5: the blocked alert built from check.title again (no "Nothing was signed.")',
    !alertThroughText(viewsSrc.replace('spendingBlockAlertText(', 'Alert.alert(check.title ?? X, check.message ?? Y); void (')));
  caught6('phase 28 item 5: the devnet switch\'s English label restored', !devnetThroughTable(settingsSrc6.replace("t('settings.solanaDevnet.label')", "'Use Solana devnet'")));
}
check(`phase 28 item 5: at least five mutants of its own, all caught (${SIXTH_CAUGHT} of ${SIXTH_MUTANTS})`, SIXTH_MUTANTS >= 5 && SIXTH_CAUGHT === SIXTH_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: pass p28-emu2 — the stand-in sentence and the English left on Spanish screens');
// ---------------------------------------------------------------------------
// Settings → Tokens' fee sentence and the Tokens screen's "Find my tokens" / "Search again", the Spending limits chip
// of the network's coin, the saved-contact label and Home's account-switcher label: 10 entries recorded from 41b489d,
// their English proven byte for byte by the fixture (literals, the chip's template parts, the composites assembled the
// old way above) and by i18n-seventh-pass-golden.json, replayed here against the migrated modules; and the one new
// sentence shown after a send whose gas limits came from the estimate checked before approval.
let SEVENTH_MUTANTS = 0;
let SEVENTH_CAUGHT = 0;
function caught7(name, wasCaught) {
  SEVENTH_MUTANTS += 1;
  if (wasCaught) SEVENTH_CAUGHT += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
const GOLDEN7 = JSON.parse(read('scripts/fixtures/i18n-seventh-pass-golden.json'));
const SEVENTH_MODULES = { 'wallet/token-gas.ts': TGM, 'wallet/spending-policy.ts': SPP, 'wallet/accounts.ts': ACC };
{
  const SEVENTH = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '41b489d').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => SEVENTH.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (x.match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (id) => typeof en[id] === 'string' && typeof es[id] === 'string' && es[id] !== en[id] && ph(es[id]) === ph(en[id]);
  check(`pass p28-emu2: ${SEVENTH.length} ids migrated from 41b489d (3 literals, 1 template, 6 composites), each with a Spanish draft keeping the placeholders`,
    SEVENTH.length === 10 && kinds.join() === '3,1,6' && SEVENTH.every(draftOk), SEVENTH.filter((id) => !draftOk(id)).join(', '));
  check('…and the one new line (aa.gasStandIn.sent) with a Spanish draft, none of these listed as changed',
    P28_EMU2_NEW.every(draftOk) && !SEVENTH.some((id) => FIXTURE.new.includes(id) || id in (FIXTURE.changed ?? {})));
  const enSrc7 = read('src/i18n/en.ts');
  const esSrc7 = read('src/i18n/es.ts');
  const block7 = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN pass p28-emu2 fixes');
    const e = src.lastIndexOf('// ---- END pass p28-emu2 fixes ----');
    return b > 0 && e > b && [...SEVENTH, ...P28_EMU2_NEW].every((id) => { const at = src.indexOf(`'${id}'`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('…all 11 in one delimited block at the end of each table', block7(enSrc7) && block7(esSrc7));
  check('the stand-in sentence, English and Spanish exact: calm, says the send-time estimate was unusable, that the estimate checked before approval was used, and that nothing else changed',
    en['aa.gasStandIn.sent'] === 'The bundler’s gas estimate at send time was unusable, so the estimate checked before you approved was used for this operation’s gas limits. Nothing else changed.' &&
      es['aa.gasStandIn.sent'] === 'La estimación de gas del bundler en el momento del envío no se podía usar, así que para los límites de gas de esta operación se usó la estimación comprobada antes de tu aprobación. No cambió nada más.' &&
      aa.aaGasStandInSentence() === en['aa.gasStandIn.sent']);
  // The golden cases: the 41b489d English of every migrated function, call by call.
  const goldenBad = await goldenProblems(GOLDEN7.cases, SEVENTH_MODULES);
  const fns7 = new Set(GOLDEN7.cases.map((c) => `${c.module} ${c.fn}`));
  check(`the golden cases (${GOLDEN7.cases.length}, recorded from the 41b489d modules and the old switcher template): 3 functions give exactly the English they gave there`,
    GOLDEN7.base === '41b489d' && GOLDEN7.cases.length === 12 && fns7.size === 3 && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  // In Spanish: no English left in these lines; the unit symbol ("test ETH") stays as given.
  const spanish7 = (() => {
    I.setActiveLanguage('es');
    try {
      return {
        fee: TGM.settingsTokensFeeSentence(),
        chip: SPP.spendingTokenOptions('eip155:11155111', 'test ETH', [])[0].label,
        switcher: ACC.accountSwitcherLabel({ name: 'Account 1', watchOnly: false, multisig: false }),
        switcherWatch: ACC.accountSwitcherLabel({ name: 'Cuenta vigilada', watchOnly: true, multisig: false }),
        standIn: aa.aaGasStandInSentence(),
        perNetwork: I.t('settings.tokens.perNetwork', { network: 'Ethereum Sepolia' }),
        find: I.localizeIn('es', 'Find my tokens'),
        again: I.localizeIn('es', 'Search again'),
        saved: I.t('contacts.saved'),
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('…in Spanish: the Tokens fee sentence is Spanish with "y" joining the networks, the coin chip keeps "test ETH", the switcher label and the stand-in sentence are Spanish',
    spanish7.fee === 'La comisión de red de un envío de tokens se paga normalmente en ETH (ETH de prueba en las redes de prueba), no en el token; en Ethereum Sepolia, Base Sepolia y Arbitrum Sepolia, un envío desde la cuenta inteligente puede pagarla en USDC cuando la pantalla Enviar ofrece esa opción.' &&
      spanish7.chip === 'test ETH (moneda de la red)' && spanish7.switcher === 'Cuenta activa: Account 1. Cambiar de cuenta' &&
      spanish7.switcherWatch === 'Cuenta activa: Cuenta vigilada, de solo lectura, sin clave en esta billetera. Cambiar de cuenta' &&
      spanish7.standIn === es['aa.gasStandIn.sent'] && spanish7.saved === 'Contacto guardado' &&
      !/network fee|token send| and |network coin|Active account|Switch account/.test(`${spanish7.fee} ${spanish7.chip} ${spanish7.switcher} ${spanish7.switcherWatch}`), JSON.stringify(spanish7));
  check('…the Settings → Tokens hint names the Tokens screen\'s button by its Spanish label, which that button and section title now show ("Buscar mis tokens", "Buscar de nuevo")',
    spanish7.find === 'Buscar mis tokens' && spanish7.again === 'Buscar de nuevo' && spanish7.perNetwork.includes(`“${spanish7.find}”`) && !spanish7.perNetwork.includes('Find my tokens'));
  check('…in English the lines are exactly the old ones (golden above), the chip "test ETH (network coin)"',
    SPP.spendingTokenOptions('eip155:11155111', 'test ETH', [])[0].label === 'test ETH (network coin)' &&
      ACC.accountSwitcherLabel({ name: 'Account 1' }) === 'Active account: Account 1. Switch account');
  // Source: every call site goes through the table; no English literal of these lines is left in the components.
  const contactsSrc = read('src/components/Contacts.tsx');
  const switcherSrc = read('src/components/AccountSwitcher.tsx');
  const tokensSrc = read('src/screens/TokensScreen.tsx');
  const tokenGasSrc = read('src/wallet/token-gas.ts');
  const spendSrc7 = read('src/wallet/spending-policy.ts');
  const contactsOk = (src) => src.split("t('contacts.saved')").length - 1 === 2 && !src.includes('Saved contact') && src.includes('const { t } = useI18n();');
  const switcherOk = (src) => src.includes('accessibilityLabel={accountSwitcherLabel(activeAccount)}') && !src.includes('Active account:') && src.includes('  useI18n();');
  const tokensOk = (src) => src.includes('<T>Find my tokens</T></Text>') && src.includes("title={shownDiscovery ? 'Search again' : 'Find my tokens'}");
  const tokenGasOk = (src) => { const b = fnBodyOf(src, 'settingsTokensFeeSentence'); return b.includes("t('settings.tokens.fee')") && b.includes("t('settings.tokens.feeUsdc',") && !b.includes('The network fee'); };
  const chipOk = (src) => src.includes("label: t('limits.token.native', { symbol: nativeSymbol })") && !src.includes('(network coin)`');
  check('Contacts: the saved-contact label and its spoken label come from the table', contactsOk(contactsSrc));
  check('AccountSwitcher: the spoken label comes from accountSwitcherLabel, re-rendered on a language change', switcherOk(switcherSrc));
  check('TokensScreen: the "Find my tokens" title goes through <T>; the button\'s English titles are table entries Button localizes', tokensOk(tokensSrc) &&
    I.idOfEnglish('Find my tokens') === 'tokens.find.title' && I.idOfEnglish('Search again') === 'tokens.find.again');
  check('token-gas.ts: settingsTokensFeeSentence builds through the table (no English left in its body)', tokenGasOk(tokenGasSrc));
  check('spending-policy.ts: the network coin\'s chip label goes through the table', chipOk(spendSrc7));
  // Mutants.
  const esMissing7 = { ...es };
  delete esMissing7['contacts.saved'];
  caught7('pass p28-emu2: a Spanish line missing for a migrated id', [...SEVENTH, ...P28_EMU2_NEW].some((id) => typeof esMissing7[id] !== 'string'));
  caught7('pass p28-emu2: an English entry changed by one character (the coin chip without its closing parenthesis)',
    fixtureProblems({ ...en, 'limits.token.native': '{symbol} (network coin' }, FIXTURE).length >= 1);
  const drifted7 = GOLDEN7.cases.find((c) => c.fn === 'accountSwitcherLabel');
  caught7('pass p28-emu2: a module whose English drifted from 41b489d (a golden case one character off)',
    (await goldenProblems([{ ...drifted7, out: `${drifted7.out}x` }], SEVENTH_MODULES)).length === 1);
  caught7('pass p28-emu2: the saved-contact English literal restored', !contactsOk(contactsSrc.replace("{t('contacts.saved')}</Text>", 'Saved contact</Text>')));
  caught7('pass p28-emu2: the inline English switcher label restored',
    !switcherOk(switcherSrc.replace('accessibilityLabel={accountSwitcherLabel(activeAccount)}', 'accessibilityLabel={`Active account: ${activeAccount.name}. Switch account`}')));
  caught7('pass p28-emu2: the old English-only fee sentence restored',
    !tokenGasOk(tokenGasSrc.replace("? t('settings.tokens.fee')", "? 'The network fee for a token send is normally paid in ETH (test ETH on test networks), not in the token.'")));
}
check(`pass p28-emu2: at least five mutants of its own, all caught (${SEVENTH_CAUGHT} of ${SEVENTH_MUTANTS})`, SEVENTH_MUTANTS >= 5 && SEVENTH_CAUGHT === SEVENTH_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: the stored language choice (device-wide, through the storage seam)');
// ---------------------------------------------------------------------------
{
  check('the key is declared in the seam: shiba-wallet.language.v1, device scope, AsyncStorage',
    STORE_KEYS.language.name === 'shiba-wallet.language.v1' && STORE_KEYS.language.scope === 'device' && STORE_KEYS.language.backing === 'async-storage' &&
      storeKeyScope('shiba-wallet.language.v1') === 'device' && LS.LANGUAGE_STORE_KEY === 'shiba-wallet.language.v1');
  check('the stored form is {"v":1,"language":…} and reads back',
    LS.serializeLanguageChoice('es') === '{"v":1,"language":"es"}' && ['system', 'en', 'es'].every((c) => LS.parseLanguageChoice(LS.serializeLanguageChoice(c)) === c));
  check('a missing or malformed record reads as "system" (wrong version, extra key, unknown language, not JSON, an array)',
    [null, '{"v":2,"language":"es"}', '{"v":1,"language":"es","x":1}', '{"v":1,"language":"fr"}', 'es', '[]', '{"language":"es"}', '', 'null'].every((raw) => LS.parseLanguageChoice(raw) === 'system'));
  check('serializing an unknown choice throws', (() => { try { LS.serializeLanguageChoice('fr'); return false; } catch { return true; } })());
  const store = memoryStore();
  await LS.saveLanguageChoice(store, 'es');
  check('saved through the seam under exactly that key', store.map.get('shiba-wallet.language.v1') === '{"v":1,"language":"es"}' && store.map.size === 1);
  check('loaded back', (await LS.loadLanguageChoice(store)) === 'es');
  const decoy = profileBoundStore(store, { keyPrefix: 'w2' });
  check('a second wallet profile (a duress decoy) reads the SAME choice (device scope, never prefixed)', (await LS.loadLanguageChoice(decoy)) === 'es');
  await LS.saveLanguageChoice(decoy, 'en');
  check('…and its change is the phone\'s change (one record, unprefixed)', store.map.size === 1 && store.map.get('shiba-wallet.language.v1') === '{"v":1,"language":"en"}');
  const broken = { getItem: async () => { throw new Error('storage down'); }, setItem: async () => { throw new Error('storage down'); } };
  check('an unreadable store reads as "system"', (await LS.loadLanguageChoice(broken)) === 'system');
}
{
  // The controller, with the applied language recorded instead of the module state.
  const make = (store, tag = 'es_ES') => {
    const applied = [];
    const c = createLanguageController({ store, deviceTag: () => tag, apply: (l) => applied.push(l) });
    return { c, applied };
  };
  const s1 = memoryStore();
  await LS.saveLanguageChoice(s1, 'en');
  const a = make(s1);
  const started = a.c.start();
  const sync = [...a.applied];
  await started;
  check('start applies the device language at once (before the stored choice is read), then the stored choice',
    sync.join() === 'es' && a.applied.join() === 'es,en' && a.c.choice() === 'en' && a.c.language() === 'en');
  check('start runs once', (await a.c.start(), a.applied.length === 2));
  const b = make(memoryStore(), 'en_US');
  await b.c.start();
  check('with nothing stored the choice is "system" and follows the device', b.c.choice() === 'system' && b.c.language() === 'en');
  let notified = 0;
  b.c.subscribe(() => { notified += 1; });
  await b.c.choose('es');
  check('choose saves first, then applies and notifies', b.c.language() === 'es' && b.applied.at(-1) === 'es' && notified === 1);
  const failing = memoryStore();
  failing.setItem = async () => { throw new Error('disk full'); };
  const d = make(failing, 'en_US');
  await d.c.start();
  const before = d.applied.length;
  const refused = await d.c.choose('es').then(() => false, () => true);
  check('a failed save throws and changes nothing (no language applied, the choice unchanged)', refused && d.applied.length === before && d.c.choice() === 'system' && d.c.language() === 'en');
  const slow = memoryStore();
  await LS.saveLanguageChoice(slow, 'en');
  const realGet = slow.getItem;
  let release;
  slow.getItem = (k) => new Promise((resolve) => { release = () => resolve(realGet(k)); });
  const e = make(slow, 'en_US');
  const pending = e.c.start();
  await e.c.choose('es');
  release();
  await pending;
  check('a choice made while the stored one is still being read wins over the late read', e.c.choice() === 'es' && e.c.language() === 'es');
}
{
  const app = read('App.tsx');
  const settings = read('src/screens/SettingsScreen.tsx');
  check('the app starts the controller during its first render (React.useState initializer)', app.includes('React.useState(() => appLanguage().start());'));
  check('Settings offers System / English / Español from LANGUAGE_CHOICES through the controller, and says when a save failed',
    settings.includes('<LanguageSection />') && settings.includes('LANGUAGE_CHOICES.map((c) => {') && settings.includes("controller.choose(next).catch((e: unknown) => setFailed(e instanceof Error ? e.message || e.name : String(e)));") &&
      settings.includes("t('settings.language.saveFailed')"));
  // Pass p22b: the device showed the failure sentence with no way to read its
  // cause; the store's error is now shown under it as a technical line.
  check('…and under the failure sentence, the store\'s own error as a technical line',
    /\{t\('settings\.language\.saveFailed'\)\}<\/Text>\s*<TechnicalDetail text=\{failed\} \/>/.test(settings) && settings.includes('const [failed, setFailed] = useState<string | null>(null);'));
  // Phase 22 polish (the guardian share-text residual): texts prepared for
  // someone else stay in English and name the English screens; the Language
  // section says so instead of translating them (the reader's language is
  // not the sender's).
  const recoverySrc = read('src/wallet/recovery.ts');
  const multisigSrc = read('src/wallet/multisig.ts');
  const sharedNoteShown = (src) =>
    /<Text style=\{\[styles\.hint, \{ color: theme\.textMuted \}\]\}>\{t\('settings\.language\.amounts'\)\}<\/Text>\s*<Text style=\{\[styles\.hint, \{ color: theme\.textMuted \}\]\}>\{t\('settings\.language\.shared'\)\}<\/Text>/.test(src);
  check('Settings → Language says texts for someone else stay in English and name English screens (exact), after the amounts note',
    en['settings.language.shared'] === 'Texts the wallet prepares for someone else to read, such as a recovery request for your guardians or a multisig signing request, stay in English in every language, and the screens they point to are named in English (for example Settings → Guardians (social recovery)).' &&
      typeof es['settings.language.shared'] === 'string' && es['settings.language.shared'].includes('Settings → Guardians (social recovery)') && sharedNoteShown(settings));
  // Phase 23 item 8 (the third pass): multisig.ts now builds the Multisig
  // screen's sentences through t(), so the import alone no longer tells; the
  // share texts and what they carry (the export record's text, the request's
  // share text, the shape label and display name, the call descriptions
  // stored in each operation's summary) are checked to build no text through
  // the accessor, and to come out in English with Spanish active (below).
  check('…and that is true: the guardian and multisig share texts are built without the accessor, and the guardian one names the English path',
    !/from '\.\.\/i18n|from '\.\.\/i18n\/index/.test(recoverySrc) && sharedTextsPlainFor(multisigSrc) &&
      recoverySrc.includes("'Shiba Wallet: Settings → Guardians (social recovery) → Approve a recovery (as a guardian), then paste '"));
  check('…mutant caught (polish): the shared-texts sentence dropped from the Language section',
    !sharedNoteShown(settings.replace("{t('settings.language.shared')}", '')));
}

// ---------------------------------------------------------------------------
console.log('check-i18n: mutants (each must be caught)');
// ---------------------------------------------------------------------------
const MUTANT_DIR = join(HERE, `.mutants-i18n-${process.pid}`);
mkdirSync(MUTANT_DIR, { recursive: true });
process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
let mutants = 0;
let mutantsCaught = 0;
/** Imports a copy of src/i18n/<file> with one replacement; its relative imports point at the real modules. */
async function mutant(file, from, to) {
  const src = read(`src/i18n/${file}`);
  if (!src.includes(from)) throw new Error(`mutant anchor missing in ${file}: ${from}`);
  let text = src.replace(from, to);
  const i18nDir = pathToFileURL(join(SRC, 'i18n')).href;
  const srcDir = pathToFileURL(SRC).href;
  text = text.replace(/from '\.\/([^']+)'/g, (_, p) => `from '${i18nDir}/${p}'`).replace(/from '\.\.\/([^']+)'/g, (_, p) => `from '${srcDir}/${p}'`);
  mutants += 1;
  const out = join(MUTANT_DIR, `m${mutants}-${file}`);
  writeFileSync(out, text);
  return import(pathToFileURL(out).href);
}
function caught(name, wasCaught) {
  if (wasCaught) mutantsCaught += 1;
  check(`mutant caught: ${name}`, wasCaught);
}
{
  const m = await mutant('index.ts', "return fill(typeof own === 'string' ? own : (tables.en[id] ?? en[id]), params);", 'return fill(typeof own === \'string\' ? own : id, params);');
  caught('no English fallback (a missing Spanish entry shows its id)', m.translateFrom({ en, es: {} }, 'es', 'inbox.empty') !== en['inbox.empty']);
}
{
  const m = await mutant('index.ts', '  if (!m || (!m[1] && !m[3])) return text;', '  if (!m || true) return text;');
  caught('decorated labels no longer translated ("Send ↗" stays English)', m.localizeIn('es', 'Send ↗') !== 'Enviar ↗');
}
{
  const m = await mutant('index.ts', "  const own = tables[language][id];", "  const own = tables.es[id];");
  caught('the language ignored (Spanish shown whatever the language)', m.translateFrom({ en, es }, 'en', 'inbox.empty') !== en['inbox.empty']);
}
{
  const m = await mutant('language-store.ts', '    return LANGUAGE_CHOICES.includes(record.language as LanguageChoice) ? (record.language as LanguageChoice) : \'system\';', "    return record.language as LanguageChoice;");
  caught('the stored choice accepted whatever language it names', m.parseLanguageChoice('{"v":1,"language":"fr"}') !== 'system');
}
{
  const m = await mutant('app-language.ts', '      await saveLanguageChoice(deps.store, choice);\n      chosenThisLaunch = true;\n      set(choice);', '      chosenThisLaunch = true;\n      set(choice);\n      await saveLanguageChoice(deps.store, choice);');
  const failing = memoryStore();
  failing.setItem = async () => { throw new Error('disk full'); };
  const applied = [];
  const c = m.createLanguageController({ store: failing, deviceTag: () => 'en', apply: (l) => applied.push(l) });
  await c.start();
  await c.choose('es').catch(() => {});
  caught('applied before the save (a failed save would still switch the language)', c.language() === 'es');
}
{
  const m = await mutant('format.ts', "  if (language === 'en') return timestampLabel(entry, nowMs);", "  if (language === 'xx') return timestampLabel(entry, nowMs);");
  const now = Date.UTC(2026, 9, 19, 12);
  const old = { timestamp: Math.floor(now / 1000) - 86_400 * 3, confirmed: true };
  caught('English Activity times no longer history.ts timestampLabel (a date three days back)', m.localTimestampLabel(old, now, 'en', false) !== timestampLabel(old, now));
}
{
  const m = await mutant('readiness-text.ts', "  protected: 'readiness.blockers.protected',\n  unprotected: 'readiness.blockers.unprotected',", "  protected: 'readiness.blockers.unprotected',\n  unprotected: 'readiness.blockers.protected',");
  const f = R.featureReadiness('eoa-send');
  caught('the phrase-protection clauses swapped in the readiness reasons', m.readinessReasonText(f, 'protected') !== R.readinessDisplayReason(f, 'protected'));
}
{
  const m = await mutant('banner.ts', "  if (custom) return t('banner.testnet.custom', { network: custom[1], symbol: custom[2] });", "  if (custom) return t('banner.testnet', { network: custom[1] });");
  const custom = 'TESTNET — Linea Sepolia test mode is on (a network you added). Amounts are test ETH, not real funds.';
  caught('a network the user added banner-ed like a built-in one (its words lost)', m.testnetBannerText(custom) !== custom);
}
// Phase 24 item 4 (the iOS second pass): "System" on iOS (finding 1), the
// article before a network name (finding 5), the iOS forms of the reminder
// notes (finding 4).
{
  const DL = await import('../src/i18n/device-locale.ts');
  const AR = await import('../src/i18n/article.ts');
  const pick = (o) => DL.pickDeviceLocaleTag({ platform: 'ios', nativeLocaleIdentifier: undefined, appleLanguages: undefined, intlLocale: undefined, ...o });
  check('iOS: the first AppleLanguages entry decides, ahead of Intl (which follows the app bundle\'s own languages: English only)',
    pick({ appleLanguages: ['es-ES', 'en-US'], intlLocale: 'en_US' }) === 'es-ES' &&
      I.resolveLanguage('system', pick({ appleLanguages: ['es-ES', 'en-US'], intlLocale: 'en_US' })) === 'es' &&
      I.resolveLanguage('system', pick({ appleLanguages: ['en-GB', 'es-ES'], intlLocale: 'en_US' })) === 'en');
  check('iOS: a missing, empty or malformed AppleLanguages falls back to Intl, then to null',
    pick({ appleLanguages: undefined, intlLocale: 'es_MX' }) === 'es_MX' && pick({ appleLanguages: [], intlLocale: 'en' }) === 'en' &&
      pick({ appleLanguages: 'es', intlLocale: 'en' }) === 'en' && pick({ appleLanguages: [42, 'es'], intlLocale: 'en' }) === 'en' &&
      pick({ appleLanguages: [''], intlLocale: '' }) === null);
  check('Android: I18nManager\'s localeIdentifier first; AppleLanguages never used off iOS',
    DL.pickDeviceLocaleTag({ platform: 'android', nativeLocaleIdentifier: 'es_ES', appleLanguages: ['en'], intlLocale: 'en' }) === 'es_ES' &&
      DL.pickDeviceLocaleTag({ platform: 'android', nativeLocaleIdentifier: undefined, appleLanguages: ['es'], intlLocale: 'en-US' }) === 'en-US');
  const dl = read('src/i18n/device-locale.ts');
  check('deviceLocaleTag reads Settings.get(\'AppleLanguages\') only on iOS (on Android Settings is the warning fallback) and requires react-native lazily',
    /if \(rn && sources\.platform === 'ios'\) sources\.appleLanguages = rn\.Settings\.get\('AppleLanguages'\);/.test(dl) &&
      dl.includes("rn = require('react-native') as typeof import('react-native');") && !/^import .*from 'react-native'/m.test(dl) &&
      dl.includes('return pickDeviceLocaleTag(sources);'));
  check('the article: "an" before a, e, i, o (Ethereum, Arbitrum Sepolia, OP Sepolia), "a" otherwise (Bitcoin, Dogecoin, Solana, Base Sepolia, Hoodi, Uniswap)',
    ['Ethereum', 'Ethereum Sepolia', 'Arbitrum Sepolia', 'OP Sepolia', ' ethereum', 'Imaginary'].every((w) => AR.englishIndefiniteArticle(w) === 'an') &&
      ['Bitcoin', 'Dogecoin', 'Solana', 'Base Sepolia', 'Hoodi', 'Uniswap', ''].every((w) => AR.englishIndefiniteArticle(w) === 'a'));
  const sendSrc = read('src/screens/SendScreen.tsx');
  const contactsSrc = read('src/screens/ContactsScreen.tsx');
  check('the Send scanner sentence: "an Ethereum address", "a Bitcoin address"; in Spanish one sentence for both; the Send and Contacts screens use the helper and no "camera at a ${" literal is left',
    AR.sendScanRationale('Ethereum') === 'Point the camera at an Ethereum address or payment-request QR code. The camera is only used to read the code.' &&
      AR.sendScanRationale('Bitcoin') === 'Point the camera at a Bitcoin address or payment-request QR code. The camera is only used to read the code.' &&
      I.translateFrom({ en, es }, 'es', 'send.scan.rationaleAn', { network: 'Ethereum' }) === I.translateFrom({ en, es }, 'es', 'send.scan.rationale', { network: 'Ethereum' }) &&
      sendSrc.includes("rationale={sendScanRationale(token || nftMode ? 'Ethereum' : account.name)}") && !sendSrc.includes("t('send.scan.rationale'") &&
      // Slice p29-Q: the Contacts sentence moved from the screen's template into article.ts contactScanRationale (through
      // the table); the anchor is the call, and its English is the sentence the template built, with the same article.
      contactsSrc.includes("rationale={contactScanRationale(addNetwork?.network.label ?? '')}") &&
      AR.contactScanRationale('Ethereum Sepolia') === 'Point the camera at an Ethereum Sepolia address QR code. The camera is only used to read the code.' &&
      AR.contactScanRationale('Base Sepolia') === 'Point the camera at a Base Sepolia address QR code. The camera is only used to read the code.' &&
      !/camera at a \$\{/.test(sendSrc + contactsSrc));
  check('the reminder notes per platform: iOS gets the iOS forms (no "Android", no "force stop"), every other platform the Android ones unchanged; both screens pick by Platform.OS',
    inbox.inboxScheduledNote('ios') === en['inbox.scheduledNoteIos'] && inbox.inboxScheduledNote('android') === en['inbox.scheduledNote'] &&
      notif.notificationsLimitsNote('ios') === en['settings.notifications.limitsIos'] && notif.notificationsLimitsNote('android') === en['settings.notifications.limits'] &&
      !/Android|force stop/.test(en['inbox.scheduledNoteIos'] + en['settings.notifications.limitsIos']) &&
      read('src/screens/InboxScreen.tsx').includes('{localize(inboxScheduledNote(Platform.OS))}') &&
      read('src/components/NotificationScheduler.tsx').includes('{localize(notificationsLimitsNote(Platform.OS))}') &&
      I.localizeIn('es', inbox.INBOX_SCHEDULED_NOTE_IOS) === es['inbox.scheduledNoteIos'] && I.localizeIn('es', notif.NOTIFICATIONS_LIMITS_NOTE_IOS) === es['settings.notifications.limitsIos']);
  check('the inbox intro and empty line name what is listed and send the rest to Activity (exact)',
    en['inbox.intro'] === inbox.INBOX_INTRO && inbox.INBOX_INTRO.includes("A transaction sent from the wallet's own screens, such as Send, is not listed here; Activity lists it.") &&
      !/reminders, alerts and sent transactions/.test(inbox.INBOX_INTRO + inbox.INBOX_EMPTY));
  const m1 = await mutant('device-locale.ts', "  if (sources.platform === 'ios' && Array.isArray(sources.appleLanguages) && nonEmpty(sources.appleLanguages[0])) {", "  if (false && Array.isArray(sources.appleLanguages)) {");
  caught('iOS "System" back on Intl alone (the Simulator in Spanish reads English)', m1.pickDeviceLocaleTag({ platform: 'ios', appleLanguages: ['es-ES'], intlLocale: 'en_US' }) !== 'es-ES');
  const m2 = await mutant('article.ts', "  return /^[aeio]/i.test(word.trim()) ? 'an' : 'a';", "  return 'a';");
  caught('the article always "a" ("a Ethereum address")', !m2.sendScanRationale('Ethereum').startsWith('Point the camera at an Ethereum'));
}
// Phase 24, the Solana-pass fix slice: the Solana devnet banner (finding 2), the Solana token-fee line (finding 3),
// the Solana devnet readiness line (finding 4), the inbox notes and hints (the dfb5eba leftover) and the two Max
// sentences for a lowering the fee did not cause (the iOS pass, finding 11).
{
  const SEND = await import('../src/wallet/send.ts');
  const BANNER = await import('../src/i18n/banner.ts');
  check('the Solana devnet banner (exact, both languages): its own sentence, test SOL and devnet tokens, not the Ethereum one',
    en['banner.solanaDevnet'] === 'TESTNET — Solana devnet is on. Amounts are test SOL and devnet tokens, not real funds.' &&
      BANNER.solanaDevnetBannerText() === en['banner.solanaDevnet'] &&
      I.translateFrom({ en, es }, 'es', 'banner.solanaDevnet') === es['banner.solanaDevnet'] && /devnet de Solana/.test(es['banner.solanaDevnet']));
  // Pass p24-recheck finding 6: the line said "(test SOL on devnet)" under mainnet rows too. Two forms now, chosen by
  // the network the listed tokens belong to. The id is a "new" entry (SOLANA_FIX_NEW), so its rewording is checked
  // here, not through the fixture's "changed" record (fixtureProblems allows "changed" only for migrated entries).
  const homeFeeLine = "{tokensHere.length > 0 ? (\n              <Text style={[styles.manageTokens, { color: theme.textMuted }]}>\n                {t(network === SOLANA_DEVNET_ROW_CAIP2 ? 'home.solanaTokens.feeDevnet' : 'home.solanaTokens.fee')}\n              </Text>";
  const feeTextsOk = (e, s) =>
    e['home.solanaTokens.fee'] === 'The network fee for a Solana token send is paid in SOL, not in the token.' &&
    e['home.solanaTokens.feeDevnet'] === 'The network fee for a Solana token send is paid in test SOL, not in the token.' &&
    s['home.solanaTokens.fee'] === 'La comisión de red de un envío de tokens de Solana se paga en SOL, no en el token.' &&
    s['home.solanaTokens.feeDevnet'] === 'La comisión de red de un envío de tokens de Solana se paga en SOL de prueba, no en el token.' &&
    !/devnet/.test(e['home.solanaTokens.fee'] + s['home.solanaTokens.fee']);
  check('Home: the Solana token-fee line (exact, two forms) is drawn under the Solana tokens, only when some are listed, through the table: test SOL on devnet, SOL otherwise, never "(test SOL on devnet)"',
    feeTextsOk(en, es) && read('src/screens/HomeScreen.tsx').includes(homeFeeLine));
  check('…mutant caught: the screen choosing the devnet form unconditionally',
    !read('src/screens/HomeScreen.tsx').replace("network === SOLANA_DEVNET_ROW_CAIP2 ? 'home.solanaTokens.feeDevnet' : 'home.solanaTokens.fee'", "'home.solanaTokens.feeDevnet'").includes(homeFeeLine));
  check('…mutant caught: the old one-sentence form restored for both languages (it named devnet under mainnet rows)',
    !feeTextsOk({ ...en, 'home.solanaTokens.fee': 'The network fee for a Solana token send is paid in SOL (test SOL on devnet), not in the token.' }, es) &&
      !feeTextsOk(en, { ...es, 'home.solanaTokens.fee': 'La comisión de red de un envío de tokens de Solana se paga en SOL (SOL de prueba en devnet), no en el token.' }));
  const spl = R.FEATURE_READINESS.find((f) => f.id === 'spl-tokens');
  check('readiness: the spl-tokens row gets the Solana devnet line (exact; it names the “Use Solana devnet” switch), no other row does, and the Settings hint below the list adds it after the shared hint',
    en['readiness.solanaDevnet'] === 'Solana token sends work on Solana devnet, which the “Use Solana devnet” switch under Settings → Developer turns on, separately from the Ethereum test network.' &&
      RT.readinessRowNoteText(spl) === en['readiness.solanaDevnet'] && R.FEATURE_READINESS.filter((f) => RT.readinessRowNoteText(f) !== null).length === 1 &&
      // Phase 28 item 5: the switch's label is in the table now, so the Spanish line quotes its Spanish label.
      es['readiness.solanaDevnet'].includes(`“${es['settings.solanaDevnet.label']}”`) && es['settings.solanaDevnet.label'] === 'Usar Solana devnet' &&
      read('src/screens/SettingsScreen.tsx').includes('{readinessHintText()} {readinessSolanaDevnetText()}') &&
      read('src/screens/SettingsScreen.tsx').includes('{readinessRowNoteText(feature) !== null ? ('));
  const homeSrc = read('src/screens/HomeScreen.tsx');
  const settingsSrc = read('src/screens/SettingsScreen.tsx');
  check('the inbox notes and both inbox link hints name what the inbox lists and never "sent transactions" (exact; the screens pass the new English)',
    en['inbox.pinNote'] === inbox.INBOX_PIN_NOTE && en['inbox.passphraseNote'] === inbox.INBOX_PASSPHRASE_NOTE &&
      inbox.INBOX_PIN_NOTE.endsWith('such as the recurring-payment banner, price alerts, requests from connected apps that the wallet sent, and speed-ups and cancellations.') &&
      inbox.INBOX_PASSPHRASE_NOTE === inbox.INBOX_PIN_NOTE.replace('The app PIN is on', 'The app passphrase is on') &&
      en['settings.openInbox.hint'] === 'Lists what the wallet has told you: reminders, alerts, requests from connected apps that it sent, and speed-ups and cancellations' &&
      en['home.link.inbox.hint'] === 'Reminders, alerts, requests from connected apps that the wallet sent, speed-ups and cancellations' &&
      settingsSrc.includes(`accessibilityHint="${en['settings.openInbox.hint']}"`) && homeSrc.includes(`'${en['home.link.inbox.hint']}')`) &&
      !['inbox.pinNote', 'inbox.passphraseNote', 'settings.openInbox.hint', 'home.link.inbox.hint'].some((id) => /sent transactions|transacciones enviadas/.test(en[id] + es[id])));
  check('…mutant caught: the old inbox PIN note restored',
    fixtureProblems({ ...en, 'inbox.pinNote': FIXTURE.changed['inbox.pinNote'].before }, FIXTURE).length === 1);
  // Phase 29 item 1 (a): the worst-case sentence states the estimate, the margin
  // (its percentage a placeholder filled from aa.ts AA_GAS_ESTIMATE_MARGIN_PERCENT,
  // never a literal) and the product; the Spanish draft has the same placeholders.
  {
    const id = 'send.aa.worstCase';
    const ph = (x) => (x.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join();
    check('phase 29 item 1 (a): the worst-case sentence (exact English) states the estimate, the margin from a placeholder and the product; the Spanish draft has the same placeholders and no literal percentage',
      en[id] === FIXTURE.changed[id].en &&
        en[id] === 'Worst case at {gwei} gwei max fee × {gas} gas: the gas limits from the bundler’s estimate ({estimate} gas) plus a {percent}% margin ({margin} gas) in case the estimate moves slightly before signing. Nothing above this amount is ever signed. The margin is not part of the signed operation, so it is never charged.' &&
        ph(es[id]) === ph(en[id]) && ph(en[id]) === '{estimate},{gas},{gwei},{margin},{percent}' && !/\d\s?%/.test(en[id] + es[id]));
    check('…mutant caught: the old worst-case sentence restored', fixtureProblems({ ...en, [id]: FIXTURE.changed[id].before }, FIXTURE).length === 1);
  }
  const q = (reason) => ({ amount: 5n, maxAdjustment: { requested: 9n, ...(reason ? { reason } : {}) } });
  const wei = (v) => `${v} wei`;
  check('the Max sentences: "fee" and no reason keep the old sentence; "gas" and "balance" have their own, and neither says the network fee rose',
    SEND.maxAdjustmentSentence(q(null), wei) === 'The amount was lowered from 9 wei to 5 wei because the network fee rose after you tapped Max. The amount plus the worst-case fee now equals your balance.' &&
      SEND.maxAdjustmentSentence(q('fee'), wei) === SEND.maxAdjustmentSentence(q(null), wei) &&
      SEND.maxAdjustmentSentence(q('gas'), wei) === 'The amount was lowered from 9 wei to 5 wei because the gas needed for this transfer is more than was reserved when you tapped Max; the fee per unit of gas did not rise. The amount plus the worst-case fee now equals your balance.' &&
      SEND.maxAdjustmentSentence(q('balance'), wei) === 'The amount was lowered from 9 wei to 5 wei because the balance is lower than when you tapped Max; the network fee did not rise. The amount plus the worst-case fee now equals your balance.' &&
      !/network fee rose/.test(SEND.maxAdjustmentSentence(q('gas'), wei) + SEND.maxAdjustmentSentence(q('balance'), wei)) &&
      I.translateFrom({ en, es }, 'es', 'send.maxAdjustmentGas', { requested: '9', amount: '5' }).startsWith('El importe se redujo de 9 a 5 porque el gas'));
  // The smart-account trim slice: the same three reasons for the smart account (aa.ts aaMaxAdjustmentSentence).
  const AA = await import('../src/wallet/aa.ts');
  check('the smart-account Max sentences: "fee" and no reason keep the old sentence; "gas" and "balance" have their own, about "your smart account", and neither says the network fee rose',
    AA.aaMaxAdjustmentSentence(q(null), wei) === "The amount was lowered from 9 wei to 5 wei because the network fee rose after you tapped Max. The amount plus the worst-case fee now fits the smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee." &&
      AA.aaMaxAdjustmentSentence(q('fee'), wei) === AA.aaMaxAdjustmentSentence(q(null), wei) &&
      AA.aaMaxAdjustmentSentence(q('gas'), wei) === "The amount was lowered from 9 wei to 5 wei because the gas needed for this transfer from your smart account is more than was reserved when you tapped Max; the fee per unit of gas did not rise. The amount plus the worst-case fee now fits your smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee." &&
      AA.aaMaxAdjustmentSentence(q('balance'), wei) === "The amount was lowered from 9 wei to 5 wei because your smart account's balance is lower than when you tapped Max; the network fee did not rise. The amount plus the worst-case fee now fits your smart account's balance; its EntryPoint deposit, if any, is left as a reserve for the fee." &&
      !/network fee rose/.test(AA.aaMaxAdjustmentSentence(q('gas'), wei) + AA.aaMaxAdjustmentSentence(q('balance'), wei)) &&
      I.translateFrom({ en, es }, 'es', 'aa.maxAdjustmentGas', { requested: '9', amount: '5' }).startsWith('El importe se redujo de 9 a 5 porque el gas que necesita esta transferencia desde tu cuenta inteligente') &&
      I.translateFrom({ en, es }, 'es', 'aa.maxAdjustmentBalance', { requested: '9', amount: '5' }).startsWith('El importe se redujo de 9 a 5 porque el saldo de tu cuenta inteligente'));
  check('…the "gas" and "balance" forms differ from the old sentence (a sentence that ignored the reason would give the old one for both)',
    AA.aaMaxAdjustmentSentence(q('gas'), wei) !== AA.aaMaxAdjustmentSentence(q(null), wei) && AA.aaMaxAdjustmentSentence(q('balance'), wei) !== AA.aaMaxAdjustmentSentence(q(null), wei));
}
// Pass p24-unblock fixes: the Solana token Send link names its network (finding 5) and the Solana Activity rows say
// what a token transfer moved, and to or from whom (finding 2). Exact English and Spanish; same placeholders.
{
  const A11Y = await import('../src/a11y.ts');
  const WANT_EN = {
    'home.solanaToken.send': 'Send {symbol} on {network}',
    'home.solanaToken.send.hint': 'Sends {symbol} on {network}',
    'activity.solana.sent': 'Sent {amount} {asset} to {to}',
    'activity.solana.sentUnnamed': 'Sent {amount} {asset}; the transaction does not name one recipient',
    'activity.solana.received': 'Received {amount} {asset} from {from}',
    'activity.solana.receivedUnnamed': 'Received {amount} {asset}; the transaction does not name one sender',
    'activity.solana.unknownToken': 'of the token with mint {mint}',
    'activity.solana.nativeOut': 'In the same transaction, {amount} {symbol} also left this account besides the network fee (a token transfer can pay rent for the recipient’s new token account)',
    'activity.solana.nativeIn': 'In the same transaction, {amount} {symbol} also arrived in this account',
  };
  const WANT_ES = {
    'home.solanaToken.send': 'Enviar {symbol} en {network}',
    'home.solanaToken.send.hint': 'Envía {symbol} en {network}',
    'activity.solana.sent': 'Enviaste {amount} {asset} a {to}',
    'activity.solana.sentUnnamed': 'Enviaste {amount} {asset}; la transacción no indica un único destinatario',
    'activity.solana.received': 'Recibiste {amount} {asset} de {from}',
    'activity.solana.receivedUnnamed': 'Recibiste {amount} {asset}; la transacción no indica un único remitente',
    'activity.solana.unknownToken': 'del token con mint {mint}',
    'activity.solana.nativeOut': 'En la misma transacción también salieron {amount} {symbol} de esta cuenta, además de la comisión de red (una transferencia de tokens puede pagar el alquiler de la nueva cuenta de token del destinatario)',
    'activity.solana.nativeIn': 'En la misma transacción también llegaron {amount} {symbol} a esta cuenta',
  };
  const tablesOk = (e, sp) => UNBLOCK_FIX_NEW.every((id) => e[id] === WANT_EN[id] && sp[id] === WANT_ES[id] && placeholders(e[id]).join() === placeholders(sp[id]).join());
  check('p24-unblock: the nine new lines, English and Spanish (exact), each with the same placeholders in both', tablesOk(en, es));
  check('p24-unblock: the Solana token Send link and its hint name the network (exact, both languages)',
    A11Y.solanaTokenSendLinkText('USDC', 'Solana devnet') === 'Send USDC on Solana devnet' &&
      A11Y.solanaTokenSendLinkHint('EURC', 'Solana devnet') === 'Sends EURC on Solana devnet' &&
      I.translateFrom({ en, es }, 'es', 'home.solanaToken.send', { symbol: 'USDC', network: 'Solana devnet' }) === 'Enviar USDC en Solana devnet');
  caughtP('p24-unblock: an Activity sentence changed by one character', !tablesOk({ ...en, 'activity.solana.sent': 'Sent {amount} {asset} to {to}.' }, es));
  caughtP('p24-unblock: a Spanish Activity sentence that dropped its placeholder', !tablesOk(en, { ...es, 'activity.solana.received': 'Recibiste {amount} {asset}' }));
}
{
  // Pass p24-solfix2 finding A: the row's spoken fee, and the native Solana
  // rows' sentences (finding E), which reuse activity.solana.sent / received
  // with the network's coin as the asset.
  const A11Y = await import('../src/a11y.ts');
  const feeOk = (e, sp) => e['activity.row.feeHidden'] === 'fee hidden' && sp['activity.row.feeHidden'] === 'comisión oculta';
  check('p24-solfix2: the new "fee hidden" line, English and Spanish (exact); the spoken fee in Spanish uses the existing "comisión"', feeOk(en, es) &&
    (() => {
      I.setActiveLanguage('es');
      try {
        return A11Y.activityRowSpokenFee({ fee: '0.000005', symbol: 'SOL de prueba', hidden: false }) === 'comisión 0.000005 SOL de prueba' &&
          A11Y.activityRowSpokenFee({ fee: '0.000005', symbol: 'x', hidden: true }) === 'comisión oculta';
      } finally {
        I.setActiveLanguage('en');
      }
    })());
  caughtP('p24-solfix2: the "fee hidden" line changed by one character', !feeOk({ ...en, 'activity.row.feeHidden': 'fee hidden.' }, es));
  check('p24-solfix2 finding E: a native row\'s sentence is the token sentence with the network\'s coin (exact)',
    I.t('activity.solana.received', { amount: '0.05', asset: 'test SOL', from: '6TgS…455t' }) === 'Received 0.05 test SOL from 6TgS…455t');
}
// ---------------------------------------------------------------------------
console.log('check-i18n: phase 29 item 5, slice p29-K — the Spanish sweep');
// ---------------------------------------------------------------------------
// The user-facing texts of screens and components that did not go through the accessor at c6e0446, recorded from
// that commit in the fixture (base "c6e0446"): their English is proven byte for byte by the fixture checks above
// (literals whole, templates by their static parts), each has a Spanish draft keeping the placeholders, all of them
// sit in one delimited block at the end of each table, and none of the new wording names a nonce or a lane. The
// entries whose English a screen shows from an exported constant of a wallet module (P29K_CONSTANT_SOURCES) must
// still equal that constant, so a later change to the constant cannot leave a stale entry behind.
let P29K_MUTANTS = 0;
let P29K_CAUGHT = 0;
function caughtK(name, wasCaught) {
  P29K_MUTANTS += 1;
  if (wasCaught) P29K_CAUGHT += 1;
  check(`mutant caught (slice p29-K): ${name}`, wasCaught);
}
{
  const P29K = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === 'c6e0446').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => P29K.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (String(x).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id].trim() !== '' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  check(`slice p29-K: ${P29K.length} ids recorded from c6e0446 (${kinds[0]} literals, ${kinds[1]} templates, no composites), each with a Spanish draft that differs from the English and keeps its placeholders`,
    P29K.length === P29K_COUNT && kinds.join() === P29K_KINDS && P29K.every((id) => draftOk(en, es, id)), P29K.filter((id) => !draftOk(en, es, id)).join(', '));
  check('slice p29-K: none of them is listed as new or as changed (each English is the text the app showed at c6e0446)',
    !P29K.some((id) => FIXTURE.new.includes(id) || id in (FIXTURE.changed ?? {})));
  // Six entries carry "nonce" in English because the app said so before the slice (the regular transactions'
  // speed-up and cancel texts and Solana's no-replacement sentence); their English is kept byte for byte and the
  // Spanish keeps the same technical word. Every other p29-K entry names neither a nonce nor a lane.
  const NONCE_BEFORE = ['pending.cancel.hint', 'pending.solana.cannotReplace', 'pending.replace.cancelExplainer', 'pending.replace.speedUpExplainer', 'pending.nonceUsed', 'pending.replace.replaces'];
  const laneIds = (e, sp) => P29K.filter((id) => /\bnonce|\blane|\bcarril/i.test(`${e[id]} ${sp[id]}`));
  const laneOk = (e, sp) => laneIds(e, sp).sort().join() === [...NONCE_BEFORE].sort().join();
  check('slice p29-K: no entry names a nonce or a lane, except the six whose English said "nonce" at c6e0446',
    laneOk(en, es) && NONCE_BEFORE.every((id) => /\bnonce/.test(FIXTURE.literal[id]?.en ?? FIXTURE.template[id]?.en ?? '')), laneIds(en, es).join(', '));
  const constantsOk = (table) => P29K_CONSTANT_SOURCES.every(([id]) => P29K.includes(id) && typeof P29K_CONSTANTS[id] === 'string' && P29K_CONSTANTS[id] === table[id]);
  check(`slice p29-K: the ${P29K_CONSTANT_SOURCES.length} entries shown from an exported wallet constant equal that constant`, constantsOk(en));
  const enSrcK = read('src/i18n/en.ts');
  const esSrcK = read('src/i18n/es.ts');
  const blockK = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN slice p29-K');
    const e = src.lastIndexOf('// ---- END slice p29-K ----');
    return b > 0 && e > b && P29K.every((id) => { const at = src.indexOf(`  '${id}':`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('slice p29-K: all of them in one delimited block at the end of each table', blockK(enSrcK) && blockK(esSrcK));
  // In Spanish, a sample of the migrated lines reads in Spanish through the accessor (t, tx and localize).
  const spanishK = (() => {
    I.setActiveLanguage('es');
    try {
      return I.tx('Manage accounts') === 'Gestionar cuentas' && I.t('splTokens.title', { network: 'Solana devnet' }) === 'Tokens de Solana · Solana devnet' &&
        I.localize('Reload') === 'Recargar' && I.t('connections.session.account', { account: 'Account 1' }) === 'Cuenta: Account 1';
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-K: in Spanish the accessor gives the drafts (a literal by its English, a template by its id, a Button-style localize)', spanishK);
  // Mutants.
  const someLiteral = P29K.find((id) => FIXTURE.literal[id]);
  const someTemplate = P29K.find((id) => FIXTURE.template[id]);
  caughtK('a p29-K English entry changed by one character', fixtureProblems({ ...en, [someLiteral]: `${en[someLiteral]}.` }, FIXTURE).length === 1);
  const fixtureBadOld = { ...FIXTURE, template: { ...FIXTURE.template, [someTemplate]: { ...FIXTURE.template[someTemplate], old: FIXTURE.template[someTemplate].old.map((x) => `${x}Z`) } } };
  caughtK('a p29-K template recorded with static parts the old source did not have', fixtureProblems(en, fixtureBadOld).length === 1 && /static parts/.test(fixtureProblems(en, fixtureBadOld)[0]));
  const esMissingK = { ...es };
  delete esMissingK[someLiteral];
  caughtK('a p29-K Spanish draft missing', !P29K.every((id) => draftOk(en, esMissingK, id)));
  caughtK('a p29-K Spanish draft left as the English text', !P29K.every((id) => draftOk(en, { ...es, [someLiteral]: en[someLiteral] }, id)));
  caughtK('a p29-K Spanish template that dropped its placeholder', !P29K.every((id) => draftOk(en, { ...es, [someTemplate]: es[someTemplate].replace(/\{[A-Za-z][A-Za-z0-9]*\}/, '') }, id)));
  caughtK('a loose entry after the p29-K block', !blockK(enSrcK.replace('  // ---- END slice p29-K ----\n', "  // ---- END slice p29-K ----\n  'x.loose': 'Loose',\n")));
  caughtK('a p29-K id taken out of the block', !blockK(esSrcK.replace(`  '${someLiteral}':`, `  '${someLiteral}X':`)));
  caughtK('an exported wallet constant changed while its entry stayed', !constantsOk({ ...en, [P29K_CONSTANT_SOURCES[0][0]]: `${en[P29K_CONSTANT_SOURCES[0][0]]} ` }));
  caughtK('a p29-K Spanish line that names a lane', !laneOk(en, { ...es, [someLiteral]: `${es[someLiteral]} (carril 2)` }));
}
check(`slice p29-K: at least five mutants of its own, all caught (${P29K_CAUGHT} of ${P29K_MUTANTS})`, P29K_MUTANTS >= 5 && P29K_CAUGHT === P29K_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: phase 29 item 5, slice p29-L — the Spanish sweep, second part');
// ---------------------------------------------------------------------------
// The user-facing texts of the screens and components that slice p29-K left (the WalletConnect approval sheet, the
// approvals, swap, session, multisig, staking and payment-request views, the smart-account upgrade, passkey, off-line
// signing and proof screens, and the recovery family), recorded from 44c7e43 in the fixture (base "44c7e43"). The
// same guarantees as for p29-K: their English is proven byte for byte by the fixture checks above, each has a Spanish
// draft keeping the placeholders, all of them sit in one delimited block at the end of each table (after p29-K's),
// and the entries whose English a screen shows from an exported constant of a wallet module (P29L_CONSTANT_SOURCES)
// still equal that constant.
let P29L_MUTANTS = 0;
let P29L_CAUGHT = 0;
function caughtL(name, wasCaught) {
  P29L_MUTANTS += 1;
  if (wasCaught) P29L_CAUGHT += 1;
  check(`mutant caught (slice p29-L): ${name}`, wasCaught);
}
{
  const P29L = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '44c7e43').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => P29L.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (String(x).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id].trim() !== '' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  check(`slice p29-L: ${P29L.length} ids recorded from 44c7e43 (${kinds[0]} literals, ${kinds[1]} templates, no composites), each with a Spanish draft that differs from the English and keeps its placeholders`,
    P29L.length === P29L_COUNT && kinds.join() === P29L_KINDS && P29L.every((id) => draftOk(en, es, id)), P29L.filter((id) => !draftOk(en, es, id)).join(', '));
  check('slice p29-L: none of them is listed as new or as changed (each English is the text the app showed at 44c7e43)',
    !P29L.some((id) => FIXTURE.new.includes(id) || id in (FIXTURE.changed ?? {})));
  const constantsOk = (table) => P29L_CONSTANT_SOURCES.every(([id]) => P29L.includes(id) && typeof P29L_CONSTANTS[id] === 'string' && P29L_CONSTANTS[id] === table[id]);
  check(`slice p29-L: the ${P29L_CONSTANT_SOURCES.length} entries shown from an exported wallet constant equal that constant`, constantsOk(en));
  const enSrcL = read('src/i18n/en.ts');
  const esSrcL = read('src/i18n/es.ts');
  const blockL = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN slice p29-L');
    const e = src.lastIndexOf('// ---- END slice p29-L ----');
    return b > 0 && e > b && b > src.lastIndexOf('// ---- END slice p29-K ----') &&
      P29L.every((id) => { const at = src.indexOf(`  '${id}':`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('slice p29-L: all of them in one delimited block at the end of each table, after the p29-K block', blockL(enSrcL) && blockL(esSrcL));
  // In Spanish, a sample of the migrated lines reads in Spanish through the accessor (t, tx and localize).
  const spanishL = (() => {
    I.setActiveLanguage('es');
    try {
      return I.tx('Approve connection') === 'Aprobar la conexión' && I.t('wc.perm.asks', { dapp: 'D', key: '0x1' }).startsWith('D pide que una clave de sesión') &&
        I.localize('Reject') === 'Rechazar';
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-L: in Spanish the accessor gives the drafts (a literal by its English, a template by its id, a Button-style localize)', spanishL);
  // Mutants.
  const someLiteral = P29L.find((id) => FIXTURE.literal[id]);
  const someTemplate = P29L.find((id) => FIXTURE.template[id]);
  caughtL('a p29-L English entry changed by one character', fixtureProblems({ ...en, [someLiteral]: `${en[someLiteral]}.` }, FIXTURE).length === 1);
  const fixtureBadOldL = { ...FIXTURE, template: { ...FIXTURE.template, [someTemplate]: { ...FIXTURE.template[someTemplate], old: FIXTURE.template[someTemplate].old.map((x) => `${x}Z`) } } };
  caughtL('a p29-L template recorded with static parts the old source did not have', fixtureProblems(en, fixtureBadOldL).length === 1 && /static parts/.test(fixtureProblems(en, fixtureBadOldL)[0]));
  const esMissingL = { ...es };
  delete esMissingL[someLiteral];
  caughtL('a p29-L Spanish draft missing', !P29L.every((id) => draftOk(en, esMissingL, id)));
  caughtL('a p29-L Spanish draft left as the English text', !P29L.every((id) => draftOk(en, { ...es, [someLiteral]: en[someLiteral] }, id)));
  caughtL('a p29-L Spanish template that dropped its placeholder', !P29L.every((id) => draftOk(en, { ...es, [someTemplate]: es[someTemplate].replace(/\{[A-Za-z][A-Za-z0-9]*\}/, '') }, id)));
  caughtL('a loose entry after the p29-L block', !blockL(enSrcL.replace('  // ---- END slice p29-L ----\n', "  // ---- END slice p29-L ----\n  'x.loose': 'Loose',\n")));
  caughtL('a p29-L id taken out of the block', !blockL(esSrcL.replace(`  '${someLiteral}':`, `  '${someLiteral}X':`)));
  caughtL('a p29-K block that ends after the p29-L block begins', !blockL(enSrcL.replace('  // ---- END slice p29-L ----\n', '  // ---- END slice p29-K ----\n  // ---- END slice p29-L ----\n')));
  caughtL('an exported wallet constant changed while its entry stayed', !constantsOk({ ...en, [P29L_CONSTANT_SOURCES[0][0]]: `${en[P29L_CONSTANT_SOURCES[0][0]]} ` }));
}
check(`slice p29-L: at least five mutants of its own, all caught (${P29L_CAUGHT} of ${P29L_MUTANTS})`, P29L_MUTANTS >= 5 && P29L_CAUGHT === P29L_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: phase 29 item 5, slice p29-M — the Spanish sweep, third part (the sentences built inside the wallet modules)');
// ---------------------------------------------------------------------------
// The sentences that wallet modules build and return, and that a screen only shows (the guardian and heir exposure
// warnings, the proposal and takeover status lines, the takeover check's coverage sentence and notes, the Approvals
// screen's notes, the passkey status, the subscription's permission-id line, the cold-signing part captions, the
// ownership-proof refusals, the price-alert rule and status lines, and the wallet's own two network-failure
// details), recorded from 2598fe4 in the fixture (base "2598fe4"). Their English is proven byte for byte by the
// fixture checks above (literals whole, templates by their static parts, composites assembled the old way) and,
// call by call, by scripts/fixtures/i18n-p29m-golden.json, recorded from the 2598fe4 modules and replayed here.
// The texts these modules store, share or notify stay English in every language: the fired price alert (the inbox
// stores it), the proof's shareable text and its verify note, the stale-price marker (the gains report exports
// it), the plain network-failure description, and everything wallet/recovery.ts builds (it does not import the
// accessor; its screen-only sentences moved to wallet/recovery-text.ts).
let P29M_MUTANTS = 0;
let P29M_CAUGHT = 0;
function caughtM(name, wasCaught) {
  P29M_MUTANTS += 1;
  if (wasCaught) P29M_CAUGHT += 1;
  check(`mutant caught (slice p29-M): ${name}`, wasCaught);
}
// The size of slice p29-M's block: the ids recorded from 2598fe4, and how many are literals, templates and composites.
const P29M_COUNT = 63;
const P29M_KINDS = '24,22,17';
// Existing entries the slice reuses (their English is unchanged and proven by their own records).
const P29M_REUSED = ['upgrade.statusUnknown', 'multisig.qr.partCaption', 'activity.time.minAgo', 'activity.time.hoursAgo', 'coldAa.requestCaption'];
const GOLDEN_M = JSON.parse(read('scripts/fixtures/i18n-p29m-golden.json'));
const P29M_MODULES = {
  'wallet/recovery.ts': M_REC, 'wallet/inheritance.ts': M_INH, 'wallet/approvals.ts': M_APR, 'wallet/subscriptions.ts': subsMod,
  'wallet/passkeys.ts': M_PK, 'wallet/cold-signing.ts': M_CS, 'wallet/cold-aa.ts': M_CA, 'wallet/proof.ts': M_PROOF, 'wallet/price-alerts.ts': M_PA,
};
// Golden cases whose text is the same in both languages: the stored fired-alert text, the status of a view without a
// state (it repeats the view's own text), and a single cold-signing caption (the screen translates it itself).
const sameInSpanishM = (c) => c.fn === 'firedAlertText' || (c.fn === 'takeoverStatusText' && c.args[0].state === null) ||
  ((c.fn === 'coldSignQrPartCaption' || c.fn === 'coldAaQrPartCaption') && c.args[c.args.length - 1] === 1);
{
  const P29M = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '2598fe4').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => P29M.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (String(x).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id].trim() !== '' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  check(`slice p29-M: ${P29M.length} ids recorded from 2598fe4 (${kinds[0]} literals, ${kinds[1]} templates, ${kinds[2]} composites), each with a Spanish draft that differs from the English and keeps its placeholders`,
    P29M.length === P29M_COUNT && kinds.join() === P29M_KINDS && P29M.every((id) => draftOk(en, es, id)), P29M.filter((id) => !draftOk(en, es, id)).join(', '));
  check('slice p29-M: none of them is listed as new or as changed (each English is the text the app showed at 2598fe4), and the reused entries are older records',
    !P29M.some((id) => FIXTURE.new.includes(id) || id in (FIXTURE.changed ?? {})) &&
      P29M_REUSED.every((id) => id in en && !P29M.includes(id) && ['literal', 'template', 'composite'].some((s) => FIXTURE[s][id] && FIXTURE[s][id].base !== '2598fe4')));
  // No id ends in a single common word (the pre-commit secret scan matched such a fixture line in slice p29-L).
  const COMMON_LAST = /^(subscription|permissions|policies|signer|account|grant|session|chain|owner|status|note|text|title|body|label)$/;
  check('slice p29-M: every id ends in a specific name, never a single common word', P29M.every((id) => !COMMON_LAST.test(id.split('.').pop())),
    P29M.filter((id) => COMMON_LAST.test(id.split('.').pop())).join(', '));
  const constantsOk = (table) => P29M_CONSTANT_SOURCES.every(([id]) => P29M.includes(id) && typeof P29M_CONSTANTS[id] === 'string' && P29M_CONSTANTS[id] === table[id]);
  check(`slice p29-M: the ${P29M_CONSTANT_SOURCES.length} entries shown from an exported constant equal that constant`, constantsOk(en));
  const enSrcM = read('src/i18n/en.ts');
  const esSrcM = read('src/i18n/es.ts');
  const blockM = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN slice p29-M');
    const e = src.lastIndexOf('// ---- END slice p29-M ----');
    return b > 0 && e > b && b > src.lastIndexOf('// ---- END slice p29-L ----') &&
      P29M.every((id) => { const at = src.indexOf(`  '${id}':`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('slice p29-M: all of them in one delimited block at the end of each table, after the p29-L block', blockM(enSrcM) && blockM(esSrcM));

  // The golden cases: the 2598fe4 English of every migrated function, call by call (and of firedAlertText, which
  // is not migrated), replayed in English.
  const goldenBad = await goldenProblems(GOLDEN_M.cases, P29M_MODULES);
  const fnsM = new Set(GOLDEN_M.cases.map((c) => `${c.module} ${c.fn}`));
  check(`slice p29-M: the golden cases (${GOLDEN_M.cases.length}, recorded from the 2598fe4 modules): 14 functions give exactly the English they gave there`,
    GOLDEN_M.base === '2598fe4' && GOLDEN_M.cases.length === 97 && fnsM.size === 14 && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  // The same cases with Spanish active: every screen-only line comes out in Spanish (it differs from the English
  // and keeps every address, amount, name and number of the English), and the stored fired-alert text stays English.
  const spanishCases = await (async () => {
    I.setActiveLanguage('es');
    try {
      return GOLDEN_M.cases.map((c) => ({ c, out: P29M_MODULES[c.module][c.fn](...goldenArg(c.args)) }));
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  const flat = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? [v.reason, v.signing, v.weaker, v.recovery].filter((x) => typeof x === 'string').join(' ') : '');
  // The parts that must survive translation: addresses, labels, amounts and every number of the English line.
  const kept = (english) => (english.match(/0x[0-9a-fA-F]{8,}|\$[0-9][0-9,.]*|\b(?:Alice|Bob|Carol|ETH|USDC|WETH|Base Sepolia|Ethereum Sepolia|app\.example(?::8443)?)\b|[0-9][0-9,.]*/g) ?? []);
  const spanishBad = spanishCases.filter(({ c, out }) => {
    const e = flat(c.out);
    const s = flat(out);
    if (sameInSpanishM(c)) return s !== e;
    return s === e || !kept(e).every((k) => s.includes(k));
  });
  check('slice p29-M: with Spanish active every screen-only case comes out in Spanish and keeps every address, label, amount and number, while the stored fired-alert text and the untranslated captions stay as they were',
    spanishBad.length === 0 && spanishCases.length === GOLDEN_M.cases.length, spanishBad.slice(0, 2).map(({ c, out }) => `${c.fn}: ${goldenSer(out).slice(0, 160)}`).join('; '));
  // The security warnings, exact in Spanish (the drafts the report lists side by side with the English).
  const ex = (() => {
    I.setActiveLanguage('es');
    try {
      const pair = { guardians: [{ address: '0x1111111111111111111111111111111111111111', weight: 1 }, { address: '0x2222222222222222222222222222222222222222', weight: 1 }], threshold: 2, delaySeconds: 3600 };
      const g = M_REC.describeGuardianExposure(pair, GOLDEN_FNS.labelAll);
      return {
        g,
        heir: M_INH.describeHeirExposure({ guardians: [{ address: '0x1111111111111111111111111111111111111111', weight: 1 }], threshold: 1, delaySeconds: 600 }, GOLDEN_FNS.labelAll),
        takeover: M_INH.takeoverStatusText({ hash: '0x', newOwner: null, state: { status: 'approved', approvedWeight: 1, validAfter: 1_000_600, passed: true }, error: null, secondsUntilValid: null, canVeto: true, text: '' }, 1_000_000),
        proposal: M_REC.proposalStatusText({ status: 'approved', approvedWeight: 2, validAfter: 1_003_600, passed: true }, 2, 1_000_000),
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-M: in Spanish the guardian exposure warning keeps every condition ("UN SOLO guardián", "sin demora y sin veto", the names; "Son menos que los 2 guardianes", "cuenta dos veces", "Ningún ajuste"; the threshold and the veto during the delay)',
    ex.g.signing === 'UN SOLO guardián puede firmar mensajes como esta cuenta de inmediato, sin demora y sin veto: puede hacerlo cualquier guardián que tenga al menos la mitad del peso del umbral; aquí, Alice (0x1111111111111111111111111111111111111111), Bob (0x2222222222222222222222222222222222222222).' &&
      ex.g.weaker === 'Son menos que los 2 guardianes que tu umbral exige para una recuperación: el contrato de guardianes desplegado permite que la última firma repita a un firmante anterior, así que el miembro de mayor peso de un grupo cuenta dos veces. Ningún ajuste de la billetera puede cambiar esto.' &&
      ex.g.recovery === 'Reemplazar tu clave requiere 2 guardianes (umbral 2 de un peso total de 2). Primero los guardianes lo aprueban en la cadena; el cambio puede ejecutarse 1 h después y, hasta que se ejecute, puedes vetarlo desde esta billetera.',
    JSON.stringify(ex.g));
  check('slice p29-M: in Spanish the heir warning, the takeover status and the proposal status keep their meaning (alone, from the moment of install; approved, veto now; the unix time)',
    ex.heir === 'Tu heredero Alice (0x1111111111111111111111111111111111111111) puede, por sí solo, firmar mensajes como esta cuenta desde el momento en que se instala este conjunto.' &&
      ex.takeover === 'TOMA DE CONTROL APROBADA por tu heredero: puede ejecutarse dentro de 10 min. Vétala ahora si sigues aquí.' &&
      ex.proposal === 'APROBADA por los guardianes: puede ejecutarse dentro de 1 h (unix 1003600). Vétala ahora si no la pediste tú.',
    JSON.stringify(ex));

  // The texts that leave the screen stay English with Spanish active, and their builders do not use the accessor.
  const proof = { kind: 'smart-account', address: '0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F', message: 'x', messageHash: '0x01', signature: '0x02', network: { caip2: 'eip155:1', chainId: '1', name: 'Ethereum' }, deployed: false, erc6492: true, accountType: 'kernel-v3.3', createdAt: '2026-12-18T00:00:00.000Z' };
  const quote = { assetId: 'x', currency: 'usd', price: '1', provider: 'p', updatedAtMs: 1_000_000 - 11 * 60_000 };
  const offline = new TypeError('Network request failed');
  const answered = new Error('execution reverted: nope');
  const empty = new Error('');
  const leaving = () => [M_PROOF.formatProofText(proof), M_PROOF.proofVerifyNote(proof), M_PRICES.staleNoteFor(quote, 1_000_000), M_PRICES.describeAge(3 * 3_600_000),
    JSON.stringify(EP.describeNetworkFailure(offline, 'your NFTs')), JSON.stringify(EP.describeNetworkFailure(empty, 'your NFTs'))];
  const leavingEn = leaving();
  const leavingEs = (() => { I.setActiveLanguage('es'); try { return leaving(); } finally { I.setActiveLanguage('en'); } })();
  check('slice p29-M: the proof\'s shareable text and verify note, the stale-price marker and describeAge (the gains report), and the plain network-failure description stay English with Spanish active',
    leavingEs.join('\n') === leavingEn.join('\n') && leavingEn[2] === 'price from 11 min ago' && leavingEn[3] === '3 h ago');
  const paSrc = read('src/wallet/price-alerts.ts');
  const proofSrc = read('src/wallet/proof.ts');
  const pricesSrc = read('src/wallet/prices.ts');
  const epSrc = read('src/config/endpoint-probe.ts');
  const plain = (src, name) => { const b = fnBodyOf(src, name); return b !== '' && !/\b(?:t|tx|localize)\(/.test(b); };
  const firedPlain = (src) => plain(src, 'firedAlertText') && fnBodyOf(src, 'firedAlertText').includes('englishAlertRuleText(') && !/\balertRuleText\(/.test(fnBodyOf(src, 'firedAlertText'));
  check('slice p29-M: firedAlertText, formatProofText, proofVerifyNote, staleNoteFor, describeAge and describeNetworkFailure build no text through the accessor (the fired alert uses the English rule text)',
    firedPlain(paSrc) && plain(proofSrc, 'formatProofText') && plain(proofSrc, 'proofVerifyNote') && plain(pricesSrc, 'staleNoteFor') && plain(pricesSrc, 'describeAge') && plain(epSrc, 'describeNetworkFailure'));
  const mon = read('src/components/PriceAlertMonitor.tsx');
  check('…and the inbox still stores firedAlertText (so the stored text is that English one)', mon.includes('text: firedAlertText(f, at),'));

  // The screen form of a network failure: only the wallet's own two detail sentences are translated.
  const shown = (e) => EP.describeNetworkFailureShown(e, 'your NFTs');
  const shownEs = (() => { I.setActiveLanguage('es'); try { return [shown(offline), shown(answered), shown(empty)]; } finally { I.setActiveLanguage('en'); } })();
  check('slice p29-M: describeNetworkFailureShown is describeNetworkFailure in English, for no answer, an endpoint\'s text and an empty answer',
    [offline, answered, empty].every((e) => JSON.stringify(shown(e)) === JSON.stringify(EP.describeNetworkFailure(e, 'your NFTs'))) &&
      EP.describeNetworkFailure(offline, 'x').detail === EP.NO_ANSWER_SENTENCE && EP.describeNetworkFailure(empty, 'x').detail === EP.ENDPOINT_ERROR_ANSWER_SENTENCE);
  check('…in Spanish the two wallet sentences are Spanish, while the endpoint\'s own text, the title and the technical line stay exactly as they were',
    shownEs[0].detail === es['network.failure.noAnswerSentence'] && shownEs[2].detail === es['network.failure.endpointErrorAnswer'] &&
      JSON.stringify(shownEs[1]) === JSON.stringify(EP.describeNetworkFailure(answered, 'your NFTs')) &&
      shownEs.every((d, i) => d.title === EP.describeNetworkFailure([offline, answered, empty][i], 'your NFTs').title && d.technical === EP.describeNetworkFailure([offline, answered, empty][i], 'your NFTs').technical));
  const connSrc = read('src/wallet/connectivity.ts');
  check('…and the screens\' describeNetworkError returns that screen form', /return describeNetworkFailureShown\(error, what\);/.test(connSrc) && !/describeNetworkFailure\(/.test(connSrc));

  // The age words of the price-alert status line: describeAge's exact English, Spanish through the table.
  const ages = Array.from({ length: 400 }, (_, i) => i * 17 * 60_000 + 1_234);
  check('slice p29-M: alertAgeText is describeAge in English for every age from a minute to about 4.7 days',
    ages.every((a) => M_PA.alertAgeText(a) === M_PRICES.describeAge(a)));
  const agesEs = (() => { I.setActiveLanguage('es'); try { return [M_PA.alertAgeText(5 * 60_000), M_PA.alertAgeText(3 * 3_600_000), M_PA.alertAgeText(3 * 86_400_000)]; } finally { I.setActiveLanguage('en'); } })();
  check('…and in Spanish "hace 5 min", "hace 3 h", "hace 3 días"', agesEs.join('|') === 'hace 5 min|hace 3 h|hace 3 días', agesEs.join('|'));

  // The sentences built outside the golden functions, rendered the old way beside the entry.
  const oldWatch = (h, m) => `Found takeover ${h} could not be added to the watch list: ${m}`;
  check('slice p29-M: the takeover check\'s note is the old template, and checkTakeoverAttempts builds it through the table',
    I.t('inherit.check.watchAddFailed', { proposal: '0xab', error: 'At most 20 proposals can be watched; remove one first.' }) === oldWatch('0xab', 'At most 20 proposals can be watched; remove one first.') &&
      read('src/wallet/inheritance.ts').includes("notes.push(t('inherit.check.watchAddFailed', { proposal: a.proposalHash, error: e instanceof Error ? e.message : String(e) }));"));
  const throwing = async () => { throw new Error('node down'); };
  const viewEn = await M_REC.readProposalView(throwing, '0x1111111111111111111111111111111111111111', { hash: '0x' + 'ab'.repeat(32), newOwner: null, addedAt: 0 }, 2, 0);
  I.setActiveLanguage('es');
  let viewEs;
  try {
    viewEs = await M_REC.readProposalView(throwing, '0x1111111111111111111111111111111111111111', { hash: '0x' + 'ab'.repeat(32), newOwner: null, addedAt: 0 }, 2, 0);
  } finally {
    I.setActiveLanguage('en');
  }
  check('slice p29-M: a proposal whose state cannot be read says "Status unknown: …" as before, and in Spanish "Estado desconocido: …" with the error\'s own text',
    viewEn.text === `Status unknown: ${viewEn.error}` && viewEs.text === `Estado desconocido: ${viewEs.error}` && viewEn.error === viewEs.error && viewEn.state === null);
  const apSrc = read('src/screens/ApprovalsScreen.tsx');
  const approvalsNotesOk = (src) => src.includes('notes.push(localize(NFT_UNCONFIGURED_NOTE));') &&
    src.includes("t(fromNfts.spamSkipped === 1 ? 'approvals.note.spamCollectionSkipped' : 'approvals.note.spamCollectionsSkipped', {") &&
    src.includes("notes.push(t('approvals.note.firstGalleryPageOnly'));") &&
    src.includes("notes.push(t('approvals.note.nftListUnloaded', { detail: why.detail.replace(/\\.$/, '') }));") &&
    !/flagged as spam|first loaded page|NFT list could not be loaded/.test(src);
  check('slice p29-M: the Approvals screen builds its notes through the table (no English note left in the screen)', approvalsNotesOk(apSrc));
  const recSrcM = read('src/wallet/recovery.ts');
  const recTextSrc = read('src/wallet/recovery-text.ts');
  const recSplitOk = (rec, txt) => !/from '\.\.\/i18n/.test(rec) && /import \{ t \} from '\.\.\/i18n\/index\.ts';/.test(txt) && !/from '\.\/recovery\.ts'/.test(txt) &&
    ['describeGuardianExposure', 'proposalStatusText', 'formatDuration'].every((n) => fnBodyOf(txt, n) !== '' && fnBodyOf(rec, n) === '');
  check('slice p29-M: the screen-only guardian sentences live in recovery-text.ts (which imports the accessor and not recovery.ts); recovery.ts re-exports them and still imports no accessor',
    recSplitOk(recSrcM, recTextSrc) && M_REC.describeGuardianExposure === (await import('../src/wallet/recovery-text.ts')).describeGuardianExposure);
  // In Spanish, the reused entries read as the screens around them do.
  const reusedEs = (() => {
    I.setActiveLanguage('es');
    try {
      return [M_CS.coldSignQrPartCaption('Unsigned transaction for the off-line signer', 1, 3), M_CA.coldAaQrPartCaption(0, 2), M_PK.passkeyStatusText({ kind: 'unknown', reason: 'fetch failed' }),
        subsMod.permissionIdAtStartNote('Start subscription'), I.localize('Unsigned transaction for the off-line signer')];
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-M: in Spanish the part captions, the unknown passkey status and the permission-id line name the Spanish button and caption',
    reusedEs[0] === 'Transacción sin firmar para el firmante sin conexión: parte 2 de 3' && reusedEs[1] === 'Solicitud de firma de la cuenta inteligente: parte 1 de 2' &&
      reusedEs[2] === 'Estado desconocido: fetch failed' && reusedEs[3].includes(`cuando tocas ${es['sessions.startSubscription']}.`) && reusedEs[4] === es['coldSign.qr.unsignedCaption'], reusedEs.join(' | '));

  // Mutants.
  const someLiteral = P29M.find((id) => FIXTURE.literal[id]);
  const someTemplate = P29M.find((id) => FIXTURE.template[id]);
  caughtM('a p29-M English entry changed by one character (the guardian warning without "no veto")',
    fixtureProblems({ ...en, 'recovery.exposure.signingGuardiansTogether': en['recovery.exposure.signingGuardiansTogether'].replace(' and no veto', '') }, FIXTURE).some((x) => x.startsWith('recovery.exposure.signingGuardiansTogether:')));
  const fixtureBadOldM = { ...FIXTURE, template: { ...FIXTURE.template, [someTemplate]: { ...FIXTURE.template[someTemplate], old: FIXTURE.template[someTemplate].old.map((x) => `${x}Z`) } } };
  caughtM('a p29-M template recorded with static parts the old source did not have', fixtureProblems(en, fixtureBadOldM).length === 1 && /static parts/.test(fixtureProblems(en, fixtureBadOldM)[0]));
  const esMissingM = { ...es };
  delete esMissingM['inherit.exposure.oneHeirAloneCanSign'];
  caughtM('a p29-M Spanish draft missing (the heir warning)', !P29M.every((id) => draftOk(en, esMissingM, id)));
  caughtM('a p29-M Spanish template that dropped its placeholder (the names of the guardians who can sign alone)',
    !P29M.every((id) => draftOk(en, { ...es, 'recovery.exposure.signingOneGuardian': es['recovery.exposure.signingOneGuardian'].replace('{names}', '') }, id)));
  caughtM('a loose entry after the p29-M block', !blockM(enSrcM.replace('  // ---- END slice p29-M ----\n', "  // ---- END slice p29-M ----\n  'x.loose': 'Loose',\n")));
  caughtM('a p29-L block that ends after the p29-M block begins', !blockM(esSrcM.replace('  // ---- END slice p29-M ----\n', '  // ---- END slice p29-L ----\n  // ---- END slice p29-M ----\n')));
  const drifted = GOLDEN_M.cases.find((c) => c.fn === 'takeoverCoverageText');
  caughtM('a module whose English drifted from 2598fe4 (a golden case one character off)', (await goldenProblems([{ ...drifted, out: `${drifted.out}x` }], P29M_MODULES)).length === 1);
  caughtM('the fired alert built with the translated rule text (the inbox would store Spanish)',
    !firedPlain(paSrc.replace('`Price alert: ${englishAlertRuleText(', '`Price alert: ${alertRuleText(')));
  caughtM('the proof\'s shareable text built through the accessor', !plain(proofSrc.replace("'Proof of address ownership',", "t('proof.yourProof'),"), 'formatProofText'));
  caughtM('the Approvals screen\'s spam note restored as an English template',
    !approvalsNotesOk(apSrc.replace("t(fromNfts.spamSkipped === 1 ? 'approvals.note.spamCollectionSkipped' : 'approvals.note.spamCollectionsSkipped', {", '`${fromNfts.spamSkipped} collections flagged as spam` || ({')));
  caughtM('recovery.ts importing the accessor again', !recSplitOk(`import { t } from '../i18n/index.ts';\n${recSrcM}`, recTextSrc));
  caughtM('an exported constant changed while its entry stayed', !constantsOk({ ...en, [P29M_CONSTANT_SOURCES[0][0]]: `${en[P29M_CONSTANT_SOURCES[0][0]]} ` }));
  caughtM('a Spanish case that lost an address (the sign-in naming another account)', (() => {
    const c = GOLDEN_M.cases.find((x) => x.fn === 'screenProofChallenge' && /names the account/.test(x.out.reason));
    const s = es['proof.refuse.siweOtherAccount'].replace('{named}', 'otra cuenta');
    const out = I.fill(s, { signer: c.args[1].signer });
    return !kept(c.out.reason).every((k) => out.includes(k));
  })());
  void someLiteral;
}
check(`slice p29-M: at least five mutants of its own, all caught (${P29M_CAUGHT} of ${P29M_MUTANTS})`, P29M_MUTANTS >= 5 && P29M_CAUGHT === P29M_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: slice p29-N (phase 29 item 5, the Spanish sweep, fourth part)');
// ---------------------------------------------------------------------------
// Slice p29-N moved through the tables the English that the device pass p29-emu2 still saw: the App.tsx header titles
// and three screens' own titles, the warnings and notes built inside wallet modules (Approvals and Risk overview, the
// risk card, the multisig message-signing refusal, the Pimlico choice, the Lido line, the Upgrade explanation, the
// Inheritance bullets, the passkey gate, the Dogecoin endpoint note, the in-app browser's residual risks), the Review's
// balance-change lines, the session cards' status lines, the Activity export note, the note field, and the pinned
// literals the pass saw in English. Each English is recorded from 15500d2 in the fixture (base "15500d2") and proven
// there; the module-built ones are also proven call by call by scripts/fixtures/i18n-p29n-golden.json, recorded from
// the 15500d2 modules and replayed here. What leaves the screen stays English: the stored one-line summaries and
// record labels of subscriptions, recurring payments and swaps, the due state's reasons (other English sentences
// build on them), the engine's multisig refusal that aa.ts throws, the UPGRADE_EXPLANATION constant, and the
// multisig shape label (it is part of shared texts).
let P29N_MUTANTS = 0;
let P29N_CAUGHT = 0;
function caughtN(name, wasCaught) {
  P29N_MUTANTS += 1;
  if (wasCaught) P29N_CAUGHT += 1;
  check(`mutant caught (slice p29-N): ${name}`, wasCaught);
}
const P29N_COUNT = 166;
const P29N_KINDS = '76,41,49';
const GOLDEN_N = JSON.parse(read('scripts/fixtures/i18n-p29n-golden.json'));
const P29N_MODULES = {
  'wallet/approvals.ts': M_APR, 'wallet/risk.ts': RISKM, 'wallet/multisig.ts': MS, 'wallet/token-gas.ts': TGM, 'wallet/staking.ts': STK,
  'wallet/simulation.ts': SIMM, 'wallet/sessions.ts': sessionsMod, 'wallet/subscriptions.ts': subsMod, 'wallet/recurring.ts': recMod,
  'wallet/dca.ts': dcaMod, 'wallet/notes.ts': await import('../src/wallet/notes.ts'),
};
// Golden cases whose answer has no text in either language: no refusal to report, no Lido line off Lido's networks,
// and no key line for a record that is not a subscription.
const sameInSpanishN = (c) => (c.fn === 'refusedNote' || c.fn === 'lidoHonestyLine' || c.fn === 'subscriptionKeyStatusText') && (c.out === null || c.out === '');
{
  const P29N = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '15500d2').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => P29N.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (String(x).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id].trim() !== '' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  check(`slice p29-N: ${P29N.length} ids recorded from 15500d2 (${kinds[0]} literals, ${kinds[1]} templates, ${kinds[2]} composites), each with a Spanish draft that differs from the English and keeps its placeholders`,
    P29N.length === P29N_COUNT && kinds.join() === P29N_KINDS && P29N.every((id) => draftOk(en, es, id)), P29N.filter((id) => !draftOk(en, es, id)).join(', '));
  check('slice p29-N: none of them is listed as new or as changed (each English is the text the app showed at 15500d2)',
    !P29N.some((id) => FIXTURE.new.includes(id) || id in (FIXTURE.changed ?? {})));
  const twoWords = (id) => /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(id.split('.').pop());
  check('slice p29-N: the last segment of every id is at least two camelCase words', P29N.every(twoWords), P29N.filter((id) => !twoWords(id)).join(', '));
  const constantsOk = (table) => P29N_CONSTANT_SOURCES.every(([id]) => P29N.includes(id) && typeof P29N_CONSTANTS[id] === 'string' && P29N_CONSTANTS[id] === table[id]) &&
    ['passkey.gate.deviceUnsupported', 'settings.endpoint.dogecoinNoKeyless'].every((id) => P29N_CONSTANTS[id] === table[id]);
  check(`slice p29-N: the ${P29N_CONSTANT_SOURCES.length + 2} entries shown from an exported constant (or a module's fixed answer) equal it`, constantsOk(en));
  const enSrcN = read('src/i18n/en.ts');
  const esSrcN = read('src/i18n/es.ts');
  const blockN = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN slice p29-N');
    const e = src.lastIndexOf('// ---- END slice p29-N ----');
    return b > 0 && e > b && b > src.lastIndexOf('// ---- END slice p29-M ----') &&
      P29N.every((id) => { const at = src.indexOf(`  '${id}':`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('slice p29-N: all of them in one delimited block at the end of each table, after the p29-M block', blockN(enSrcN) && blockN(esSrcN));

  // The golden cases, replayed in English.
  const goldenBad = await goldenProblems(GOLDEN_N.cases, P29N_MODULES);
  const fnsN = new Set(GOLDEN_N.cases.map((c) => `${c.module} ${c.fn}`));
  check(`slice p29-N: the golden cases (${GOLDEN_N.cases.length}, recorded from the 15500d2 modules): ${fnsN.size} functions give exactly the English they gave there`,
    GOLDEN_N.base === '15500d2' && GOLDEN_N.cases.length === 185 && fnsN.size === 33 && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  // The same cases with Spanish active: every line comes out in Spanish and keeps every address, amount and number.
  const spanishCases = (() => {
    I.setActiveLanguage('es');
    try {
      return GOLDEN_N.cases.map((c) => ({ c, out: P29N_MODULES[c.module][c.fn](...goldenArg(c.args)) }));
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  const flat = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(flat).join(' | ') : v && typeof v === 'object' ? [v.text, v.note].filter((x) => typeof x === 'string').join(' ') : '');
  const kept = (english) => (english.match(/0x[0-9a-fA-F]{8,}|0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}|\b(?:ETH|USDC|stETH|PEPE|Pimlico|Lido|Sepolia|Hoodi|Base Sepolia|Arbitrum Sepolia|OP Sepolia)\b|[0-9][0-9,.]*/g) ?? []);
  const spanishBad = spanishCases.filter(({ c, out }) => {
    const e = flat(c.out);
    const s = flat(out);
    if (sameInSpanishN(c)) return s !== e;
    return s === e || !kept(e).every((k) => s.includes(k));
  });
  check('slice p29-N: with Spanish active every golden case comes out in Spanish and keeps every address, amount, symbol and number (the empty answers stay empty)',
    spanishBad.length === 0 && spanishCases.length === GOLDEN_N.cases.length, spanishBad.slice(0, 2).map(({ c, out }) => `${c.fn}: ${goldenSer(out).slice(0, 160)}`).join('; '));

  // Warnings, exact in Spanish (the drafts the report lists beside the English).
  const ME = '0x772eAA1d3BEf14C0BD5cee980b90dB3FC680F44F';
  const SPENDER = '0x1111111111111111111111111111111111111111';
  const USDC_SEP = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const exN = (() => {
    I.setActiveLanguage('es');
    try {
      return {
        refusal: MS.multisigFeatureRefusal('message-signing'),
        upgrade: P29N_DEL.upgradeExplanationText(),
        refused: M_APR.refusedNote({ refused: { fromBlock: 100n, toBlock: 200n } }),
        choice: TGM.erc7677ChoiceHint('Pimlico'),
        preview: SIMM.describeAssetChanges([
          { type: 'erc20-approval', callIndex: 0, token: USDC_SEP, owner: ME, spender: SPENDER, amount: 1n, unlimited: true },
          { type: 'approval-for-all', callIndex: 0, token: '0x9999999999999999999999999999999999999999', owner: ME, operator: SPENDER, approved: true },
        ], { [USDC_SEP.toLowerCase()]: { symbol: 'USDC', decimals: 6, tracked: true } }, { nativeSymbol: 'test ETH', hidden: false }).map((l) => l.text),
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-N: in Spanish the multisig refusal keeps "no puede firmar mensajes, inicios de sesión ni permisos de tokens" and why (one signer repeating a signature)',
    exN.refusal === 'Una cuenta de firma múltiple no puede firmar mensajes, inicios de sesión ni permisos de tokens en esta billetera. El módulo de firmantes en el que se basa comprueba el umbral de firmas antes de comprobar el orden de los firmantes, así que un solo firmante podría superar la comprobación de mensajes de la cuenta repitiendo una firma. Por eso no se ofrece la firma de mensajes para las cuentas de firma múltiple; usa una cuenta normal para los inicios de sesión y los permisos.', exN.refusal);
  check('slice p29-N: in Spanish the Approvals refusal keeps the block range and "NO se muestran", the Pimlico choice keeps who sets the rate, signs and can decline, and the Upgrade explanation keeps the contract and "en cualquier momento"',
    exN.refused === 'Este punto de conexión RPC se negó a buscar en bloques más antiguos (100–200). Las aprobaciones concedidas antes del rango buscado NO se muestran. Los puntos de conexión públicos gratuitos solo guardan los registros recientes; un punto de conexión con historial completo (Ajustes → Puntos de conexión de red) puede buscar más atrás.' &&
      exN.choice === 'El paymaster de tokens de Pimlico paga el gas y, a cambio, toma USDC de tu cuenta inteligente. Es un servicio con permisos: Pimlico fija la tasa, debe firmar cada operación y puede rechazarla. La pantalla de confirmación muestra lo máximo que puede tomar antes de que apruebes; ETH sigue siendo la opción predeterminada.' &&
      exN.upgrade === `Tu dirección sigue siendo la misma. Tu cuenta ejecutará el código de ZeroDev Kernel v3.3 (contrato ${P29N_DEL.WALLET_7702_DELEGATE.slice(0, 6)}…${P29N_DEL.WALLET_7702_DELEGATE.slice(-4)}), que permite agrupar llamadas, el gas patrocinado y, más adelante, las claves de sesión. Tu frase de recuperación lo sigue controlando todo. Puedes deshacerlo en cualquier momento.`,
    JSON.stringify([exN.refused, exN.upgrade]));
  check('slice p29-N: in Spanish the Review keeps an unlimited approval and an all-NFTs approval in capitals ("ILIMITADA", "TODOS")',
    exN.preview.join(' | ') === 'Aprobación: 0x1111…1111 puede gastar una cantidad ILIMITADA de USDC | Aprobación: 0x1111…1111 puede transferir TODOS tus NFT de 0x9999…9999', exN.preview.join(' | '));

  // What leaves the screen stays English with Spanish active.
  const leaving = () => [
    subsMod.subscriptionNames('', '0x000000000000000000000000000000000000bEEF', null).recordLabel, recMod.recurringNames('', '0x000000000000000000000000000000000000bEEF', null).recordLabel,
    P29N_DEL.UPGRADE_EXPLANATION, TGM.erc7677PaymasterName('Pimlico'), MS.multisigShapeLabel({ signers: [{ weight: 1 }, { weight: 1 }, { weight: 1 }], threshold: 2 }), SIMM.ENS_NAME_TOKEN_PHRASE,
  ];
  const leavingEn = leaving();
  const leavingEs = (() => { I.setActiveLanguage('es'); try { return leaving(); } finally { I.setActiveLanguage('en'); } })();
  check('slice p29-N: the stored record labels, the UPGRADE_EXPLANATION constant, the paymaster name, the shared multisig shape label and the ENS phrase constant stay English with Spanish active',
    leavingEs.join('\n') === leavingEn.join('\n') && leavingEn[0] === 'Subscription to 0x0000…bEEF' && leavingEn[4] === '2-of-3', leavingEn.join(' | '));
  const recSrcN = read('src/wallet/recurring.ts');
  const dcaSrcN = read('src/wallet/dca.ts');
  const reasonsPlain = (src) => !/kind: 'not-ready', reason: (?:t|tx|localize)\(/.test(src) && src.includes("    case 'not-ready':\n      // The due state keeps its English reason (other sentences build on it); the card line is localized.\n      lines.push(localize(due.reason));");
  check('slice p29-N: the due state keeps its English reasons, and only the card line localizes them (recurring payments and swaps)', reasonsPlain(recSrcN) && reasonsPlain(dcaSrcN));
  const unknownShared = (src) => src.includes("const line = t('sessions.status.unknownReason', { reason: due.reason });") && src.includes('if (line !== shownStatus) lines.push(line);');
  check('slice p29-N: the card\'s "Status unknown" line comes from the same entry as sessionStatusText, so it is still not repeated in Spanish',
    unknownShared(recSrcN) && unknownShared(dcaSrcN) && (() => {
      I.setActiveLanguage('es');
      try {
        const shown = sessionsMod.sessionStatusText({ kind: 'unknown', reason: 'x' });
        return recMod.recurringStatusLines({}, { kind: 'unknown', reason: 'x' }, 'ETH', shown).length === 0 && dcaMod.dcaStatusLines({}, { kind: 'unknown', reason: 'x' }, 'ETH', shown).length === 0 && shown === 'Estado desconocido: x';
      } finally {
        I.setActiveLanguage('en');
      }
    })());

  // The screens that render the moved texts.
  const screens = {
    app: read('App.tsx'), sw: read('src/components/AccountSwitcher.tsx'), note: read('src/components/TransactionNoteField.tsx'), mv: read('src/screens/MultisigViews.tsx'),
    inh: read('src/screens/InheritanceScreen.tsx'), set: read('src/screens/SettingsScreen.tsx'), up: read('src/screens/UpgradeAccountScreen.tsx'),
    conn: read('src/screens/ConnectionsScreen.tsx'), cold: read('src/screens/ColdSignScreen.tsx'), br: read('src/screens/BrowserScreen.tsx'), sim: read('src/wallet/simulation.ts'),
  };
  // Slice p29-Q added a 27th, the Contacts title (checked in its own section and by check-i18n-coverage), so the count of
  // the 26 titles this slice moved is taken without it.
  const screensOk = (s) => (s.app.replace(" options={{ title: tx('Contacts') }}", '').match(/options=\{\{ title: tx\('/g) ?? []).length === 26 &&
    s.sw.includes("{anyMultisig ? ` ${localize(MULTISIG_LIST_HINT)}` : ''}") && s.sw.includes('<T>{SWITCHER_SCROLL_HINT}</T>') &&
    s.note.includes('<T>Note (private, this phone only)</T>') && s.note.includes('<T>{NOTE_PRIVACY_LINE}</T>') &&
    s.mv.includes('{localize(MULTISIG_ERC1271_REFUSAL)}') && (s.inh.match(/• \{localize\(line\)\}/g) ?? []).length === 3 && s.inh.includes('setOptions({ title: localize(INHERITANCE_TITLE) })') &&
    (s.set.match(/\{localize\(network\.note\)\}/g) ?? []).length === 2 && s.up.includes('{upgradeExplanationText()}') &&
    s.conn.includes('setOptions({ title: localize(CONNECTIONS_SCREEN_TITLE) })') && s.conn.includes('<T>Connect a dApp with WalletConnect</T>') && s.conn.includes('<T>WalletConnect connections</T>') &&
    s.cold.includes('setOptions({ title: localize(COLD_SIGN_SCREEN_TITLE) })') &&
    s.br.includes("t('browser.title.appsOnNetwork', { network: describeChain(evmChain.caip2) })") && s.br.includes("t('browser.site.openSite', { name: s.name })") &&
    s.sim.includes('const extra = note ? { note: localize(note) } : {};');
  check('slice p29-N: the screens render the moved texts through the accessor (26 App.tsx titles, three screen titles, the switcher\'s two hints, the note field, the multisig refusal, the Inheritance bullets, the Dogecoin note, the Upgrade explanation, the Apps header and site buttons, the rebasing note)',
    screensOk(screens));

  // Mutants.
  caughtN('a p29-N English entry changed by one character (the unlimited approval in lower case)',
    fixtureProblems({ ...en, 'preview.approval.spendUnlimited': en['preview.approval.spendUnlimited'].replace('UNLIMITED', 'unlimited') }, FIXTURE).some((x) => x.startsWith('preview.approval.spendUnlimited:')));
  const esMissingN = { ...es };
  delete esMissingN['multisig.refusal.messageSigningOff'];
  caughtN('a p29-N Spanish draft missing (the multisig refusal)', !P29N.every((id) => draftOk(en, esMissingN, id)));
  caughtN('a p29-N Spanish template that dropped its placeholder (the spender of an unlimited approval)',
    !P29N.every((id) => draftOk(en, { ...es, 'preview.approval.spendUnlimited': es['preview.approval.spendUnlimited'].replace('{spender}', 'alguien') }, id)));
  caughtN('a loose entry after the p29-N block', !blockN(enSrcN.replace('  // ---- END slice p29-N ----\n', "  // ---- END slice p29-N ----\n  'x.loose': 'Loose',\n")));
  const drifted = GOLDEN_N.cases.find((c) => c.fn === 'activityExportNote');
  caughtN('a module whose English drifted from 15500d2 (a golden case one character off)', (await goldenProblems([{ ...drifted, out: `${drifted.out}x` }], P29N_MODULES)).length === 1);
  caughtN('a Spanish case that lost an address (the spender of an approval)', (() => {
    const c = GOLDEN_N.cases.find((x) => x.fn === 'describeAssetChanges');
    const line = c.out.find((l) => l.text.startsWith('Approval: ') && l.text.includes('UNLIMITED'));
    return !kept(line.text).every((k) => I.fill(es['preview.approval.spendUnlimited'], { spender: 'alguien', token: 'USDC' }).includes(k));
  })());
  caughtN('a due-state reason built through the accessor (other English sentences build on it)',
    !reasonsPlain(recSrcN.replace("return { kind: 'not-ready', reason: 'The set-up was refused or reverted.' };", "return { kind: 'not-ready', reason: t('recurring.notReady.setupRefused') };")));
  caughtN('the card\'s "Status unknown" line built from its own English again (it would repeat the shown status in Spanish)',
    !unknownShared(dcaSrcN.replace("const line = t('sessions.status.unknownReason', { reason: due.reason });", 'const line = `Status unknown: ${due.reason}`;')));
  caughtN('an App.tsx title restored as a bare literal', !screensOk({ ...screens, app: screens.app.replace("options={{ title: tx('Price alerts') }}", "options={{ title: 'Price alerts' }}") }));
  caughtN('an exported constant changed while its entry stayed', !constantsOk({ ...en, [P29N_CONSTANT_SOURCES[0][0]]: `${en[P29N_CONSTANT_SOURCES[0][0]]} ` }));
}
check(`slice p29-N: at least five mutants of its own, all caught (${P29N_CAUGHT} of ${P29N_MUTANTS})`, P29N_MUTANTS >= 5 && P29N_CAUGHT === P29N_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: slice p29-P (phase 29 item 5, the Spanish sweep, fifth part)');
// ---------------------------------------------------------------------------
// Slice p29-P moved through the tables the Portfolio screen's lines (the spoken totals and rows, the "not complete"
// lines, the price-source line, the counted note), the subscription and recurring-swap forms' presets, fee hints, the
// Glamsterdam set-up note and the custom-period sentences, the Tokens test-network sentence, the NFT owner sentence
// and image placeholders, the price-alert field and its "already past" note, the cold-signing QR progress lines, the
// Staking holder line, balance notes, statement intros and buttons, the Bridge trust statements (each tied to the
// engine's constant by equality), the Apps site texts, the switcher's watch-only label and the Settings WalletConnect
// list of test networks. Each English is recorded from 9dbc218 in the fixture (base "9dbc218"); the module-built ones
// are also proven call by call by scripts/fixtures/i18n-p29p-golden.json, recorded from the 9dbc218 modules and
// replayed here. What leaves the screen or feeds other English stays English: listText, staleNoteFor and describeAge
// (the gains report and the stored fired-alert text), the stored preset list (its labels are translated by the form
// buttons that draw them), the stored alert record, testNetworkLabelsOr (the WalletConnect text a dApp sees), and the
// protocols' own quoted sentences and source titles on the Staking screen.
let P29P_MUTANTS = 0;
let P29P_CAUGHT = 0;
function caughtP29P(name, wasCaught) {
  P29P_MUTANTS += 1;
  if (wasCaught) P29P_CAUGHT += 1;
  check(`mutant caught (slice p29-P): ${name}`, wasCaught);
}
const P29P_COUNT = 90;
const P29P_KINDS = '42,32,16';
const GOLDEN_P = JSON.parse(read('scripts/fixtures/i18n-p29p-golden.json'));
const P29P_MODULES = {
  'wallet/portfolio.ts': P29P_PF, 'wallet/prices.ts': M_PRICES, 'wallet/subscriptions.ts': subsMod, 'wallet/dca.ts': dcaMod, 'wallet/tokens.ts': P29P_TOK,
  'wallet/watch-only.ts': wo, 'wallet/price-alerts.ts': M_PA, 'wallet/cold-signing.ts': M_CS, 'wallet/staking.ts': STK, 'wallet/walletconnect.ts': wcm,
};
// Golden cases whose answer is the same in both languages: the functions that stay English, the empty answers, a
// priced value (only a figure), and an alert set without an "already past" note (the stored record alone).
const P29P_STAYS_ENGLISH = ['listText', 'staleNoteFor', 'describeAge', 'subscriptionPeriodPresets', 'testNetworkLabelsOr'];
const sameInSpanishP = (c) => P29P_STAYS_ENGLISH.includes(c.fn) || (c.fn === 'portfolioGapLines' && c.out.length === 0) ||
  (c.fn === 'portfolioPriceSourceLine' && c.out === null) || (c.fn === 'valueText' && c.out.startsWith('≈')) || (c.fn === 'addAlert' && c.out.result.note === null);
{
  const P29P = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '9dbc218').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => P29P.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (String(x).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id].trim() !== '' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  check(`slice p29-P: ${P29P.length} ids recorded from 9dbc218 (${kinds[0]} literals, ${kinds[1]} templates, ${kinds[2]} composites), each with a Spanish draft that differs from the English and keeps its placeholders`,
    P29P.length === P29P_COUNT && kinds.join() === P29P_KINDS && P29P.every((id) => draftOk(en, es, id)), P29P.filter((id) => !draftOk(en, es, id)).join(', '));
  check('slice p29-P: none of them is listed as new or as changed (each English is the text the app showed at 9dbc218)',
    !P29P.some((id) => FIXTURE.new.includes(id) || id in (FIXTURE.changed ?? {})));
  const twoWords = (id) => /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(id.split('.').pop());
  check('slice p29-P: the last segment of every id is at least two camelCase words', P29P.every(twoWords), P29P.filter((id) => !twoWords(id)).join(', '));
  const constantsOk = (table) => P29P_CONSTANT_SOURCES.every(([id, v]) => P29P.includes(id) && typeof v === 'string' && v === table[id]);
  check(`slice p29-P: the ${P29P_CONSTANT_SOURCES.length} entries shown from an exported value (the reads note, the six engine trust statements, the two Staking intros, the four Apps site texts, three presets) equal it`, constantsOk(en));
  check('slice p29-P: the Bridge screens\' BRIDGE_TRUST is the engine\'s own two statements (so the equalities above tie each entry to the engine\'s words)',
    BRM.BRIDGE_TRUST[P29P_ENGINE.LAYERZERO_OFT_PROVIDER_ID] === P29P_LZ && BRM.BRIDGE_TRUST[P29P_ENGINE.CCTP_V2_PROVIDER_ID] === P29P_CCTP &&
    Object.keys(BRM.BRIDGE_TRUST).length === 2);
  const enSrcP = read('src/i18n/en.ts');
  const esSrcP = read('src/i18n/es.ts');
  const blockP = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN slice p29-P');
    const e = src.lastIndexOf('// ---- END slice p29-P ----');
    return b > 0 && e > b && b > src.lastIndexOf('// ---- END slice p29-N ----') &&
      P29P.every((id) => { const at = src.indexOf(`  '${id}':`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('slice p29-P: all of them in one delimited block at the end of each table, after the p29-N block', blockP(enSrcP) && blockP(esSrcP));

  // The golden cases, replayed in English.
  const goldenBad = await goldenProblems(GOLDEN_P.cases, P29P_MODULES);
  const fnsP = new Set(GOLDEN_P.cases.map((c) => `${c.module} ${c.fn}`));
  check(`slice p29-P: the golden cases (${GOLDEN_P.cases.length}, recorded from the 9dbc218 modules): ${fnsP.size} functions give exactly the English they gave there`,
    GOLDEN_P.base === '9dbc218' && GOLDEN_P.cases.length === 110 && fnsP.size === 21 && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  // The same cases with Spanish active: every line comes out in Spanish and keeps every address, amount, symbol and
  // number; the functions that stay English give exactly their English.
  const spanishCases = (() => {
    I.setActiveLanguage('es');
    try {
      return GOLDEN_P.cases.map((c) => ({ c, out: P29P_MODULES[c.module][c.fn](...goldenArg(c.args)) }));
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  const flatP = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(flatP).join(' | ') : v && typeof v === 'object' ? Object.values(v).map(flatP).join(' | ') : String(v));
  const keptP = (english) => (english.match(/0x[0-9a-fA-F]{8,}|\b(?:test ETH|ETH|USDC|EURC|BTC|PEPE|XYZ|stETH|CoinGecko|Sepolia|Glamsterdam|EntryPoint|Account [0-9]|Multisig [0-9] \(2-of-3\))\b|\$?[0-9][0-9,.]*[0-9]|[0-9]/g) ?? []);
  const spanishBad = spanishCases.filter(({ c, out }) => {
    const e = flatP(c.out);
    const s = flatP(out);
    if (sameInSpanishP(c)) return s !== e;
    return s === e || !keptP(e).every((k) => s.includes(k));
  });
  check('slice p29-P: with Spanish active every golden case comes out in Spanish and keeps every address, amount, symbol and number (the functions that stay English, the empty answers and the bare figures stay exactly as they are)',
    spanishBad.length === 0 && spanishCases.length === GOLDEN_P.cases.length && spanishCases.filter(({ c }) => sameInSpanishP(c)).length === 13,
    spanishBad.slice(0, 2).map(({ c, out }) => `${c.fn}: ${goldenSer(out).slice(0, 160)}`).join('; '));
  // The alert record that addAlert stores is the same in both languages; only the note shown once differs.
  const storedSame = spanishCases.filter(({ c }) => c.fn === 'addAlert').every(({ c, out }) => goldenSer(out.book) === goldenSer(c.out.book) && goldenSer(out.result.alert) === goldenSer(c.out.result.alert));
  check('slice p29-P: the price-alert record addAlert stores is byte for byte the same with Spanish active (only the note it shows once is in Spanish)', storedSame);

  // Warnings, exact in Spanish (the drafts the report lists beside the English).
  const NOWP = 1_800_000_000_000;
  const quoteP = { assetId: 'eip155:1/slip44:60', currency: 'usd', price: '2500', provider: 'coingecko', updatedAtMs: NOWP - 30_000, fetchedAtMs: NOWP - 10_000 };
  const exP = (() => {
    I.setActiveLanguage('es');
    try {
      return {
        setup: dcaMod.dcaSetupCostNote(2_310_000_000n, 'test ETH'),
        dcaNode: dcaMod.dcaFeeBudgetSuggestionHint('node'),
        subsNode: subsMod.feeBudgetSuggestionHint('node'),
        above: M_PA.addAlert({ watchlist: [], alerts: [], nextId: 1, damaged: false }, { assetId: 'eip155:1/slip44:60', direction: 'above', threshold: '2000', quote: quoteP, nowMs: NOWP }).result.note,
        trust: [P29P_LZ.verification, P29P_LZ.control, P29P_LZ.refundRule, P29P_CCTP.verification, P29P_CCTP.control, P29P_CCTP.refundRule].map((x) => I.localize(x)),
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-P: in Spanish the recurring-swap set-up note keeps the recorded figures, the date and today\'s fee, gas, cost and reservation',
    exP.setup === 'Configurar un intercambio recurrente es caro en Sepolia desde su actualización Glamsterdam, porque la configuración escribe siete reglas de llamada en almacenamiento nuevo. La que se configuró el 2026-10-11 usó 7,015,028 de gas (unos 0.0081 ETH a unos 1.155 gwei), y el bundler se negó incluso a estimarla hasta que la cuenta inteligente tuvo unos 0.012 ETH (saldo más depósito en la EntryPoint). Con la comisión con la que esta billetera firma hoy (2.31 gwei por unidad de gas), 7,015,028 de gas equivalen a unos 0.01620471468 test ETH, y la reserva del bundler, de unos 8,000,000 de gas, equivale a unos 0.01848 test ETH.', exP.setup);
  check('slice p29-P: in Spanish the node-fee suggestions keep that the bundler\'s fee "puede ser mucho más alta" (swaps and payments)',
    exP.dcaNode === 'Sugerido a partir de la comisión actual del nodo de la red, porque no se pudo leer la comisión del bundler; los intercambios se firman con la comisión del bundler, que puede ser mucho más alta. Sigue el número de intercambios de arriba hasta que escribas tu propia cifra.' &&
      exP.subsNode === 'Sugerido a partir de la comisión actual del nodo de la red, porque no se pudo leer la comisión del bundler; los pagos se firman con la comisión del bundler, que puede ser mucho más alta. Sigue el número de pagos de arriba hasta que escribas tu propia cifra.',
    JSON.stringify([exP.dcaNode, exP.subsNode]));
  check('slice p29-P: in Spanish the "already above" alert note keeps the threshold, the price and the 1 % hysteresis',
    exP.above === 'ETH ya está por encima de $2,000 ($2,500.00 ahora), así que esta alerta salta la próxima vez que cruce $2,000 después de haber vuelto primero un 1 % al otro lado.', exP.above);
  check('slice p29-P: in Spanish the six trust statements are the drafts, keeping "solo", "falso", "en cualquier momento", "No hay reembolso automático", "2 de 2", "No hay reembolso", "17 a 23 minutos" and "sin garantía"',
    exP.trust.every((x, i) => x === es[P29P_CONSTANT_SOURCES[1 + i][0]]) &&
      exP.trust[0].includes('solo la verifican') && exP.trust[0].includes('mensaje falso') && exP.trust[1].includes('en cualquier momento') &&
      exP.trust[2].startsWith('No hay reembolso automático.') && exP.trust[3].includes('(2 de 2, leído en la cadena)') &&
      exP.trust[5].startsWith('No hay reembolso:') && exP.trust[5].includes('unos 17 a 23 minutos') && exP.trust[5].includes('sin garantía'),
    JSON.stringify(exP.trust));

  // What leaves the screen or feeds other English stays English with Spanish active.
  const leavingP = () => [
    P29P_PF.listText(['A', 'B']), M_PRICES.staleNoteFor({ ...quoteP, stale: true }, NOWP), M_PRICES.describeAge(7_200_000), wcm.testNetworkLabelsOr(),
    subsMod.SUBSCRIPTION_PERIOD_PRESETS.map((p) => p.label).join(', '), STK.LIDO_RISK_STATEMENT.sentences.join(' '), STK.LIDO_RISK_STATEMENT.source,
    STK.ROCKET_POOL_RISK_STATEMENT.sentences.join(' '), STK.ROCKET_POOL_RISK_STATEMENT.source, STK.LIDO_RISK_STATEMENT.intro, P29P_BS.BROWSER_SITES.map((x) => x.reason).join(' '),
  ];
  const leavingEnP = leavingP();
  const leavingEsP = (() => { I.setActiveLanguage('es'); try { return leavingP(); } finally { I.setActiveLanguage('en'); } })();
  check('slice p29-P: listText, staleNoteFor, describeAge, testNetworkLabelsOr, the preset list, the quoted Lido and Rocket Pool sentences and sources, and the stored intros and site reasons stay English with Spanish active',
    leavingEsP.join('\n') === leavingEnP.join('\n') && leavingEnP[0] === 'A and B' && leavingEnP[1] === 'price from 1 min ago' && leavingEnP[2] === '2 h ago',
    leavingEnP.slice(0, 4).join(' | '));
  const shownNets = () => [cnets.testNetworkLabelsShown(), wcm.testNetworkLabelsOr()];
  const [netsEn, orEn] = shownNets();
  const [netsEs, orEs] = (() => { I.setActiveLanguage('es'); try { return shownNets(); } finally { I.setActiveLanguage('en'); } })();
  check('slice p29-P: the Settings WalletConnect list of test networks equals testNetworkLabelsOr in English, joins with "o" in Spanish, and testNetworkLabelsOr (dApp-facing) stays English',
    netsEn === orEn && orEs === orEn && netsEs !== netsEn && netsEs.endsWith(' o OP Sepolia') && orEn.endsWith(' or OP Sepolia'), `${netsEn} | ${netsEs}`);
  const pfSrc = read('src/wallet/portfolio.ts');
  const pricesSrc = read('src/wallet/prices.ts');
  const wcSrc = read('src/wallet/walletconnect.ts');
  const plainP = (src, name) => fnBodyOf(src, name) !== '' && !/\b(?:t|tx|localize)\(/.test(fnBodyOf(src, name));
  const staysPlain = (s) => plainP(s.pf, 'listText') && plainP(s.prices, 'staleNoteFor') && plainP(s.prices, 'describeAge') && plainP(s.wc, 'testNetworkLabelsOr');
  check('slice p29-P: listText, staleNoteFor, describeAge and testNetworkLabelsOr build no text through the accessor (the gains report, the stored fired-alert text and the dApp-facing list use them)',
    staysPlain({ pf: pfSrc, prices: pricesSrc, wc: wcSrc }));

  // The screens that render the moved texts.
  const screensP = {
    pf: read('src/screens/PortfolioScreen.tsx'), nft: read('src/components/NftImage.tsx'), pa: read('src/screens/PriceAlertsScreen.tsx'), sv: read('src/screens/StakingViews.tsx'),
    stk: read('src/screens/StakingScreen.tsx'), bv: read('src/screens/BridgeViews.tsx'), br: read('src/screens/BrowserScreen.tsx'), set: read('src/screens/SettingsScreen.tsx'),
    sw: read('src/components/AccountSwitcher.tsx'), dv: read('src/screens/DcaViews.tsx'), ses: read('src/screens/SessionsScreen.tsx'),
  };
  const screensOkP = (s) =>
    s.pf.includes("t('portfolio.spoken.netWorthAmount', { amount: spokenMoney(summary.netWorth, { hidden: hideAmounts }) })") &&
    s.pf.includes("t('portfolio.spoken.notCompleteTail')") && s.pf.includes("t('portfolio.spoken.netWorthLoading')") &&
    s.pf.includes("t('portfolio.spoken.watchedTotalAmount', { amount: spokenMoney(summary.watchedTotal, { hidden: hideAmounts }) })") &&
    s.pf.includes('<T>{PORTFOLIO_READS_NOTE}</T>') && s.pf.includes("t('portfolio.group.notValuedCount', { count: group.unvalued })") &&
    s.pf.includes("t('portfolio.account.hiddenName', { name: a.name })") && s.pf.includes("t('handle.renew.ownerSmart', { name: h.task.holder.accountName })") &&
    s.nft.includes('const label = localize(') &&
    s.pa.includes("t('priceAlerts.field.alertPriceFor', { symbol: asset.symbol })") && s.pa.includes("placeholder={tx('For example 3000')}") &&
    s.sv.includes('{localize(statement.intro)}') && s.sv.includes('“{s}”') && !/localize\(s\)|localize\(statement\.source\)/.test(s.sv) &&
    s.sv.includes("tx('amount hidden')") && s.sv.includes("tx('Rebasing: the balance changes when Lido’s oracle reports.')") &&
    s.sv.includes("t('staking.balance.worthAtLidoRate'") && s.sv.includes("t('staking.balance.worthAtRocketRate'") &&
    s.stk.includes('title={choice === c ? `✓ ${CHOICE_LABEL[c]}` : CHOICE_LABEL[c]}') &&
    (s.bv.match(/\{localize\((?:row\.)?trust\.(?:verification|control|refundRule)\)\}/g) ?? []).length === 6 && !/\{(?:row\.)?trust\.(?:verification|control|refundRule)\}/.test(s.bv) &&
    s.br.includes('{localize(s.description)}') && s.br.includes('reason: localize(s.reason)') &&
    s.set.includes('testNetworks: testNetworkLabelsShown()') && !s.set.includes('testNetworkLabelsOr') &&
    s.sw.includes("t('switcher.spoken.watchOnlyRow', { name: item.name, address: item.evmAddress ? spokenShortAddress(item.evmAddress) : tx('unknown address') })") &&
    s.dv.includes("t('dca.customPeriod.oneSwapEvery', { period: periodText(custom.seconds) })") && s.dv.includes("t('sessions.customPeriod.fromMinToMax'") &&
    s.ses.includes("t('subscriptions.customPeriod.onePaymentEvery', { period: periodText(customPeriod.seconds) })") && s.ses.includes("t('sessions.customPeriod.fromMinToMax'") &&
    [s.dv, s.ses].every((x) => !/\bdescribePeriod\(/.test(x) && !/import \{[^}]*\bdescribePeriod\b[^}]*\} from/.test(x));
  check('slice p29-P: the screens render the moved texts through the accessor (the Portfolio totals, rows, groups and reads note, the NFT placeholder, the alert field, the Staking intro, notes and buttons, the six Bridge trust lines, the Apps site texts, the Settings network list, the switcher\'s watch-only label, the custom-period sentences)',
    screensOkP(screensP));
  // periodText is the engine's describePeriod in English, so the custom-period sentences are the ones built before.
  const { describePeriod: enginePeriod } = await import('@shiba-wallet/chains-evm');
  check('slice p29-P: periodText gives exactly the engine\'s describePeriod in English for the periods the forms describe',
    [60, 120, 3600, 86_400, 7 * 86_400, 30 * 86_400, 365 * 86_400, 90 * 60].every((n) => PTX.periodText(n) === enginePeriod(n)));

  // Mutants.
  caughtP29P('a p29-P English entry changed by one character (a trust statement)',
    !constantsOk({ ...en, 'bridge.trust.cctpRefundRule': en['bridge.trust.cctpRefundRule'].replace('There is no refund', 'There is no refunds') }));
  const esMissingP = { ...es };
  delete esMissingP['bridge.trust.layerzeroRefundRule'];
  caughtP29P('a p29-P Spanish draft missing (a trust statement)', !P29P.every((id) => draftOk(en, esMissingP, id)));
  caughtP29P('a p29-P Spanish template that dropped its placeholder (the threshold of the "already above" note)',
    !P29P.every((id) => draftOk(en, { ...es, 'priceAlerts.created.alreadyAbove': es['priceAlerts.created.alreadyAbove'].replace('cruce {threshold}', 'cruce el umbral') }, id)));
  caughtP29P('a loose entry after the p29-P block', !blockP(enSrcP.replace('  // ---- END slice p29-P ----\n', "  // ---- END slice p29-P ----\n  'x.loose': 'Loose',\n")));
  const driftedP = GOLDEN_P.cases.find((c) => c.fn === 'portfolioCountedNote');
  caughtP29P('a module whose English drifted from 9dbc218 (a golden case one character off)', (await goldenProblems([{ ...driftedP, out: `${driftedP.out}x` }], P29P_MODULES)).length === 1);
  caughtP29P('a Spanish case that lost a number (the reservation of the set-up note)', (() => {
    const c = GOLDEN_P.cases.find((x) => x.fn === 'dcaSetupCostNote' && x.out.includes('8,000,000'));
    return !keptP(c.out).every((k) => exP.setup.replace('8,000,000', 'ocho millones').includes(k));
  })());
  caughtP29P('staleNoteFor built through the accessor (the gains report would put Spanish into its CSV)',
    !staysPlain({ pf: pfSrc, prices: pricesSrc.replace("return age === undefined ? 'price may be outdated'", "return age === undefined ? tx('price may be outdated')"), wc: wcSrc }));
  caughtP29P('a Bridge trust line rendered bare again (it would stay English in Spanish)',
    !screensOkP({ ...screensP, bv: screensP.bv.replace('{localize(row.trust.control)}', '{row.trust.control}') }));
  caughtP29P('a quoted Lido sentence put through the accessor (the protocol\'s own words must stay verbatim)',
    !screensOkP({ ...screensP, sv: screensP.sv.replace('“{s}”', '“{localize(s)}”') }));
  caughtP29P('the Settings list switched back to the dApp-facing testNetworkLabelsOr',
    !screensOkP({ ...screensP, set: screensP.set.replace('testNetworks: testNetworkLabelsShown()', 'testNetworks: testNetworkLabelsOr()') }));
  caughtP29P('an engine trust statement changed while its entry stayed', !P29P_CONSTANT_SOURCES.every(([id, v]) => (id === 'bridge.trust.layerzeroControl' ? `${v} ` : v) === en[id]));
}
check(`slice p29-P: at least five mutants of its own, all caught (${P29P_CAUGHT} of ${P29P_MUTANTS})`, P29P_MUTANTS >= 5 && P29P_CAUGHT === P29P_MUTANTS);

// ---------------------------------------------------------------------------
console.log('check-i18n: slice p29-Q (phase 29, the leftovers of the Spanish device pass p29-emu3)');
// ---------------------------------------------------------------------------
// Slice p29-Q moved through the tables what the device pass p29-emu3 (the app at 421352f, Español active) still heard
// or saw in English: the Contacts header (the route had no title, so the route name showed), the name and address
// placeholders, the address caption and the scanner sentence of the Contacts form, the reading's age in the Risk
// overview's two source lines (prices.ts describeAge; the screen now uses portfolio.ts shownAge), the NFT tile's
// spoken copies and the switcher's spoken multisig row. It corrected Spanish entries that named a Settings section in
// English and made the NFTs intro name the smart account in Spanish. Each new English is recorded from 95ee0e2 in the
// fixture (base "95ee0e2"); the module-built ones are also proven call by call by scripts/fixtures/i18n-p29q-golden.json,
// recorded from the 95ee0e2 modules and replayed here. What stays English: describeAge (the gains report and the stored
// fired-alert text use it), nftDisplayName (a shared text, also the NFT detail screen's title), the multisig account's
// name and multisigNetworkName's "network unknown", and the system camera prompt's text (app.json cameraPermission).
let P29Q_MUTANTS = 0;
let P29Q_CAUGHT = 0;
function caughtP29Q(name, wasCaught) {
  P29Q_MUTANTS += 1;
  if (wasCaught) P29Q_CAUGHT += 1;
  check(`mutant caught (slice p29-Q): ${name}`, wasCaught);
}
const P29Q_COUNT = 6;
const P29Q_KINDS = '1,0,5';
const GOLDEN_Q = JSON.parse(read('scripts/fixtures/i18n-p29q-golden.json'));
const P29Q_MODULES = { 'wallet/insights.ts': P29Q_INS, 'wallet/nfts.ts': P29Q_NFT, 'wallet/multisig.ts': MS };
// Golden cases whose answer is the same in both languages: an ERC-721 tile is spoken by its display name alone.
const sameInSpanishQ = (c) => c.fn === 'nftTileSpokenLabel' && c.args[0].standard === 'erc721';
{
  const P29Q = ['literal', 'template', 'composite'].flatMap((s) => Object.entries(FIXTURE[s]).filter(([, f]) => f.base === '95ee0e2').map(([id]) => id));
  const kinds = ['literal', 'template', 'composite'].map((s) => P29Q.filter((id) => FIXTURE[s][id]).length);
  const ph = (x) => (String(x).match(/\{[A-Za-z][A-Za-z0-9]*\}/g) ?? []).sort().join(',');
  const draftOk = (e, sp, id) => typeof e[id] === 'string' && typeof sp[id] === 'string' && sp[id].trim() !== '' && sp[id] !== e[id] && ph(sp[id]) === ph(e[id]);
  check(`slice p29-Q: ${P29Q.length} ids recorded from 95ee0e2 (${kinds[0]} literal, ${kinds[1]} templates, ${kinds[2]} composites), each with a Spanish draft that differs from the English and keeps its placeholders`,
    P29Q.length === P29Q_COUNT && kinds.join() === P29Q_KINDS && P29Q.every((id) => draftOk(en, es, id)), P29Q.filter((id) => !draftOk(en, es, id)).join(', '));
  check('slice p29-Q: none of them is listed as new or as changed (each English is the text the app showed at 95ee0e2)',
    !P29Q.some((id) => FIXTURE.new.includes(id) || id in (FIXTURE.changed ?? {})));
  const twoWords = (id) => /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(id.split('.').pop());
  check('slice p29-Q: the last segment of every id is at least two camelCase words', P29Q.every(twoWords), P29Q.filter((id) => !twoWords(id)).join(', '));
  const enSrcQ = read('src/i18n/en.ts');
  const esSrcQ = read('src/i18n/es.ts');
  const blockQ = (src) => {
    const b = src.lastIndexOf('// ---- BEGIN slice p29-Q');
    const e = src.lastIndexOf('// ---- END slice p29-Q ----');
    return b > 0 && e > b && b > src.lastIndexOf('// ---- END slice p29-P ----') &&
      P29Q.every((id) => { const at = src.indexOf(`  '${id}':`); return at > b && at < e; }) &&
      ONLY_BLOCKS_THEN_CLOSE.test(src.slice(src.indexOf('\n', e) + 1));
  };
  check('slice p29-Q: all of them in one delimited block at the end of each table, after the p29-P block', blockQ(enSrcQ) && blockQ(esSrcQ));
  // The reused entries the moved texts are built from, with the English they had.
  const reusedOk = (table) => table['send.aa.addressLabel'] === '{label} address' && table['contacts.field.name.placeholder'] === 'For example Alice' &&
    table['settings.section.contacts'] === 'Contacts' && table['activity.amountHidden'] === 'amount hidden' && table['accounts.unknownAddress'] === 'unknown address' &&
    table['multisig.switcher.spokenRowLabel'] === `{name}, multi-signature account on {network}: ${wo.MULTISIG_SWITCHER_LINE.replace(/^Multisig — /, '')}, {address}`;
  check('slice p29-Q: the reused entries keep their English ("{label} address", "For example Alice", "Contacts", "amount hidden", "unknown address"), and the multisig row\'s entry holds the visible line MULTISIG_SWITCHER_LINE without its lead',
    reusedOk(en));

  // The golden cases, replayed in English.
  const goldenBad = await goldenProblems(GOLDEN_Q.cases, P29Q_MODULES);
  const fnsQ = new Set(GOLDEN_Q.cases.map((c) => `${c.module} ${c.fn}`));
  check(`slice p29-Q: the golden cases (${GOLDEN_Q.cases.length}, recorded from the 95ee0e2 modules): ${fnsQ.size} functions give exactly the English they gave there`,
    GOLDEN_Q.base === '95ee0e2' && GOLDEN_Q.cases.length === 31 && fnsQ.size === 4 && goldenBad.length === 0, goldenBad.slice(0, 3).join('; '));
  // The same cases with Spanish active: every answer comes out in Spanish and keeps every address, name, network and
  // number; an ERC-721 tile (its display name alone) is the same.
  const spanishCases = (() => {
    I.setActiveLanguage('es');
    try {
      return GOLDEN_Q.cases.map((c) => ({ c, out: P29Q_MODULES[c.module][c.fn](...goldenArg(c.args)) }));
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  const flatQ = (v) => (typeof v === 'string' ? v : Array.isArray(v) ? v.map(flatQ).join(' | ') : v && typeof v === 'object' ? Object.values(v).map(flatQ).join(' | ') : String(v));
  const keptQ = (english) => (english.match(/0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}|0x[0-9a-fA-F]{40}|Multisig [0-9] \([0-9]-of-[0-9]\)|qzv7hk2wmt\.eth|Account [0-9]|(?:Ethereum|Base|Arbitrum) Sepolia|eip155:[0-9]+|[0-9]+/g) ?? []);
  const spanishBad = spanishCases.filter(({ c, out }) => {
    const e = flatQ(c.out);
    const s = flatQ(out);
    if (sameInSpanishQ(c)) return s !== e;
    return s === e || !keptQ(e).every((k) => s.includes(k));
  });
  check('slice p29-Q: with Spanish active every golden case comes out in Spanish and keeps every address, name, network and number (the two ERC-721 tiles, spoken by their name alone, stay exactly as they are)',
    spanishBad.length === 0 && spanishCases.length === GOLDEN_Q.cases.length && spanishCases.filter(({ c }) => sameInSpanishQ(c)).length === 2,
    spanishBad.slice(0, 2).map(({ c, out }) => `${c.fn}: ${goldenSer(out).slice(0, 160)}`).join('; '));
  const sourceEs = (fn, ageMs) => spanishCases.find(({ c }) => c.fn === fn && c.args[0] && c.args[0].at === 1_800_000_000_000 - ageMs)?.out.source;
  check('slice p29-Q: in Spanish the two Risk overview source lines give the age in Spanish ("leída hace 5 min", "hace 3 h", "hace 9 días", "hace menos de un minuto"), and no source line says "ago"',
    sourceEs('approvalsSection', 310_000) === 'Fuente: la búsqueda de la pantalla Aprobaciones para Account 1 en Ethereum Sepolia, leída hace 5 min.' &&
      sourceEs('concentrationSection', 10_860_000) === 'Fuente: la pantalla Portafolio, leída hace 3 h.' &&
      sourceEs('concentrationSection', 9 * 86_400_000) === 'Fuente: la pantalla Portafolio, leída hace 9 días.' &&
      sourceEs('approvalsSection', 30_000) === 'Fuente: la búsqueda de la pantalla Aprobaciones para Account 1 en Ethereum Sepolia, leída hace menos de un minuto.' &&
      spanishCases.every(({ out }) => typeof out !== 'object' || !/\bago\b/.test(out.source)),
    `${sourceEs('approvalsSection', 310_000)} | ${sourceEs('concentrationSection', 10_860_000)}`);
  check('slice p29-Q: shownAge (what the source lines now use) gives exactly prices.ts describeAge in English at every boundary',
    [60_000, 119_999, 59 * 60_000 + 59_999, 3_600_000, 47 * 3_600_000 + 3_599_999, 48 * 3_600_000, 30 * 86_400_000].every((a) => P29P_PF.shownAge(a) === M_PRICES.describeAge(a)));
  const insSrc = read('src/wallet/insights.ts');
  const ageTextBody = (src) => { const at = src.indexOf('\nfunction ageText('); return at < 0 ? '' : src.slice(at, src.indexOf('\n}\n', at) + 2); };
  const ageTextOk = (src) => ageTextBody(src).includes(': shownAge(age);') && !/\bdescribeAge\b/.test(src.replace(/\/\*[\s\S]*?\*\//g, ''));
  check('slice p29-Q: insights.ts ageText goes through shownAge and the module no longer calls describeAge', ageTextOk(insSrc));
  // The Spanish of the spoken labels, exact.
  const exQ = (() => {
    I.setActiveLanguage('es');
    try {
      return {
        ms: spanishCases.find(({ c }) => c.fn === 'multisigSwitcherA11yLabel')?.out,
        noAddr: spanishCases.filter(({ c }) => c.fn === 'multisigSwitcherA11yLabel').at(-1)?.out,
        one: spanishCases.find(({ c }) => c.fn === 'nftTileSpokenLabel')?.out,
        hidden: spanishCases.find(({ c }) => c.fn === 'nftTileSpokenLabel' && c.args[2] === true)?.out,
        rationale: [P29Q_AR.contactScanRationale('Ethereum Sepolia'), P29Q_AR.contactScanRationale('Base Sepolia')],
        caption: I.t('send.aa.addressLabel', { label: 'Ethereum Sepolia' }),
        placeholders: [I.localize('For example Alice'), I.localize('Paste or type the address')],
      };
    } finally {
      I.setActiveLanguage('en');
    }
  })();
  check('slice p29-Q: in Spanish the switcher\'s multisig row keeps the name, the network and the short address, and speaks the Spanish visible line',
    exQ.ms === 'Multisig 2 (2-of-3), cuenta de firma múltiple en Ethereum Sepolia: las operaciones necesitan cofirmantes; solo redes de Ethereum, 0x944c…0d38' &&
      exQ.ms.includes(es['accounts.switcher.multisigLine'].replace(/^Firma múltiple: /, '')) && exQ.noAddr.endsWith(`, ${es['accounts.unknownAddress']}`), `${exQ.ms} | ${exQ.noAddr}`);
  check('slice p29-Q: in Spanish the NFT tile says "1 copia" and "importe oculto"', exQ.one === 'qzv7hk2wmt.eth, 1 copia' && exQ.hidden === 'qzv7hk2wmt.eth, importe oculto', `${exQ.one} | ${exQ.hidden}`);
  check('slice p29-Q: in Spanish the Contacts form reads "Dirección de Ethereum Sepolia", "Por ejemplo …" / "Pega o escribe la dirección", and one scanner sentence for both articles',
    exQ.caption === 'Dirección de Ethereum Sepolia' && exQ.placeholders[0] === es['contacts.field.name.placeholder'] && exQ.placeholders[1] === 'Pega o escribe la dirección' &&
      exQ.rationale[0] === 'Apunta la cámara al código QR de una dirección de Ethereum Sepolia. La cámara solo se usa para leer el código.' &&
      exQ.rationale[1] === 'Apunta la cámara al código QR de una dirección de Base Sepolia. La cámara solo se usa para leer el código.' &&
      I.translateFrom({ en, es }, 'es', 'contacts.scan.cameraRationaleAn', { network: 'X' }) === I.translateFrom({ en, es }, 'es', 'contacts.scan.cameraRationale', { network: 'X' }),
    JSON.stringify(exQ.rationale));
  // The scanner sentence is in-app text: the QR scanner renders it in its own modal and asks the system for the camera
  // with no text of its own (expo-camera 57's requestPermission takes no argument; the iOS prompt text is app.json's
  // cameraPermission, NSCameraUsageDescription).
  const qrSrc = read('src/components/QrScanner.tsx');
  check('slice p29-Q: the QR scanner shows its rationale as a Text in its own modal and requests the camera permission with no argument (the sentence never reaches the system prompt)',
    qrSrc.includes('<Text style={[styles.rationale, { color: theme.text }]}>{rationale}</Text>') && qrSrc.includes('onPress={() => void requestPermission()}') &&
      (qrSrc.match(/\{rationale\}/g) ?? []).length === 1 && !/requestPermission\([^)]/.test(qrSrc));
  // The NFTs intro: its smart-account label through localize, so the Spanish sentence ("Tu …, no está incluida") names a
  // feminine "cuenta inteligente" for each of the label's four forms.
  const lowerFirstQ = (x) => x.charAt(0).toLowerCase() + x.slice(1);
  const smartForms = [{ recovered: true, accountType: 'kernel-v3.3' }, { accountType: 'kernel-v3.3' }, { accountType: 'simple' }, { accountType: 'kernel-7702' }].map((x) => aa.smartAccountAddressLabel(x));
  const introEs = smartForms.map((l) => I.fill(es['nfts.smartNotIncluded'], { label: lowerFirstQ(I.localizeIn('es', l)), address: '0xABC' }));
  check('slice p29-Q: in Spanish the NFTs intro names "tu cuenta inteligente …, no está incluida" for each of the four smart-account labels, never "smart account"',
    introEs.every((x) => x.startsWith('Tu cuenta inteligente') && x.includes(', no está incluida') && !/smart account/i.test(x)), introEs[1]);

  // The Spanish corrections: no Spanish entry names a Settings section by its English name where es.ts has a Spanish one
  // (settings.language.shared names the screens in English on purpose: it says that shared texts do).
  // Each section's whole name, and its name without a closing parenthesis ("Account Abstraction"), when the Spanish
  // differs ("Apps (in-app browser)" counts whole, "Apps" alone does not: it is "Apps" in Spanish too).
  const bare = (x) => x.replace(/ \([^)]*\)$/, '');
  const sectionNames = Object.keys(en).filter((id) => id.startsWith('settings.section.'))
    .flatMap((id) => [[en[id], es[id]], [bare(en[id]), bare(es[id])]]).filter(([e, sp]) => e !== sp && e.length > 3).map(([e]) => e)
    .filter((n, i, a) => a.indexOf(n) === i);
  const englishSectionIn = (table) => Object.entries(table).filter(([id]) => id !== 'settings.language.shared')
    .flatMap(([id, v]) => sectionNames.filter((n) => new RegExp(`(?:→|\\ben|\\bde|\\bsección)\\s+${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(v)).map((n) => `${id}: ${n}`));
  check(`slice p29-Q: no Spanish entry names a Settings section in English after "→", "en", "de" or "sección" (${sectionNames.length} English section names checked)`,
    englishSectionIn(es).length === 0 && sectionNames.includes('Records backup') && sectionNames.includes('Account Abstraction'), englishSectionIn(es).join('; '));
  check('slice p29-Q: the corrected entries name the sections as es.ts does ("Copia de seguridad de los registros", "Abstracción de cuentas")',
    es['activity.note.privacy'].includes('(Ajustes → Copia de seguridad de los registros)') && es['settings.section.recordsBackup'] === 'Copia de seguridad de los registros' &&
      es['upgrade.needsBundler'].includes('(Ajustes → Abstracción de cuentas)') && es['settings.section.aa'].startsWith('Abstracción de cuentas') &&
      ['settings.dev.testNetworkHint', 'settings.dev.testNetworkHintNoSimple'].every((id) => es[id].includes('La sección Abstracción de cuentas') && !es[id].includes('Account Abstraction')) &&
      es['settings.customNote.testSmart'].includes('pega una fábrica en Abstracción de cuentas'));

  // The screens that render the moved texts.
  const screensQ = { contacts: read('src/screens/ContactsScreen.tsx'), app: read('App.tsx'), nfts: read('src/screens/NftsScreen.tsx'), sw: read('src/components/AccountSwitcher.tsx') };
  const screensOkQ = (s) =>
    s.contacts.includes("placeholder={tx('For example Alice')}") && s.contacts.includes("placeholder={tx('Paste or type the address')}") &&
    (s.contacts.match(/fieldLabel\('contact-address', t\('send\.aa\.addressLabel', \{ label: addNetwork\?\.network\.label \?\? '' \}\)\)/g) ?? []).length === 3 &&
    !s.contacts.includes("network.label ?? ''} address`") && s.contacts.includes("rationale={contactScanRationale(addNetwork?.network.label ?? '')}") &&
    !s.contacts.includes('englishIndefiniteArticle') &&
    s.app.includes("<Stack.Screen name=\"Contacts\" component={ContactsScreen} options={{ title: tx('Contacts') }} />") &&
    s.nfts.includes('lowerFirst(localize(smartAccountAddressLabel(smartInfo)))') && s.nfts.includes('accessibilityLabel={nftTileSpokenLabel(nft, evmChain.caip2, hideAmounts)}') &&
    s.sw.includes('? { accessibilityLabel: multisigSwitcherA11yLabel(item) }');
  check('slice p29-Q: the screens render the moved texts through the accessor (the Contacts title, placeholders, caption and scanner sentence, the NFTs intro label, the tile and multisig row labels)',
    screensOkQ(screensQ));

  // Mutants.
  caughtP29Q('a p29-Q English entry changed by one character (the plural copies)',
    fixtureProblems({ ...en, 'nfts.tile.spokenCopies': '{name}, {count} copy' }, FIXTURE).some((x) => x.startsWith('nfts.tile.spokenCopies:')));
  const esMissingQ = { ...es };
  delete esMissingQ['contacts.field.pasteOrTypeAddress'];
  caughtP29Q('a p29-Q Spanish draft missing (the address placeholder)', !P29Q.every((id) => draftOk(en, esMissingQ, id)));
  caughtP29Q('a p29-Q Spanish template that dropped its placeholder (the multisig row\'s address)',
    !P29Q.every((id) => draftOk(en, { ...es, 'multisig.switcher.spokenRowLabel': es['multisig.switcher.spokenRowLabel'].replace(', {address}', '') }, id)));
  caughtP29Q('a loose entry after the p29-Q block', !blockQ(enSrcQ.replace('  // ---- END slice p29-Q ----\n', "  // ---- END slice p29-Q ----\n  'x.loose': 'Loose',\n")));
  const driftedQ = GOLDEN_Q.cases.find((c) => c.fn === 'multisigSwitcherA11yLabel');
  caughtP29Q('a module whose English drifted from 95ee0e2 (a golden case one character off)', (await goldenProblems([{ ...driftedQ, out: `${driftedQ.out}x` }], P29Q_MODULES)).length === 1);
  caughtP29Q('a Spanish case that lost the short address (the multisig row)', !keptQ(driftedQ.out).every((k) => exQ.ms.replace('0x944c…0d38', 'su dirección').includes(k)));
  caughtP29Q('the multisig row\'s entry no longer holding the visible line (a co-signer word changed)',
    !reusedOk({ ...en, 'multisig.switcher.spokenRowLabel': en['multisig.switcher.spokenRowLabel'].replace('co-signers', 'cosigners') }));
  caughtP29Q('insights.ts ageText back on describeAge (the "5 min ago" the pass heard)',
    !ageTextOk(insSrc.replace(": shownAge(age);", ': describeAge(age);').replace("import { formatMoney,", "import { describeAge } from './prices.ts';\nimport { formatMoney,")));
  caughtP29Q('a Spanish entry naming "Records backup" again', englishSectionIn({ ...es, 'activity.note.privacy': es['activity.note.privacy'].replace('Copia de seguridad de los registros', 'Records backup') }).length === 1);
  caughtP29Q('the Contacts name placeholder a bare literal again', !screensOkQ({ ...screensQ, contacts: screensQ.contacts.replace("placeholder={tx('For example Alice')}", 'placeholder="For example Alice"') }));
  caughtP29Q('the NFTs intro without localize (the "Tu smart account" the pass saw)',
    !screensOkQ({ ...screensQ, nfts: screensQ.nfts.replace('lowerFirst(localize(smartAccountAddressLabel(smartInfo)))', 'lowerFirst(smartAccountAddressLabel(smartInfo))') }));
}
check(`slice p29-Q: at least five mutants of its own, all caught (${P29Q_CAUGHT} of ${P29Q_MUTANTS})`, P29Q_MUTANTS >= 5 && P29Q_CAUGHT === P29Q_MUTANTS);

// Table mutants: the same checks, run on broken copies of the tables.
{
  const esBroken = { ...es, 'home.token.send': 'Enviar' };
  caught('a Spanish entry that dropped its placeholder', placeholders(en['home.token.send']).join() !== placeholders(esBroken['home.token.send']).join());
  const esMissing = { ...es };
  delete esMissing['inbox.empty'];
  caught('a Spanish table missing an id', EN_IDS.some((id) => typeof esMissing[id] !== 'string'));
  const fixtureBadBefore = { ...FIXTURE, changed: { ...FIXTURE.changed, 'activity.note.privacy': { ...FIXTURE.changed['activity.note.privacy'], before: 'Notes are kept only on this phone.' } } };
  caught('a changed entry whose "before" is not the text at the base commit (a silent rewrite of history)', fixtureProblems(en, fixtureBadBefore).length === 1);
  const enChanged = { ...en, 'home.manageTokens': 'Manage Tokens' };
  caught('an English entry changed by one character (no longer the text before)', fixtureProblems(enChanged, FIXTURE).length === 1);
  const enExtra = { ...en, 'home.unusedThing': 'A sentence no screen shows.' };
  caught('an unused id added to the table', unusedIds(enExtra, SCANS).includes('home.unusedThing') && fixtureProblems(enExtra, FIXTURE).length === 1);
}
check(`at least six mutants, all caught (${mutantsCaught} of ${mutants + 5} including the table mutants)`, mutants + 5 >= 6 && mutantsCaught === mutants + 5);
check(`phase 23 item 8: at least three mutants of its own, all caught (${ITEM8_CAUGHT} of ${ITEM8_MUTANTS})`, ITEM8_MUTANTS >= 3 && ITEM8_CAUGHT === ITEM8_MUTANTS);

console.log(`\ncheck-i18n: ${passed} passed, ${failed} failed (${mutants + 5 + ITEM8_MUTANTS + THIRD_MUTANTS + FOURTH_MUTANTS + FIFTH_MUTANTS + PERIOD_MUTANTS + SIXTH_MUTANTS + P29K_MUTANTS + P29L_MUTANTS + P29M_MUTANTS + P29N_MUTANTS + P29P_MUTANTS + P29Q_MUTANTS} mutants)`);
if (failed > 0) process.exit(1);

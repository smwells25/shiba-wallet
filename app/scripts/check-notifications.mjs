// Local reminders (phase 17 item 2), entirely OFFLINE: the preference
// (src/config/prefs.ts), the planning and the controller in
// src/wallet/notifications.ts driven through a fake of the native layer
// (permission state, Android channels, a scheduled-request map keyed by
// identifier as the installed library keeps it), the read helpers added to
// recurring.ts and inheritance.ts, the lock-screen content rule as a
// property check over generated records, and the wiring (App.tsx,
// SettingsScreen.tsx, the import rule that keeps expo-notifications' push
// code and its Expo Go throw out of the bundle; source checks).
//
// Run from the app directory:
//
//   export PATH="$HOME/.nvm/versions/node/v24.21.0/bin:$PATH"
//   node scripts/check-notifications.mjs

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve as resolvePath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { serializeSessionKeyGrant } from '@shiba-wallet/chains-evm';
import { DEFAULT_PREFS, loadPrefs, savePrefs } from '../src/config/prefs.ts';
import {
  CHANNEL_PAYMENTS,
  CHANNEL_SECURITY,
  NOTIFICATIONS_EXPO_GO_TEXT,
  NOTIFICATIONS_LOAD_FAILED_TEXT,
  NOTIFICATIONS_REFUSED_TEXT,
  NOTIFICATIONS_UNAVAILABLE_TEXT,
  NOTIFICATION_ERROR_MAX_LENGTH,
  NotificationModuleMissingError,
  NOTIFICATIONS_SECTION_TITLE,
  NOTIFICATIONS_STORE_KEY,
  NOTIFICATION_ID_PREFIX,
  RECURRING_ID_PREFIX,
  TAKEOVER_ID_PREFIX,
  createNotificationCenter,
  describeNotificationError,
  describeNotificationsStatus,
  planRecurringSync,
  planTakeoverAlerts,
  recurringDueContent,
  recurringNotificationId,
  recurringReminderAt,
  recurringTermsReminderAt,
  FOREGROUND_BEHAVIOR,
  walletIdentifierOf,
  requestReminderSync,
  onReminderSyncRequest,
  screenFromNotificationData,
  takeoverContent,
  takeoverNotificationId,
} from '../src/wallet/notifications.ts';
import { loadSessions, saveSessionRecord } from '../src/wallet/sessions.ts';
import { buildSubscription, subscriptionTokenChoices } from '../src/wallet/subscriptions.ts';
import {
  findDueRecurringPayments,
  readRecurringDueStates,
  recurringDueState,
  recurringEndsAt,
  recurringGrantFor,
  recurringMeta,
} from '../src/wallet/recurring.ts';
import { INHERITANCE_STORE_KEY, listFoundTakeoverApprovals } from '../src/wallet/inheritance.ts';
import { lightTheme } from '../src/theme-palette.ts';
import { NOTIFICATION_ICON_PATH, NOTIFICATION_ICON_SIZE, decodePng, renderNotificationIcon } from './make-notification-icon.mjs';
import { appSource } from './source-query.mjs';
import { translateIn } from '../src/i18n/index.ts';

// The settings section's sentences and the notifications' words live in the
// string table; what the wallet posts and hands on is English.
const en = (key) => translateIn('en', key);
import { composedText } from './screen-parts.mjs';
import { checkFailuresOnStdout as check, failed, passed } from './harness.mjs';

const appDir = new URL('..', import.meta.url).pathname;
const read = (rel) => readFileSync(join(appDir, rel), 'utf8');

function memoryStore() {
  const map = new Map();
  return {
    map,
    async getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    async setItem(k, v) {
      map.set(k, v);
    },
  };
}

const M = 'eip155:11155111';
const OWNER = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94';
const ACCOUNT = '0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42';
const SESSION_KEY = '0x484B87B8D4D73d88ccF7D39C006cC1b078384640';
const DAY = 86_400;
const S = 1_800_000_000;

/** Deterministic pseudo-random numbers (no Math.random: the run is reproducible). */
function rng(seed) {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}
const rand = rng(20261010);
const hex = (n) => Array.from({ length: n }, () => Math.floor(rand() * 16).toString(16)).join('');
const randomAddress = () => `0x${hex(40)}`;

const choices = subscriptionTokenChoices(M, 'test ETH');

/** A real recurring record (the same builders as the Sessions screen), as stored after a confirmed set-up. */
function recurringRecord({
  payee = '0x69F0EC265702D0891b0AEF8e79ddDC3277ef7E8a',
  amount = '0.0001',
  periodSeconds = DAY,
  payments = '3',
  start = S,
  permissionId = `0x${hex(8)}`,
  label = 'Recurring payment',
  choice = choices[0],
  account = ACCOUNT,
  owner = OWNER,
  localStatus = 'installed',
  keyHeld = true,
} = {}) {
  const sub = buildSubscription(
    { merchant: payee, choice, amount, periodSeconds, payments, feeBudget: '0.01', label: 'Terms' },
    { now: start, account, testnet: true },
  );
  const grant = recurringGrantFor(sub, SESSION_KEY, { account, now: start });
  return {
    chain: M,
    account,
    owner,
    accountIndex: 0,
    accountKind: 'kernel-v3.3',
    permissionId: permissionId.toLowerCase(),
    policyCount: 4,
    grant: serializeSessionKeyGrant(grant),
    label,
    source: 'recurring',
    dappUrl: null,
    createdAt: start * 1000,
    installMode: 'explicit',
    keyHeld,
    installUserOpHash: null,
    revokeUserOpHash: null,
    localStatus,
    subscription: recurringMeta(sub, choice),
  };
}

/** A status as readSubscriptionStatus returns it (only the fields recurringDueState reads). */
function status(over = {}) {
  return {
    kind: 'ok',
    state: { rateLimitStatus: 'live', remainingPulls: 3, nextSlotAt: S, intervalSeconds: DAY, feeBudgetLeftWei: 10n ** 16n, validUntil: S + 4 * DAY, ...over },
    next: { kind: 'now' },
  };
}

/**
 * A fake of the native layer. Scheduled requests live in a Map keyed by
 * identifier (the installed library stores them that way:
 * SharedPreferencesNotificationsStore on Android, and a request with the
 * same identifier replaces the earlier one), `shown` collects every
 * presentation, `log` the call order.
 */
function fakeNative({ permission = { granted: false, canAskAgain: true }, grantOnRequest = true, platform = 'android' } = {}) {
  const n = {
    platform,
    perm: { ...permission },
    scheduled: new Map(),
    shown: [],
    channels: new Map(),
    log: [],
    requests: 0,
    async getPermission() {
      n.log.push('getPermission');
      return { ...n.perm };
    },
    async requestPermission() {
      n.log.push('requestPermission');
      n.requests += 1;
      n.perm = grantOnRequest ? { granted: true, canAskAgain: true } : { granted: false, canAskAgain: false };
      return { ...n.perm };
    },
    async ensureChannels(list) {
      n.log.push('ensureChannels');
      for (const c of list) n.channels.set(c.id, c);
    },
    async schedule(req) {
      n.log.push(`schedule:${req.identifier}`);
      if (req.at === null) n.shown.push(req);
      else n.scheduled.set(req.identifier, req);
    },
    async cancel(id) {
      n.log.push(`cancel:${id}`);
      n.scheduled.delete(id);
    },
    // The tray: shown notifications by the identifier the system lists
    // (the request identifier; ExpoPresentationDelegate.kt posts with it as
    // the tag), so a dismiss by that identifier removes exactly that one.
    presented: new Map(),
    dismissed: [],
    async dismiss(id) {
      n.log.push(`dismiss:${id}`);
      n.dismissed.push(id);
      n.presented.delete(id);
    },
    async scheduledIdentifiers() {
      return [...n.scheduled.keys()];
    },
    async presentedIdentifiers() {
      return [...n.presented.keys()];
    },
    /** The alarm fires: the request leaves the schedule and is shown in the tray. */
    fire(id) {
      const req = n.scheduled.get(id);
      n.scheduled.delete(id);
      n.presented.set(id, req ?? { identifier: id });
    },
    lastResponseData: () => null,
    clearLastResponse: () => {},
    onResponse: () => ({ remove() {} }),
  };
  return n;
}

function centerWith(native, { store = memoryStore(), now = () => S, failLoads = 0 } = {}) {
  const counter = { loads: 0, failLoads };
  const center = createNotificationCenter({
    loadNative: async () => {
      counter.loads += 1;
      if (counter.failLoads > 0) {
        counter.failLoads -= 1;
        // What loadNotificationsNative throws when requireOptionalNativeModule
        // returns null (a build without the module).
        throw new NotificationModuleMissingError(['ExpoNotificationScheduler']);
      }
      return native;
    },
    store,
    now,
  });
  return { center, counter, store };
}

// ---------------------------------------------------------------------------
console.log('check-notifications: the preference (default OFF)');
// ---------------------------------------------------------------------------
{
  check('DEFAULT_PREFS.notifications is false', DEFAULT_PREFS.notifications === false);
  const fresh = memoryStore();
  check('nothing stored: off', (await loadPrefs(fresh)).notifications === false);
  for (const [label, stored] of [['"yes"', 'yes'], ['1', 1], ['null', null], ['an object', { on: true }], ['"true"', 'true']]) {
    const s = memoryStore();
    await s.setItem('shiba-wallet.prefs.v1', JSON.stringify({ notifications: stored }));
    const p = await loadPrefs(s);
    check(`stored ${label}: off (only an explicit true turns reminders on)`, p.notifications === false);
  }
  const s = memoryStore();
  await savePrefs({ notifications: true }, s);
  check('saved true reads back on', (await loadPrefs(s)).notifications === true);
  await savePrefs({ notifications: false }, s);
  check('saved false reads back off', (await loadPrefs(s)).notifications === false);
  const prefsSrc = read('src/config/prefs.ts');
  // Since phase 21 prefs.ts declares its key through the storage seam
  // (store-keys.ts STORE_KEYS.prefs, device scope) instead of a literal.
  check('the prefs key used above is the real one (through the storage seam)',
    prefsSrc.includes('STORE_KEYS.prefs.name') && !prefsSrc.includes("'shiba-wallet.prefs.v1'") && s.map.has('shiba-wallet.prefs.v1'));
}

// ---------------------------------------------------------------------------
console.log('check-notifications: copy and the lock-screen content rule');
// ---------------------------------------------------------------------------
{
  check('section title and switch label', NOTIFICATIONS_SECTION_TITLE === 'Notifications' && en('settings.notifications.switch') === 'Remind me when something is due');
  check('the note says what is scheduled (recurring payments, takeover alerts) and that nothing is sent',
    en('settings.notifications.what').includes('recurring payments falls due') && en('settings.notifications.what').includes('recovery of one of your accounts') &&
      en('settings.notifications.what').includes('A reminder never sends anything'));
  check('the privacy note: on this phone, no service, nothing leaves the device, kind of event only',
    en('settings.notifications.privacy').includes('No notification service is used') && en('settings.notifications.privacy').includes('nothing about them leaves the device') &&
      en('settings.notifications.privacy').includes('never an amount, an address or a name'));
  check('the limits note names force stop, merchant subscriptions and auto-lock as not included',
    en('settings.notifications.limits').includes('force stop') && en('settings.notifications.limits').includes('merchant subscriptions') && en('settings.notifications.limits').includes('auto-lock reminders'));
  const r = recurringDueContent();
  const t = takeoverContent();
  check('recurring reminder content (exact)',
    r.title === 'Recurring payment due' && r.body === 'A recurring payment is due. Open the wallet to review it; nothing is sent until you confirm it.' &&
      JSON.stringify(r.data) === JSON.stringify({ screen: 'Sessions', kind: 'recurring-due' }));
  check('takeover alert content (exact)',
    t.title === 'Account recovery started' &&
      t.body === 'Someone started a recovery of one of your accounts. Open the wallet to review it, and veto it if you did not expect it.' &&
      JSON.stringify(t.data) === JSON.stringify({ screen: 'Inheritance', kind: 'takeover' }));
  const clean = (text) => !/[0-9]/.test(text) && !/0x/i.test(text);
  check('no digit and no "0x" in any title or body', [r.title, r.body, t.title, t.body].every(clean));
  check('the content functions take no record (nothing from a record can reach them)', recurringDueContent.length === 0 && takeoverContent.length === 0);
  check('status sentences', describeNotificationsStatus({ state: 'off' }) === 'Reminders are off. Nothing is scheduled.' &&
    describeNotificationsStatus({ state: 'on' }) === 'Reminders are on.' && describeNotificationsStatus({ state: 'blocked' }) === en('settings.notifications.denied') &&
    describeNotificationsStatus({ state: 'unavailable', cause: 'missing', detail: 'X' }) === `${NOTIFICATIONS_UNAVAILABLE_TEXT} Technical detail: X`);
  check('tap routing: only Sessions and Inheritance are opened',
    screenFromNotificationData({ screen: 'Sessions' }) === 'Sessions' && screenFromNotificationData({ screen: 'Inheritance' }) === 'Inheritance' &&
      screenFromNotificationData({ screen: 'Send' }) === null && screenFromNotificationData({ screen: 'Settings' }) === null &&
      screenFromNotificationData(null) === null && screenFromNotificationData('Sessions') === null);

  // Property check: generated records with amounts, payees, names and labels;
  // everything the center hands to the native layer must stay free of them.
  const native = fakeNative({ permission: { granted: true, canAskAgain: true } });
  const { center } = centerWith(native, { now: () => S - 10 * DAY });
  const names = ['Alice', 'Bob Smith', 'Landlord', 'Mum', 'Zoë', 'ACME GmbH'];
  const amounts = ['0.0001', '0.25', '1', '12.5', '0.003', '42'];
  const states = [];
  const secrets = [];
  for (let i = 0; i < 40; i++) {
    const name = names[i % names.length];
    const payee = randomAddress();
    const amount = amounts[Math.floor(rand() * amounts.length)];
    const rec = recurringRecord({ payee, amount, label: `Pay ${name} ${amount}`, periodSeconds: (1 + Math.floor(rand() * 30)) * DAY, start: S + i * 3600 });
    secrets.push(name, payee.toLowerCase(), payee.slice(2, 10).toLowerCase(), amount, rec.permissionId, rec.account.toLowerCase(), rec.owner.toLowerCase());
    states.push({ record: rec, due: recurringDueState(rec, status({ nextSlotAt: S + i * 3600 }), S - 10 * DAY) });
  }
  await center.syncRecurring({ enabled: true, records: states.map((s) => s.record), states });
  const found = Array.from({ length: 10 }, () => ({ chain: M, account: randomAddress(), proposalHash: `0x${hex(64)}` }));
  for (const f of found) secrets.push(f.account.toLowerCase(), f.proposalHash.slice(2, 14));
  await center.observeTakeovers({ enabled: true, found, looking: false });
  const handed = [...native.scheduled.values(), ...native.shown];
  check('property: 40 reminders and 10 alerts were handed to the native layer', native.scheduled.size === 40 && native.shown.length === 10, `${native.scheduled.size}/${native.shown.length}`);
  const leaks = [];
  for (const req of handed) {
    const visible = `${req.content.title}\n${req.content.body}`.toLowerCase();
    if (!clean(visible)) leaks.push(`digit/0x: ${visible}`);
    for (const s of secrets) if (visible.includes(String(s).toLowerCase())) leaks.push(`${s} in content`);
    const dataKeys = Object.keys(req.content.data).sort().join(',');
    if (dataKeys !== 'kind,screen') leaks.push(`data keys ${dataKeys}`);
    const data = JSON.stringify(req.content.data).toLowerCase();
    if (/0x|[0-9]/.test(data)) leaks.push(`data ${data}`);
    for (const s of secrets) if (req.identifier.toLowerCase().includes(String(s).toLowerCase()) && String(s).length >= 6) leaks.push(`${s} in identifier`);
  }
  check('property: no title, body or data carries a digit, "0x", an amount, an address, a name or a payee; identifiers carry no address or id', leaks.length === 0, leaks.slice(0, 3).join(' | '));
}

// ---------------------------------------------------------------------------
console.log('check-notifications: identifiers');
// ---------------------------------------------------------------------------
{
  const a = recurringRecord({ permissionId: '0x0a0b0c0d' });
  const b = recurringRecord({ permissionId: '0x0a0b0c0e' });
  const idA = recurringNotificationId(a);
  check('scheme: shiba-wallet.recurring.<8 hex scope>.<16 hex record>', /^shiba-wallet\.recurring\.[0-9a-f]{8}\.[0-9a-f]{16}$/.test(idA), idA);
  check('stable: the same record gives the same identifier (also with other letter case)',
    idA === recurringNotificationId({ ...a }) && idA === recurringNotificationId({ ...a, account: a.account.toUpperCase().replace('0X', '0x'), permissionId: a.permissionId.toUpperCase().replace('0X', '0x') }));
  check('different payments give different identifiers', idA !== recurringNotificationId(b));
  check('the same network + owner share the scope part; another owner does not',
    idA.split('.')[2] === recurringNotificationId(b).split('.')[2] && idA.split('.')[2] !== recurringNotificationId({ ...a, owner: '0x16DA000000000000000000000000000000000C5C' }).split('.')[2]);
  const t = takeoverNotificationId({ chain: M, account: ACCOUNT, proposalHash: `0x${'ab'.repeat(32)}` });
  check('takeover scheme: shiba-wallet.takeover.<16 hex>', /^shiba-wallet\.takeover\.[0-9a-f]{16}$/.test(t) && t.startsWith(TAKEOVER_ID_PREFIX) && t.startsWith(NOTIFICATION_ID_PREFIX), t);
  check('every prefix is under the wallet prefix', RECURRING_ID_PREFIX.startsWith(NOTIFICATION_ID_PREFIX) && TAKEOVER_ID_PREFIX.startsWith(NOTIFICATION_ID_PREFIX));
}

// ---------------------------------------------------------------------------
console.log('check-notifications: when a recurring reminder fires');
// ---------------------------------------------------------------------------
{
  const rec = recurringRecord({ periodSeconds: DAY, payments: '3', start: S });
  const end = recurringEndsAt(rec);
  check('the installed grant ends one period after the terms (grace)', end === S + 4 * DAY, String(end - S));
  const later = recurringDueState(rec, status(), S - 100);
  check('before the first slot: at the slot', later.kind === 'later' && recurringReminderAt(rec, later, S - 100) === S);
  const due = recurringDueState(rec, status(), S + 10);
  check('one payment due now: the reminder is for the NEXT slot (the banner shows the open one)', due.kind === 'due' && recurringReminderAt(rec, due, S + 10) === S + DAY);
  const catchUp = recurringDueState(rec, status(), S + DAY + 10);
  check('two open (one missed): the reminder is for the third slot', catchUp.kind === 'due' && catchUp.openSlots === 2 && recurringReminderAt(rec, catchUp, S + DAY + 10) === S + 2 * DAY);
  const allOpen = recurringDueState(rec, status(), S + 2 * DAY + 10);
  check('every remaining payment already open: no reminder', allOpen.kind === 'due' && allOpen.openSlots === 3 && recurringReminderAt(rec, allOpen, S + 2 * DAY + 10) === null);
  const lastLeft = recurringDueState(rec, status({ remainingPulls: 1, nextSlotAt: S + 2 * DAY }), S + 2 * DAY + 10);
  check('the last payment due now: no reminder after it', lastLeft.kind === 'due' && recurringReminderAt(rec, lastLeft, S + 2 * DAY + 10) === null);
  const done = recurringDueState(rec, status({ remainingPulls: 0, nextSlotAt: S + 3 * DAY }), S + 10);
  check('completed (all sent): none', done.kind === 'completed' && recurringReminderAt(rec, done, S + 10) === null);
  const revoked = recurringDueState(rec, status({ rateLimitStatus: 'deprecated' }), S);
  check('inactive on-chain: none', revoked.kind === 'inactive' && recurringReminderAt(rec, revoked, S) === null);
  check('unknown / not ready / read failed: none',
    recurringReminderAt(rec, { kind: 'unknown', reason: 'x' }, S) === null &&
      recurringReminderAt(rec, recurringDueState({ ...rec, keyHeld: false }, status(), S), S) === null && recurringReminderAt(rec, null, S) === null);
  check('never at or before now', recurringReminderAt(rec, { kind: 'later', at: S, remaining: 3, sent: 0, total: 3, feeBudgetLeftWei: 0n }, S) === null);
  const lateSlot = { kind: 'due', since: S + 3 * DAY + 100, openSlots: 1, remaining: 2, sent: 1, total: 3, feeBudgetLeftWei: 0n };
  check('a next slot after the grant ends: none', recurringReminderAt(rec, lateSlot, S + 3 * DAY + 200) === null);
}

// ---------------------------------------------------------------------------
console.log('check-notifications: planning recurring reminders');
// ---------------------------------------------------------------------------
{
  const a = recurringRecord({ permissionId: '0x00000001' });
  const b = recurringRecord({ permissionId: '0x00000002' });
  const ida = recurringNotificationId(a);
  const idb = recurringNotificationId(b);
  const foreign = 'other-app.reminder';
  const now = S - 100;
  const plan = planRecurringSync({ scheduled: [], records: [a, b], states: [{ record: a, due: recurringDueState(a, status(), now) }, { record: b, due: null }], now });
  check('schedules a "later" payment at its slot; a failed read schedules nothing', plan.schedule.length === 1 && plan.schedule[0].identifier === ida && plan.schedule[0].at === S && plan.cancel.length === 0);
  const keep = planRecurringSync({ scheduled: [ida, idb, foreign], records: [a, b], states: [{ record: b, due: null }], now });
  check('a failed read leaves the existing reminder in place; nothing outside the wallet prefix is touched', keep.cancel.length === 0 && keep.schedule.length === 0);
  const revokedPlan = planRecurringSync({ scheduled: [ida, idb], records: [{ ...a, localStatus: 'revoked' }, b], states: [], now });
  check('revoked locally: cancelled without any network read', JSON.stringify(revokedPlan.cancel) === JSON.stringify([ida]) && revokedPlan.schedule.length === 0);
  const forgot = planRecurringSync({ scheduled: [ida, idb], records: [b], states: [], now });
  check('forgotten (record gone): cancelled', JSON.stringify(forgot.cancel) === JSON.stringify([ida]));
  const keyGone = planRecurringSync({ scheduled: [ida], records: [{ ...a, keyHeld: false }], states: [], now });
  check('payment key gone: cancelled', JSON.stringify(keyGone.cancel) === JSON.stringify([ida]));
  const revoking = planRecurringSync({ scheduled: [ida], records: [{ ...a, localStatus: 'revoking' }], states: [], now });
  check('revoke in progress: cancelled', JSON.stringify(revoking.cancel) === JSON.stringify([ida]));
  const completed = planRecurringSync({
    scheduled: [ida],
    records: [a],
    states: [{ record: a, due: recurringDueState(a, status({ remainingPulls: 0, nextSlotAt: S + 3 * DAY }), now) }],
    now,
  });
  check('completed on-chain: cancelled', JSON.stringify(completed.cancel) === JSON.stringify([ida]) && completed.schedule.length === 0);
  const subscription = { ...a, source: 'subscription' };
  const merchant = planRecurringSync({ scheduled: [], records: [subscription], states: [{ record: subscription, due: { kind: 'later', at: S, remaining: 1, sent: 0, total: 1, feeBudgetLeftWei: 0n } }], now });
  check('a merchant subscription never gets a reminder (that is the merchant’s job)', merchant.schedule.length === 0);
  const dup = planRecurringSync({ scheduled: [], records: [a], states: [{ record: a, due: recurringDueState(a, status(), now) }, { record: { ...a }, due: recurringDueState(a, status(), now) }], now });
  check('the same payment listed twice is planned once', dup.schedule.length === 1);

  // Duress wallet (docs/DURESS_WALLET.md section 5.2): each wallet's
  // reminders carry its own identifiers, so a second wallet's session never
  // cancels or schedules the first one's (and the reverse).
  const seam = await import('../src/wallet/store-keys.ts');
  const { priceAlertNotificationId } = await import('../src/wallet/notifications.ts');
  const DECOY = { id: 'second', keyPrefix: 'w2' };
  const primaryIds = { rec: ida, take: takeoverNotificationId({ chain: M, account: ACCOUNT, proposalHash: `0x${'cd'.repeat(32)}` }), price: priceAlertNotificationId('eth|above|3000') };
  check('primary wallet: the identifiers are exactly as before (no prefix added)',
    primaryIds.rec.startsWith('shiba-wallet.recurring.') && primaryIds.take.startsWith('shiba-wallet.takeover.') && primaryIds.price.startsWith('shiba-wallet.price-alert.'));
  let decoyIds;
  let decoyPlan;
  let decoyKeep;
  try {
    seam.setActiveStoreProfile(DECOY);
    decoyIds = { rec: recurringNotificationId(a), take: takeoverNotificationId({ chain: M, account: ACCOUNT, proposalHash: `0x${'cd'.repeat(32)}` }), price: priceAlertNotificationId('eth|above|3000') };
    // The decoy has no records: the primary's scheduled and shown reminders are not its own, so nothing is cancelled or dismissed.
    decoyPlan = planRecurringSync({ scheduled: [ida, idb], presented: [ida], records: [], states: [], now });
    decoyKeep = planRecurringSync({ scheduled: [decoyIds.rec], records: [], states: [], now });
  } finally {
    seam.setActiveStoreProfile(seam.PRIMARY_STORE_PROFILE);
  }
  check('second wallet: every identifier carries its profile (shiba-wallet.profile-w2.<kind>.), still under the one root the wallet ever cancels by',
    decoyIds.rec === `shiba-wallet.profile-w2.recurring.${ida.slice('shiba-wallet.recurring.'.length)}` &&
      decoyIds.take === `shiba-wallet.profile-w2.takeover.${primaryIds.take.slice('shiba-wallet.takeover.'.length)}` &&
      decoyIds.price === `shiba-wallet.profile-w2.price-alert.${primaryIds.price.slice('shiba-wallet.price-alert.'.length)}` &&
      Object.values(decoyIds).every((id) => id.startsWith(NOTIFICATION_ID_PREFIX)));
  check('second wallet: its planner leaves the first wallet\'s scheduled and shown reminders alone', decoyPlan.cancel.length === 0 && decoyPlan.dismiss.length === 0 && decoyPlan.schedule.length === 0);
  check('…and cancels its own reminder whose record is gone', JSON.stringify(decoyKeep.cancel) === JSON.stringify([decoyIds.rec]));
  const primaryPlan = planRecurringSync({ scheduled: [ida, decoyIds.rec], presented: [decoyIds.rec], records: [a], states: [], now });
  check('first wallet: its planner leaves the second wallet\'s reminders alone', !primaryPlan.cancel.includes(decoyIds.rec) && primaryPlan.dismiss.length === 0);
}

// ---------------------------------------------------------------------------
console.log('check-notifications: nothing while off');
// ---------------------------------------------------------------------------
{
  const native = fakeNative({ permission: { granted: true, canAskAgain: true } });
  const { center, counter, store } = centerWith(native);
  const rec = recurringRecord();
  await center.syncRecurring({ enabled: false, records: [rec], states: [{ record: rec, due: recurringDueState(rec, status(), S - 100) }] });
  await center.observeTakeovers({ enabled: false, found: [{ chain: M, account: ACCOUNT, proposalHash: `0x${'11'.repeat(32)}` }], looking: false });
  check('sync and observe with reminders off: the native module is not even loaded, nothing scheduled or shown',
    counter.loads === 0 && native.scheduled.size === 0 && native.shown.length === 0 && native.log.length === 0);
  await center.cleanupIfOff();
  check('cleanup with nothing ever scheduled: no load, no write', counter.loads === 0 && !store.map.has(NOTIFICATIONS_STORE_KEY));
  check('nothing scheduled after the off-path at all', native.scheduled.size === 0);
}

// ---------------------------------------------------------------------------
console.log('check-notifications: turning on (permission once; channels first)');
// ---------------------------------------------------------------------------
{
  const native = fakeNative({ permission: { granted: false, canAskAgain: true } });
  const { center } = centerWith(native);
  const first = await center.enable({ found: [] });
  check('first enable: granted after one request', first.ok === true && native.requests === 1);
  check('Android: both channels created BEFORE the permission request (docs: the Android 13 prompt needs a channel)',
    native.log.indexOf('ensureChannels') !== -1 && native.log.indexOf('ensureChannels') < native.log.indexOf('requestPermission') &&
      native.channels.get('payments-due')?.importance === 'default' && native.channels.get('security-alerts')?.importance === 'high' &&
      CHANNEL_PAYMENTS.name === 'Payments due' && CHANNEL_SECURITY.name === 'Security alerts');
  const second = await center.enable({ found: [] });
  check('enabling again does not ask again', second.ok === true && native.requests === 1);

  const denied = fakeNative({ permission: { granted: false, canAskAgain: true }, grantOnRequest: false });
  const d = centerWith(denied);
  const out = await d.center.enable({ found: [] });
  check('refused: not ok (reason denied), nothing scheduled', out.ok === false && out.reason === 'denied' && denied.scheduled.size === 0 && d.center.status()?.state === 'blocked');
  const again = await d.center.enable({ found: [] });
  check('after a refusal the system no longer allows asking: no second prompt', again.ok === false && denied.requests === 1);

  const missing = fakeNative();
  const u = centerWith(missing, { failLoads: 1 });
  const unavailable = await u.center.enable({ found: [] });
  check('module missing (a build without it): unavailable, cause "missing", with the technical detail',
    unavailable.ok === false && unavailable.reason === 'unavailable' && unavailable.cause === 'missing' && /ExpoNotificationScheduler/.test(unavailable.detail) &&
      u.center.status()?.state === 'unavailable' && u.center.status()?.cause === 'missing');
  const retry = await u.center.enable({ found: [] });
  check('a failed load is not cached: the next attempt loads again', retry.ok === true && u.counter.loads === 2);
}

// ---------------------------------------------------------------------------
console.log('check-notifications: scheduling from the current due state, replacing, cancelling');
// ---------------------------------------------------------------------------
{
  const sessions = memoryStore();
  const a = recurringRecord({ permissionId: '0x000000aa', start: S });
  const b = recurringRecord({ permissionId: '0x000000bb', start: S + 3600 });
  const c = recurringRecord({ permissionId: '0x000000cc', start: S, localStatus: 'installing' });
  const other = recurringRecord({ permissionId: '0x000000dd', owner: '0x16DA000000000000000000000000000000000C5C' });
  for (const r of [a, b, c, other]) await saveSessionRecord(r, sessions);
  check('the stored records load back (as the app stores them)', (await loadSessions(sessions)).records.length === 4);
  const chainState = new Map([
    [a.permissionId, status({ nextSlotAt: S })],
    [b.permissionId, status({ nextSlotAt: S + 3600 })],
  ]);
  const reads = [];
  const readStatus = async (r) => {
    reads.push(r.permissionId);
    const s = chainState.get(r.permissionId);
    if (!s) throw new Error('unexpected read');
    return s;
  };
  let now = S - 100;
  const { records, states } = await readRecurringDueStates({ chain: M, owner: OWNER, readStatus, store: sessions, now });
  check('readRecurringDueStates: only this owner’s confirmed payments with the key on this phone are read (read-only)',
    states.length === 2 && JSON.stringify(reads.sort()) === JSON.stringify([a.permissionId, b.permissionId].sort()) && records.length === 4);
  const due = await findDueRecurringPayments({ chain: M, owner: OWNER, readStatus, store: sessions, now: S + 10 });
  check('findDueRecurringPayments unchanged: the same candidates (both due at S + 10? only a; b opens at S + 3600)', due.checked === 2 && due.due.length === 1 && due.due[0].record.permissionId === a.permissionId);
  const mainnet = await readRecurringDueStates({ chain: 'eip155:1', owner: OWNER, readStatus, store: sessions, now });
  check('mainnet: nothing read (session keys are test-network only)', mainnet.states.length === 0 && mainnet.records.length === 0);

  const native = fakeNative({ permission: { granted: true, canAskAgain: true } });
  const store = memoryStore();
  const { center } = centerWith(native, { store, now: () => now });
  await center.enable({ found: [] });
  await center.syncRecurring({ enabled: true, records, states });
  check('enabled: one reminder per payment at the moment it falls due',
    native.scheduled.size === 2 && native.scheduled.get(recurringNotificationId(a))?.at === S && native.scheduled.get(recurringNotificationId(b))?.at === S + 3600);
  check('reminders use the "Payments due" channel', [...native.scheduled.values()].every((r) => r.channelId === 'payments-due'));
  check('the store records that something may be scheduled', JSON.parse(store.map.get(NOTIFICATIONS_STORE_KEY)).mayHaveScheduled === true);
  const before = [...native.scheduled.keys()].sort().join();
  await center.syncRecurring({ enabled: true, records, states });
  await center.syncRecurring({ enabled: true, records, states });
  check('rescheduling replaces instead of duplicating (stable identifiers)', native.scheduled.size === 2 && [...native.scheduled.keys()].sort().join() === before);
  // One payment sent: the chain moves on; the same identifier moves to the next slot.
  now = S + 10;
  chainState.set(a.permissionId, status({ remainingPulls: 2, nextSlotAt: S + DAY }));
  const after = await readRecurringDueStates({ chain: M, owner: OWNER, readStatus, store: sessions, now });
  await center.syncRecurring({ enabled: true, records: after.records, states: after.states });
  check('after a payment the reminder moves to the next slot (same identifier)', native.scheduled.size === 2 && native.scheduled.get(recurringNotificationId(a))?.at === S + DAY);
  // b completed on-chain.
  chainState.set(b.permissionId, status({ remainingPulls: 0, nextSlotAt: S + 3 * DAY }));
  const done = await readRecurringDueStates({ chain: M, owner: OWNER, readStatus, store: sessions, now });
  await center.syncRecurring({ enabled: true, records: done.records, states: done.states });
  check('completed: its reminder is cancelled', !native.scheduled.has(recurringNotificationId(b)) && native.scheduled.has(recurringNotificationId(a)));
  // a revoked locally: the local pass (no network) cancels it.
  await saveSessionRecord({ ...a, localStatus: 'revoked' }, sessions);
  const local = await loadSessions(sessions);
  const readsBefore = reads.length;
  await center.syncRecurring({ enabled: true, records: local.records, states: [] });
  check('revoked: cancelled by the local pass, with no status read', native.scheduled.size === 0 && reads.length === readsBefore);
}

// ---------------------------------------------------------------------------
console.log('check-notifications: takeover alerts (once per proposal)');
// ---------------------------------------------------------------------------
{
  const native = fakeNative({ permission: { granted: true, canAskAgain: true } });
  const store = memoryStore();
  const { center } = centerWith(native, { store });
  const P = (n) => ({ chain: M, account: ACCOUNT, proposalHash: `0x${n.repeat(64)}` });
  const old = P('0');
  await center.enable({ found: [old] });
  await center.observeTakeovers({ enabled: true, found: [old], looking: false });
  check('turning on never replays attempts found before', native.shown.length === 0);
  await center.observeTakeovers({ enabled: true, found: [old, P('1')], looking: false });
  check('a new attempt found while the user is not looking: one immediate alert',
    native.shown.length === 1 && native.shown[0].at === null && native.shown[0].identifier === takeoverNotificationId(P('1')) && native.shown[0].channelId === 'security-alerts' &&
      native.shown[0].content.title === en('inbox.takeover.title') && native.shown[0].content.data.screen === 'Inheritance');
  await center.observeTakeovers({ enabled: true, found: [old, P('1')], looking: false });
  await center.observeTakeovers({ enabled: true, found: [old, P('1')], looking: false });
  check('the same proposal never alerts twice', native.shown.length === 1);
  await center.observeTakeovers({ enabled: true, found: [old, P('1'), P('2')], looking: true });
  check('found while the user is looking at the Inheritance screen: marked seen, no alert', native.shown.length === 1);
  await center.observeTakeovers({ enabled: true, found: [old, P('1'), P('2')], looking: false });
  check('…and it does not alert later either', native.shown.length === 1);
  await center.observeTakeovers({ enabled: true, found: [old, P('1'), P('2'), P('3'), { ...P('4'), chain: 'eip155:84532' }], looking: false });
  check('two more attempts (another network too): two alerts, one per proposal', native.shown.length === 3);
  const stored = JSON.parse(store.map.get(NOTIFICATIONS_STORE_KEY));
  check('the seen list holds hashes only (no address, no proposal hash)',
    stored.seenTakeovers.length === 5 && stored.seenTakeovers.every((h) => /^[0-9a-f]{16}$/.test(h)) && !JSON.stringify(stored).toLowerCase().includes(ACCOUNT.slice(2, 12).toLowerCase()));
  // A second controller on the same store (the app restarted) keeps "once".
  const restarted = fakeNative({ permission: { granted: true, canAskAgain: true } });
  const again = centerWith(restarted, { store });
  await again.center.observeTakeovers({ enabled: true, found: [old, P('1'), P('2'), P('3')], looking: false });
  check('after a restart the same proposals stay announced once', restarted.shown.length === 0);

  // listFoundTakeoverApprovals over the scan's own stored format.
  const scans = memoryStore();
  const entry = (hashes) => ({
    startBlock: '100',
    scannedThrough: '160',
    startsAtInstall: true,
    lastCheckedAt: 1,
    found: hashes.map((h, i) => ({ proposalHash: h, txHash: `0x${'cd'.repeat(32)}`, blockNumber: String(120 + i), from: OWNER, approvers: [OWNER] })),
  });
  await scans.setItem(INHERITANCE_STORE_KEY, JSON.stringify({
    version: 1,
    entries: {
      [`${M}|${ACCOUNT.toLowerCase()}`]: entry([`0x${'aa'.repeat(32)}`, `0x${'bb'.repeat(32)}`]),
      [`eip155:84532|${OWNER.toLowerCase()}`]: entry([`0x${'cc'.repeat(32)}`]),
      'broken-key': entry([`0x${'dd'.repeat(32)}`]),
      [`${M}|0x0000000000000000000000000000000000000001`]: { startBlock: 'x' },
    },
  }));
  const listed = await listFoundTakeoverApprovals(scans);
  check('listFoundTakeoverApprovals: every stored approval with its network and account; malformed entries skipped',
    listed.length === 3 && listed[0].chain === M && listed[0].account === ACCOUNT.toLowerCase() && listed[2].chain === 'eip155:84532' && listed[2].proposalHash === `0x${'cc'.repeat(32)}`,
    JSON.stringify(listed));
  check('listFoundTakeoverApprovals: nothing stored → empty', (await listFoundTakeoverApprovals(memoryStore())).length === 0);
}

// ---------------------------------------------------------------------------
console.log('check-notifications: turning off and the wipe cancel everything (and only ours)');
// ---------------------------------------------------------------------------
{
  const native = fakeNative({ permission: { granted: true, canAskAgain: true } });
  const store = memoryStore();
  const { center, counter } = centerWith(native, { store, now: () => S - 100 });
  await center.enable({ found: [] });
  const r = recurringRecord();
  await center.syncRecurring({ enabled: true, records: [r], states: [{ record: r, due: recurringDueState(r, status(), S - 100) }] });
  native.scheduled.set('another-library.timer', { identifier: 'another-library.timer' });
  await center.disable();
  check('disable: every reminder of this wallet cancelled, a foreign one left alone',
    native.scheduled.size === 1 && native.scheduled.has('another-library.timer'));
  check('disable: the bookkeeping is reset', JSON.parse(store.map.get(NOTIFICATIONS_STORE_KEY)).mayHaveScheduled === false);

  // The wipe path: reminders off + cleanupIfOff (the scheduler does both when the wallet is gone).
  native.scheduled.delete('another-library.timer');
  await center.syncRecurring({ enabled: true, records: [r], states: [{ record: r, due: recurringDueState(r, status(), S - 100) }] });
  const loadsBefore = counter.loads;
  await center.cleanupIfOff();
  check('cleanup after a schedule (wipe / turned off elsewhere): cancelled', native.scheduled.size === 0);
  await center.cleanupIfOff();
  check('a second cleanup has nothing to do', native.scheduled.size === 0 && counter.loads === loadsBefore);

  // Serialization: a disable queued right after a sync wins.
  const slow = fakeNative({ permission: { granted: true, canAskAgain: true } });
  const origSchedule = slow.schedule;
  slow.schedule = async (req) => {
    await new Promise((res) => setTimeout(res, 5));
    return origSchedule(req);
  };
  const s2 = centerWith(slow, { now: () => S - 100 });
  const recs = [recurringRecord(), recurringRecord(), recurringRecord()];
  const syncing = s2.center.syncRecurring({ enabled: true, records: recs, states: recs.map((x) => ({ record: x, due: recurringDueState(x, status(), S - 100) })) });
  const disabling = s2.center.disable();
  await Promise.all([syncing, disabling]);
  check('operations run one at a time: a disable issued during a sync leaves nothing scheduled', slow.scheduled.size === 0);
}

// ---------------------------------------------------------------------------
console.log('check-notifications: why reminders are unavailable (finding 1 and 2 of the custom-networks pass)');
// ---------------------------------------------------------------------------
// The exact text Expo Go showed on the emulator, plus the "Caused by" line
// expo-modules-core appends (CodedException.kt DecoratedException: message,
// line separator, "→ Caused by: <cause>"). The cause text below is what a
// Kotlin cast of null to a non-null type reports; it is a stand-in, not a
// captured device string.
const EXPO_GO_REJECTION =
  "Call to function 'ExpoNotificationChannelManager.setNotificationChannelAsync' has been rejected.\n" +
  '→ Caused by: java.lang.NullPointerException: null cannot be cast to non-null type ' +
  'expo.modules.notifications.notifications.channels.NotificationsChannelsProvider';
{
  const full = describeNotificationError(new Error(EXPO_GO_REJECTION));
  check('the technical detail keeps the whole error, including the "Caused by" line (joined into one line)',
    full === "Call to function 'ExpoNotificationChannelManager.setNotificationChannelAsync' has been rejected. → Caused by: java.lang.NullPointerException: null cannot be cast to non-null type expo.modules.notifications.notifications.channels.NotificationsChannelsProvider", full);
  const withUrl = describeNotificationError(new Error('fetch failed for https://rpc.example.org/v2/SECRETKEY123 and wss://relay.example/x?key=abc\nsecond line'));
  check('URLs are removed from the detail (an endpoint may embed a key)',
    !withUrl.includes('SECRETKEY123') && !withUrl.includes('key=abc') && !withUrl.includes('rpc.example.org') && withUrl === 'fetch failed for [link removed] and [link removed] second line', withUrl);
  const long = describeNotificationError(new Error('x'.repeat(5000)));
  check(`the detail is bounded to ${NOTIFICATION_ERROR_MAX_LENGTH} characters and marked as cut`, long.length === NOTIFICATION_ERROR_MAX_LENGTH && long.endsWith('…'));
  check('control characters are removed, a non-Error value is described, an empty error says so',
    describeNotificationError(new Error('a\u0000b\tc')) === 'a b c' && describeNotificationError('plain text') === 'plain text' &&
      describeNotificationError(new Error('')) === 'The notification module gave no error text.');
  check('the four causes have four different sentences; only "missing" says the module is missing',
    new Set([NOTIFICATIONS_UNAVAILABLE_TEXT, NOTIFICATIONS_EXPO_GO_TEXT, NOTIFICATIONS_REFUSED_TEXT, NOTIFICATIONS_LOAD_FAILED_TEXT]).size === 4 &&
      NOTIFICATIONS_UNAVAILABLE_TEXT.includes('its notification module is missing') &&
      ![NOTIFICATIONS_EXPO_GO_TEXT, NOTIFICATIONS_REFUSED_TEXT, NOTIFICATIONS_LOAD_FAILED_TEXT].some((t) => /missing/.test(t)));
  check('the Expo Go sentence (exact)', NOTIFICATIONS_EXPO_GO_TEXT ===
    'Reminders are not available inside Expo Go on this device: Expo Go refused to create the reminder channels that Android needs before it shows any notification, so nothing was scheduled. Reminders need the wallet’s own development build.');
  check('the refusal sentence (exact)', NOTIFICATIONS_REFUSED_TEXT ===
    'Reminders could not be turned on: this build includes the notification module, but the phone’s notification service refused the wallet’s request, so nothing was scheduled.');
  check('the load-failure sentence (exact)', NOTIFICATIONS_LOAD_FAILED_TEXT ===
    'Reminders could not be turned on: the wallet could not load its notification code, so nothing was scheduled.');

  const rejectingChannels = (over = {}) => {
    const n = fakeNative({ ...over });
    n.ensureChannels = async () => {
      n.log.push('ensureChannels');
      throw new Error(EXPO_GO_REJECTION);
    };
    return n;
  };
  // Expo Go on Android: module present, channel call rejected.
  const goNative = rejectingChannels();
  goNative.inExpoGo = true;
  const go = centerWith(goNative);
  const goOut = await go.center.enable({ found: [] });
  const goStatus = go.center.status();
  check('Expo Go on Android, channel call rejected → cause "expo-go", NO permission request, nothing scheduled',
    goOut.ok === false && goOut.reason === 'unavailable' && goOut.cause === 'expo-go' && goNative.requests === 0 && !goNative.log.includes('getPermission') && goNative.scheduled.size === 0);
  const goLine = describeNotificationsStatus(goStatus);
  check('…its status line: the Expo Go sentence, then the FULL technical detail with the "Caused by" line',
    goLine === `${NOTIFICATIONS_EXPO_GO_TEXT} Technical detail: ${describeNotificationError(new Error(EXPO_GO_REJECTION))}` && goLine.includes('→ Caused by: java.lang.NullPointerException') && !goLine.includes('module is missing'), goLine);
  // The same rejection outside Expo Go (a development build): a refusal.
  const devNative = rejectingChannels();
  const dev = centerWith(devNative);
  const devOut = await dev.center.enable({ found: [] });
  check('the same rejection outside Expo Go → cause "refused" (never "module missing")',
    devOut.ok === false && devOut.cause === 'refused' && describeNotificationsStatus(dev.center.status()).startsWith(NOTIFICATIONS_REFUSED_TEXT));
  // Expo Go on iOS has no channels; a rejection there is not the Android gap.
  const iosNative = rejectingChannels({ platform: 'ios' });
  iosNative.inExpoGo = true;
  const ios = centerWith(iosNative);
  check('Expo Go on iOS with a rejected call → "refused", not the Android channel sentence', (await ios.center.enable({ found: [] })).cause === 'refused');
  // A rejected permission call.
  const permNative = fakeNative();
  permNative.getPermission = async () => {
    throw new Error("Call to function 'ExpoNotificationPermissionsModule.getPermissionsAsync' has been rejected.\n→ Caused by: boom");
  };
  const perm = centerWith(permNative);
  const permOut = await perm.center.enable({ found: [] });
  check('a rejected permission call → cause "refused", detail keeps "Caused by: boom"', permOut.cause === 'refused' && permOut.detail.endsWith('→ Caused by: boom'));
  // Another load failure (not requireOptionalNativeModule returning null).
  const otherLoad = createNotificationCenter({ loadNative: async () => { throw new Error('Local notifications are not supported on web.'); }, store: memoryStore() });
  const otherOut = await otherLoad.enable({ found: [] });
  check('a load failure that is not a missing module → cause "load-failed"', otherOut.cause === 'load-failed' && describeNotificationsStatus(otherLoad.status()).startsWith(NOTIFICATIONS_LOAD_FAILED_TEXT));
  // The wallet's own storage failing is not the notification service.
  const brokenStore = { async getItem() { throw new Error('disk read failed'); }, async setItem() { throw new Error('disk full'); } };
  const okNative = fakeNative({ permission: { granted: true, canAskAgain: true } });
  const storeFail = createNotificationCenter({ loadNative: async () => okNative, store: brokenStore });
  const sfOut = await storeFail.enable({ found: [{ chain: M, account: ACCOUNT, proposalHash: `0x${'22'.repeat(32)}` }] });
  check('a storage failure while turning on → "failed" (not "unavailable"), reminders not reported on', sfOut.ok === false && sfOut.reason === 'failed' && storeFail.status()?.state === 'failed');
}

// ---------------------------------------------------------------------------
console.log('check-notifications: a payment set up just now is reminded without leaving Sessions (finding 1)');
// ---------------------------------------------------------------------------
{
  const P2 = 120;
  const rec = recurringRecord({ periodSeconds: P2, payments: '3', start: S, permissionId: '0x0000f001' });
  const id = recurringNotificationId(rec);
  check('recurringTermsReminderAt: before the start → the start; just after it → the next slot; on a boundary → the one after',
    recurringTermsReminderAt(rec, S - 50) === S && recurringTermsReminderAt(rec, S + 10) === S + P2 && recurringTermsReminderAt(rec, S + P2) === S + 2 * P2);
  check('recurringTermsReminderAt: no slot left (k ≥ payments) → none; a broken grant → none',
    recurringTermsReminderAt(rec, S + 2 * P2 + 1) === null && recurringTermsReminderAt({ ...rec, grant: '{' }, S) === null);

  // The app's sequence on the emulator: Start → install accepted (record
  // 'installing') → the install settles ('installed') → the user leaves the
  // app FROM the Sessions screen (no screen change) → the background pass.
  const sessions = memoryStore();
  const native = fakeNative({ permission: { granted: true, canAskAgain: true } });
  let now = S + 5;
  const { center } = centerWith(native, { now: () => now });
  await center.enable({ found: [] });
  const scope = { chain: M, owner: OWNER };
  await saveSessionRecord({ ...rec, localStatus: 'installing' }, sessions);
  await center.syncRecurring({ enabled: true, records: (await loadSessions(sessions)).records, states: [], scope });
  check('while the set-up is not confirmed: nothing scheduled', native.scheduled.size === 0);
  await saveSessionRecord(rec, sessions);
  now = S + 12;
  // The background pass (NotificationScheduler localRecurringPass): no network, states [].
  await center.syncRecurring({ enabled: true, records: (await loadSessions(sessions)).records, states: [], scope });
  check('install → background without leaving Sessions → a reminder exists, at the next slot (start + period)',
    native.scheduled.size === 1 && native.scheduled.get(id)?.at === S + P2 && native.scheduled.get(id)?.channelId === 'payments-due',
    JSON.stringify([...native.scheduled.values()].map((r) => r.at - S)));
  await center.syncRecurring({ enabled: true, records: (await loadSessions(sessions)).records, states: [], scope });
  check('a second background pass does not move or duplicate it', native.scheduled.size === 1 && native.scheduled.get(id)?.at === S + P2);

  // Without a scope (no active account) nothing is scheduled from the grant.
  const n2 = fakeNative({ permission: { granted: true, canAskAgain: true } });
  const c2 = centerWith(n2, { now: () => S + 12 });
  await c2.center.syncRecurring({ enabled: true, records: [rec], states: [] });
  check('no scope: the local pass schedules nothing (it only cancels)', n2.scheduled.size === 0);
  const otherOwner = recurringRecord({ periodSeconds: P2, start: S, owner: '0x16DA000000000000000000000000000000000C5C' });
  const otherChain = { ...recurringRecord({ periodSeconds: P2, start: S }), chain: 'eip155:84532' };
  const plan = planRecurringSync({ scheduled: [], records: [rec, otherOwner, otherChain], states: [], now: S + 12, scope });
  check('only the active network + owner are scheduled from the grant', plan.schedule.length === 1 && plan.schedule[0].identifier === id);
  const failedRead = planRecurringSync({ scheduled: [], records: [rec], states: [{ record: rec, due: null }], now: S + 12, scope });
  check('a failed read with NOTHING scheduled: scheduled from the grant', failedRead.schedule.length === 1 && failedRead.schedule[0].at === S + P2);
  const failedReadKeep = planRecurringSync({ scheduled: [id], records: [rec], states: [{ record: rec, due: null }], now: S + 12, scope });
  check('a failed read with a reminder scheduled: left in place (not moved, not cancelled)', failedReadKeep.schedule.length === 0 && failedReadKeep.cancel.length === 0);
  const decided = planRecurringSync({
    scheduled: [],
    records: [rec],
    states: [{ record: rec, due: recurringDueState(rec, status({ remainingPulls: 0, nextSlotAt: S + 3 * P2, intervalSeconds: P2 }), S + 12) }],
    now: S + 12,
    scope,
  });
  check('a record the status read decided (completed) is never re-added from the grant', decided.schedule.length === 0);
  const notEligible = planRecurringSync({ scheduled: [], records: [{ ...rec, localStatus: 'revoking', keyHeld: false }], states: [], now: S + 12, scope });
  check('a revoked or keyless record is never scheduled from the grant', notEligible.schedule.length === 0);

  // Wiring (source): the background pass passes the scope; the scheduler
  // listens to the screens' requests; the Sessions screen requests a full sync
  // as soon as a recurring set-up settles (a promise callback, not focus).
  const scheduler = read('src/components/NotificationScheduler.tsx');
  const localPass = scheduler.slice(scheduler.indexOf('const localRecurringPass = useCallback'), scheduler.indexOf('const fullSync = useCallback'));
  check('the local (background) pass passes the active network + owner as the scope',
    /const scope = canPay && owner !== null \? \{ chain, owner \} : null;/.test(localPass) && /syncRecurring\(\{ enabled: true, records, states: \[\], scope \}\)/.test(localPass));
  check('the background handler still runs the local pass',
    /if \(next === 'background'\) \{[\s\S]{0,160}localRecurringPass\(\)/.test(scheduler));
  check('the scheduler subscribes to the screens\' requests: local pass first, then the full sync for "full"',
    /return onReminderSyncRequest\(\(kind\) => \{\s*\n\s*void localRecurringPass\(\)\s*\n\s*\.catch\(\(\) => undefined\)\s*\n\s*\.then\(\(\) => \(kind === 'full' \? fullSync\(\) : undefined\)\)/.test(scheduler));
  const screen = read('src/screens/SessionsScreen.tsx');
  const subInstall = screen.slice(screen.indexOf('const onSubInstall = async'), screen.indexOf('const onShowKey = async'));
  check('Sessions: a recurring set-up that settled requests a full reminder sync inside the finalizeSessionInstall callback',
    /void finalizeSessionInstall\(sendBundle, record, AsyncStorage\)\.then\(\s*\n\s*\(\{ receipt, status \}\) => \{[\s\S]{0,400}if \(p\.mode === 'recurring'\) requestReminderSync\('full'\);/.test(subInstall));
  check('Sessions: a resumed set-up or revocation that settled requests a full sync',
    /void settle\(bundle, r, AsyncStorage\)\.then\(\s*\n\s*\(\) => \{[\s\S]{0,200}requestReminderSync\('full'\);/.test(screen));
  // The request channel itself.
  const got = [];
  const off = onReminderSyncRequest((k) => got.push(k));
  const offBad = onReminderSyncRequest(() => {
    throw new Error('listener failure');
  });
  requestReminderSync('full');
  requestReminderSync('local');
  off();
  offBad();
  requestReminderSync('full');
  check('requestReminderSync reaches the subscribed scheduler, never throws, and stops after unsubscribe', JSON.stringify(got) === JSON.stringify(['full', 'local']));
}

// ---------------------------------------------------------------------------
console.log('check-notifications: revoke, forget, completion and Off clear the tray too (finding 3)');
// ---------------------------------------------------------------------------
{
  const P2 = 120;
  const rec = recurringRecord({ periodSeconds: P2, payments: '3', start: S, permissionId: '0x0000f003' });
  const other = recurringRecord({ periodSeconds: P2, payments: '3', start: S, permissionId: '0x0000f004' });
  const id = recurringNotificationId(rec);
  const idOther = recurringNotificationId(other);
  const scope = { chain: M, owner: OWNER };
  const setup = async () => {
    const native = fakeNative({ permission: { granted: true, canAskAgain: true } });
    const store = memoryStore();
    const { center } = centerWith(native, { store, now: () => S + 12 });
    await center.enable({ found: [] });
    const states = [rec, other].map((r) => ({ record: r, due: recurringDueState(r, status({ intervalSeconds: P2 }), S + 12) }));
    await center.syncRecurring({ enabled: true, records: [rec, other], states, scope });
    return { native, center, store };
  };
  {
    const { native, center } = await setup();
    check('set-up: two reminders scheduled', native.scheduled.has(id) && native.scheduled.has(idOther));
    native.fire(idOther);
    native.presented.set(id, { identifier: id });
    // The bundler accepted the revocation: the record is 'revoking' with its key deleted (sessions.ts revokeSession).
    await center.syncRecurring({ enabled: true, records: [{ ...rec, localStatus: 'revoking', keyHeld: false }, other], states: [], scope });
    check('revoke accepted → its reminder is cancelled at once by the local pass (no status read)', !native.scheduled.has(id));
    check('…and its shown reminder is dismissed by its identifier; the other payment\'s shown reminder stays',
      native.dismissed.includes(id) && !native.presented.has(id) && native.presented.has(idOther));
  }
  {
    const { native, center } = await setup();
    native.presented.set(id, { identifier: id });
    await center.syncRecurring({ enabled: true, records: [other], states: [], scope });
    check('forgotten (record gone) → cancelled and its shown reminder dismissed', !native.scheduled.has(id) && native.dismissed.includes(id) && native.scheduled.has(idOther));
  }
  {
    const { native } = await setup();
    native.fire(id);
    native.fire(idOther);
    const done = recurringDueState(rec, status({ remainingPulls: 0, nextSlotAt: S + 3 * P2, intervalSeconds: P2 }), S + 130);
    const stillDue = recurringDueState(other, status({ intervalSeconds: P2 }), S + 130);
    const c = centerWith(native, { now: () => S + 130 });
    await c.center.syncRecurring({ enabled: true, records: [rec, other], states: [{ record: rec, due: done }, { record: other, due: stillDue }], scope });
    check('completed → its shown reminder is dismissed; a payment still due keeps its shown reminder',
      done.kind === 'completed' && stillDue.kind === 'due' && native.dismissed.includes(id) && !native.dismissed.includes(idOther) && native.presented.has(idOther));
  }
  {
    const native = fakeNative({ permission: { granted: true, canAskAgain: true } });
    const { center } = centerWith(native, { now: () => S + 130 });
    native.presented.set(id, { identifier: id });
    // The payment that was due was sent: the chain moved the next slot to S + 2P (after now).
    const paid = recurringDueState(rec, status({ remainingPulls: 2, nextSlotAt: S + 2 * P2, intervalSeconds: P2 }), S + 130);
    await center.syncRecurring({ enabled: true, records: [rec], states: [{ record: rec, due: paid }], scope });
    check('the payment it announced was sent (next slot after now) → the shown reminder is dismissed and the next one scheduled',
      paid.kind === 'later' && native.dismissed.includes(id) && native.scheduled.get(id)?.at === S + 2 * P2);
    const stale = { kind: 'later', at: S + 100, remaining: 2, sent: 1, total: 3, feeBudgetLeftWei: 0n };
    const keep = planRecurringSync({ scheduled: [], presented: [id], records: [rec], states: [{ record: rec, due: stale }], now: S + 130, scope });
    check('a "later" state whose time already passed (read before the reminder fired) does not dismiss it', keep.dismiss.length === 0);
  }
  {
    // A shown notification the library could not unmarshal is listed under a
    // "foreign" identifier carrying our identifier as its tag.
    const foreignOurs = `expo-notifications://foreign_notifications?tag=${encodeURIComponent(id)}&id=0`;
    const foreignOther = 'expo-notifications://foreign_notifications?tag=other-app.thing&id=0';
    check('walletIdentifierOf: ours, ours through a foreign listing, and nothing else',
      walletIdentifierOf(id) === id && walletIdentifierOf(foreignOurs) === id && walletIdentifierOf(foreignOther) === null &&
        walletIdentifierOf('other-app.reminder') === null && walletIdentifierOf('expo-notifications://foreign_notifications?id=3') === null);
    const plan = planRecurringSync({ scheduled: [], presented: [foreignOurs, foreignOther], records: [], states: [], now: S });
    check('a revoked payment\'s reminder listed under a foreign identifier is dismissed with that listed identifier', JSON.stringify(plan.dismiss) === JSON.stringify([foreignOurs]));

    const { native, center } = await setup();
    native.presented.set(id, {});
    native.presented.set(foreignOther, {});
    native.presented.set('other-app.reminder', {});
    native.presented.set(takeoverNotificationId({ chain: M, account: ACCOUNT, proposalHash: `0x${'ab'.repeat(32)}` }), {});
    native.presented.set(`expo-notifications://foreign_notifications?tag=${encodeURIComponent(idOther)}&id=0`, {});
    await center.disable();
    check('Off: every scheduled reminder of the wallet cancelled', native.scheduled.size === 0);
    check('Off: every SHOWN notification of the wallet dismissed (recurring, takeover, a foreign-listed one), the others left in the tray',
      [...native.presented.keys()].sort().join('|') === [foreignOther, 'other-app.reminder'].sort().join('|'), [...native.presented.keys()].join('|'));
  }
  {
    // The wipe / turned-off-elsewhere path dismisses too.
    const { native, center } = await setup();
    native.fire(id);
    await center.cleanupIfOff();
    check('cleanupIfOff (wipe): the shown reminder is dismissed as well', native.presented.size === 0 && native.scheduled.size === 0);
  }
  {
    // Best effort: a tray listing or a dismiss that fails never stops the schedule.
    const native = fakeNative({ permission: { granted: true, canAskAgain: true } });
    native.presentedIdentifiers = async () => {
      throw new Error('listing failed');
    };
    const { center } = centerWith(native, { now: () => S + 12 });
    await center.syncRecurring({ enabled: true, records: [rec], states: [{ record: rec, due: recurringDueState(rec, status({ intervalSeconds: P2 }), S + 12) }], scope });
    check('a failing tray listing: reminders are still scheduled and the status is not "failed"', native.scheduled.has(id) && center.status()?.state !== 'failed');
    const n3 = fakeNative({ permission: { granted: true, canAskAgain: true } });
    n3.presented.set(id, {});
    n3.presented.set(idOther, {});
    n3.dismiss = async (x) => {
      n3.dismissed.push(x);
      if (x === id) throw new Error('dismiss failed');
      n3.presented.delete(x);
    };
    const c3 = centerWith(n3);
    await c3.center.disable();
    check('a failing dismiss does not stop the others', n3.dismissed.length === 2 && !n3.presented.has(idOther));
  }
  // Wiring (source): the Sessions screen reports each change where it happens.
  const screen = read('src/screens/SessionsScreen.tsx');
  const revoke = screen.slice(screen.indexOf('const onRevoke = async'), screen.indexOf('const onForget = '));
  check('Sessions: right after revokeSession resolved (bundler accepted) → local pass, before anything else',
    /\}\);\s*\n(\s*\/\/[^\n]*\n)*\s*requestReminderSync\('local'\);\s*\n\s*setRevokeTarget\(null\);/.test(revoke) && revoke.indexOf("requestReminderSync('local')") > revoke.indexOf('await revokeSession('));
  check('Sessions: the revocation settled → full sync; revoke-and-forget done → local pass',
    /\(\{ record: settled, receipt, status \}\) => \{\s*\n\s*requestReminderSync\('full'\);/.test(revoke) &&
      /forgetSession\(\{ record: settled[\s\S]{0,120}\(\) => \{\s*\n\s*requestReminderSync\('local'\);/.test(revoke));
  const forget = screen.slice(screen.indexOf('const onForget = '), screen.indexOf('const onResetList = '));
  check('Sessions: Forget done → local pass', /forgetSession\(\{ record, node: bundle\.node[\s\S]{0,80}\(\) => \{\s*\n\s*requestReminderSync\('local'\);/.test(forget));
  const reset = screen.slice(screen.indexOf('const onResetList = '), screen.indexOf('const draftMatches'));
  check('Sessions: list reset → local pass', /resetSessions\(\)\s*\n\s*\.then\(\(\) => requestReminderSync\('local'\)/.test(reset));
  const pay = screen.slice(screen.indexOf('const onPayNow = async'), screen.indexOf('const onRevokeQuote = async'));
  check('Sessions: a payment included → full sync (its shown reminder is stale; the next one moves)',
    /waitForReceipt\(userOpHash[\s\S]{0,80}\(raw\) => \{[\s\S]{0,200}requestReminderSync\('full'\);/.test(pay));
  check('NotificationsNative lists the tray through getPresentedNotificationsAsync and dismisses by identifier; dismissAll is not used',
    /getPresentedNotificationsAsync \} = await import\('expo-notifications\/build\/getPresentedNotificationsAsync'\)/.test(read('src/wallet/notifications.ts')) &&
      /presentedIdentifiers: async \(\) => \(await getPresentedNotificationsAsync\(\)\)\.map\(\(n\) => n\.request\.identifier\)/.test(read('src/wallet/notifications.ts')) &&
      !/dismissAllNotificationsAsync\b(?![^\n]*\*)/.test(read('src/wallet/notifications.ts').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')));
  const delegate = read('node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/service/delegates/ExpoPresentationDelegate.kt');
  check('installed library: a notification is posted under its request identifier (tag) and dismissed by that identifier',
    /notify\(\s*\n\s*notification\.notificationRequest\.identifier,/.test(delegate) && /cancel\(identifier, getNotifyId\(existingNotification\?\.notificationRequest\)\)/.test(delegate) &&
      /override fun dismissAllNotifications\(\) = NotificationManagerCompat\.from\(context\)\.cancelAll\(\)/.test(delegate));
}

// ---------------------------------------------------------------------------
console.log('check-notifications: the foreground behaviour (finding 4)');
// ---------------------------------------------------------------------------
{
  check('the handler answer (exact): banner and list shown, sound allowed (the channel decides), no badge',
    JSON.stringify(FOREGROUND_BEHAVIOR) === JSON.stringify({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }));
  const lib = read('src/wallet/notifications.ts');
  check('setNotificationHandler answers FOREGROUND_BEHAVIOR (source)',
    /setNotificationHandler\(\{\s*\n\s*handleNotification: async \(\) => \(\{ \.\.\.FOREGROUND_BEHAVIOR \}\),\s*\n\s*\}\);/.test(lib) &&
      !/shouldPlaySound: false/.test(lib.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')));
  const builder = read('node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/notifications/presentation/builders/ExpoNotificationBuilder.kt');
  const types = read('node_modules/expo-notifications/src/Notifications.types.ts');
  check('why (installed 57.0.22): without sound the builder marks the notification silent; the types say the alert then never shows',
    /if \(!shouldPlaySound && !shouldVibrate\) \{[\s\S]{0,120}builder\.setSilent\(true\)/.test(builder) &&
      /val behaviorAllowsSound = notificationBehavior\?\.shouldPlaySound \?: true/.test(builder) && /val behaviorAllowsVibration = notificationBehavior\?\.shouldPlaySound \?: true/.test(builder) &&
      types.includes('On Android, setting `shouldPlaySound: false` will result in the drop-down notification alert **not** showing, no matter what the priority is.'));
  check('channels: payments due stay DEFAULT (no heads-up, by decision), security alerts HIGH (heads-up)',
    CHANNEL_PAYMENTS.importance === 'default' && CHANNEL_SECURITY.importance === 'high');
}

// Mutation checks: copies of notifications.ts with one rule removed must fail.
{
  const MUTANT_DIR = join(appDir, 'scripts', `.mutants-notifications-${process.pid}`);
  process.on('exit', () => rmSync(MUTANT_DIR, { recursive: true, force: true }));
  let count = 0;
  const importMutant = async (from, to) => {
    const rel = 'src/wallet/notifications.ts';
    const original = read(rel);
    if (!original.includes(from)) throw new Error(`mutation anchor not found: ${from}`);
    const dir = dirname(join(appDir, rel));
    const source = original
      .replace(from, to)
      .replace(/(from\s+)'(\.{1,2}\/[^']+)'/g, (_m, kw, spec) => `${kw}'${pathToFileURL(resolvePath(dir, spec)).href}'`);
    mkdirSync(MUTANT_DIR, { recursive: true });
    count += 1;
    const file = join(MUTANT_DIR, `m${count}-notifications.ts`);
    writeFileSync(file, source);
    return import(pathToFileURL(file).href);
  };
  const m1 = await importMutant(".split(/\\r?\\n|\\r/)", ".split(/\\r?\\n|\\r/).slice(0, 1)");
  check('mutant (detail cut to the first line, the old behaviour) is caught', !m1.describeNotificationError(new Error(EXPO_GO_REJECTION)).includes('Caused by'));
  const m2 = await importMutant("return unavailable(n.inExpoGo === true && n.platform === 'android' ? 'expo-go' : 'refused', e);", "return unavailable('missing', e);");
  const n2 = fakeNative();
  n2.inExpoGo = true;
  n2.ensureChannels = async () => { throw new Error(EXPO_GO_REJECTION); };
  const c2 = m2.createNotificationCenter({ loadNative: async () => n2, store: memoryStore() });
  const o2 = await c2.enable({ found: [] });
  check('mutant (a rejected channel call reported as a missing module, the bug seen live) is caught', o2.cause === 'missing' && o2.cause !== 'expo-go');

  // Findings 1, 3 and 4 of the development-build pass.
  const P2 = 120;
  const mrec = recurringRecord({ periodSeconds: P2, payments: '3', start: S, permissionId: '0x0000fa01' });
  const mid = recurringNotificationId(mrec);
  const mscope = { chain: M, owner: OWNER };
  const m3 = await importMutant('  if (scope) {\n    for (const record of eligibleRecords) {', '  if (false) {\n    for (const record of eligibleRecords) {');
  const n3 = fakeNative({ permission: { granted: true, canAskAgain: true } });
  const c3 = m3.createNotificationCenter({ loadNative: async () => n3, store: memoryStore(), now: () => S + 12 });
  await c3.syncRecurring({ enabled: true, records: [mrec], states: [], scope: mscope });
  check('mutant (the background pass schedules nothing from the grant — the bug seen live) is caught', n3.scheduled.size === 0);
  const m4 = await importMutant('          await dismissAll(n, plan.dismiss);\n', '');
  const n4 = fakeNative({ permission: { granted: true, canAskAgain: true } });
  n4.presented.set(mid, {});
  const c4 = m4.createNotificationCenter({ loadNative: async () => n4, store: memoryStore(), now: () => S + 12 });
  await c4.syncRecurring({ enabled: true, records: [{ ...mrec, localStatus: 'revoking', keyHeld: false }], states: [], scope: mscope });
  check('mutant (a revoke leaves the shown reminder in the tray — the bug seen live) is caught', n4.presented.has(mid));
  const m5 = await importMutant("    await dismissAll(n, (await presented(n)).filter((id) => walletIdentifierOf(id) !== null));\n", '');
  const n5 = fakeNative({ permission: { granted: true, canAskAgain: true } });
  n5.presented.set(mid, {});
  const c5 = m5.createNotificationCenter({ loadNative: async () => n5, store: memoryStore() });
  await c5.disable();
  check('mutant (Off cancels the schedule but leaves shown reminders) is caught', n5.presented.has(mid));
  const m6 = await importMutant("  if (!identifier.startsWith(FOREIGN_IDENTIFIER_PREFIX)) return null;", '  return null;');
  check('mutant (a foreign-listed reminder of the wallet is not recognised) is caught',
    m6.walletIdentifierOf(`expo-notifications://foreign_notifications?tag=${mid}&id=0`) === null);
  const m7 = await importMutant('  shouldPlaySound: true,\n  shouldSetBadge: false,\n} as const;', '  shouldPlaySound: false,\n  shouldSetBadge: false,\n} as const;');
  check('mutant (the silent foreground answer seen live) is caught', m7.FOREGROUND_BEHAVIOR.shouldPlaySound === false &&
    JSON.stringify(m7.FOREGROUND_BEHAVIOR) !== JSON.stringify({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }));
  const m8 = await importMutant("    if (listed !== undefined && (due.kind === 'completed' || due.kind === 'inactive' || (due.kind === 'later' && due.at > args.now))) {",
    "    if (listed !== undefined && false) {");
  const p8 = m8.planRecurringSync({ scheduled: [], presented: [mid], records: [mrec], states: [{ record: mrec, due: { kind: 'completed', reason: 'all-sent', sent: 3, total: 3, feeBudgetLeftWei: 0n } }], now: S + 400 });
  check('mutant (a completed payment keeps its shown reminder) is caught', p8.dismiss.length === 0);
}

// ---------------------------------------------------------------------------
console.log('check-notifications: wiring and the import rule (source)');
// ---------------------------------------------------------------------------
{
  const app = read('App.tsx');
  const navStart = app.indexOf('<NavigationContainer');
  const navEnd = app.indexOf('</NavigationContainer>');
  const at = app.indexOf('<NotificationScheduler />');
  check('App.tsx mounts the scheduler once, inside the navigation container, after the navigator',
    app.split('<NotificationScheduler />').length === 2 && at > navStart && at < navEnd && at > app.indexOf('</Stack.Navigator>') &&
      app.includes("import { NotificationScheduler } from './src/components/NotificationScheduler';"));
  // The Privacy & security sub-screen of the Settings index, read alone: its file, with each section it draws
  // written out where it draws it (screen-parts.mjs composedText over that file and the section files it imports).
  const PRIVACY_SUB = 'src/screens/settings/SettingsPrivacyScreen.tsx';
  const privacyParts = [PRIVACY_SUB, ...appSource.imports(PRIVACY_SUB).map((i) => appSource.resolveModule(PRIVACY_SUB, i.module))
    .filter((r) => r && r.startsWith('src/screens/settings/') && r !== PRIVACY_SUB)];
  const settings = composedText(appSource, [...new Set(privacyParts)], { component: 'SettingsPrivacyScreen', root: 'ScrollView' });
  const privacy = settings.indexOf('{SCREEN_PROTECTION_TITLE}');
  const section = settings.indexOf('<NotificationSettingsSection />');
  const prices = settings.indexOf('>Prices<');
  // wiring pin (SettingsScreen.tsx): a rebuild of the screen may drop or move this on purpose.
  check('wiring: Settings → Privacy & security shows the Notifications subsection inside the Privacy section; Prices is not drawn in this sub-screen', privacy > 0 && section > privacy && prices < 0);
  const component = read('src/components/NotificationScheduler.tsx');
  check('the scheduler reads only (no payment, signing, key or bundler path)',
    !/payRecurringPayment|sendSessionCalls|signWith|requireLocalAuth|planRecurringPayment|createAaClient|vault/.test(component));
  check('the switch turns on only after enable() succeeded (the permission request)', /const outcome = await appNotifications\(\)\.enable\(/.test(component) && /if \(outcome\.ok\) await setNotifications\(true\);/.test(component));
  check('a wiped wallet turns reminders off and cleans up', /status === 'no-wallet' && notifications\) void setNotifications\(false\)/.test(component) && /cleanupIfOff\(\)/.test(component));

  // Only notifications.ts touches expo-notifications, and never its index.
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name)) files.push(p);
    }
  };
  walk(join(appDir, 'src'));
  files.push(join(appDir, 'App.tsx'), join(appDir, 'index.ts'));
  const importers = files.filter((f) => /['"]expo-notifications/.test(readFileSync(f, 'utf8'))).map((f) => f.slice(appDir.length));
  check('the only module that imports expo-notifications is src/wallet/notifications.ts', JSON.stringify(importers) === JSON.stringify(['src/wallet/notifications.ts']), JSON.stringify(importers));
  const lib = read('src/wallet/notifications.ts');
  // Finding 3 of the custom-networks pass: a dynamic import of react-native
  // makes Metro copy every export of the namespace, reading its deprecated
  // getters (five LogBox warnings). The 783032a rule: a lazy require only.
  const noComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const scheduler = read('src/components/NotificationScheduler.tsx');
  check('react-native is never imported dynamically in notifications.ts or NotificationScheduler.tsx (no `await import` / `void import`)',
    ![lib, scheduler].some((src) => /(?:await|void)\s+import\(\s*'react-native'\s*\)/.test(noComments(src)) || /import\(\s*'react-native'\s*\)\s*\.then/.test(noComments(src))));
  check('notifications.ts reaches react-native only through the lazy require helper (reasoned eslint disable)',
    /function reactNative\(\): typeof import\('react-native'\) \{\n  \/\/ eslint-disable-next-line @typescript-eslint\/no-require-imports -- lazy, see above\n  return require\('react-native'\)/.test(lib) &&
      /const \{ Platform \} = reactNative\(\);/.test(lib) && !/^import .*'react-native'/m.test(lib));
  const specs = [...lib.matchAll(/(?:import\(|from )\s*'(expo-notifications[^']*)'/g)].map((m) => m[1]);
  check('it never imports the package index (whose push-token side effect throws in Expo Go on Android)',
    specs.length > 0 && specs.every((s) => s.startsWith('expo-notifications/build/')) && !specs.includes('expo-notifications'), JSON.stringify(specs));
  check('no push-token API is used anywhere in the app',
    !files.some((f) =>
      /getExpoPushTokenAsync|getDevicePushTokenAsync|addPushTokenListener|setAutoServerRegistrationEnabledAsync|registerTaskAsync/.test(
        readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''),
      ),
    ));
  // The transitive closure of the deep-imported build files, from the installed package.
  const build = join(appDir, 'node_modules/expo-notifications/build');
  const seen = new Set();
  const nativeNames = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of src.matchAll(/requireNativeModule\(\s*'([^']+)'/g)) nativeNames.add(m[1]);
    for (const m of src.matchAll(/(?:from|import)\s*'(\.[^']+)'/g)) {
      for (const suffix of ['.android.js', '.ios.js', '.native.js', '.js']) {
        const target = join(dirname(file), m[1]) + suffix;
        if (existsSync(target)) visit(target);
      }
    }
  };
  for (const s of specs) {
    const base = join(appDir, 'node_modules', s);
    let any = false;
    for (const suffix of ['.android.js', '.ios.js', '.native.js', '.js']) {
      if (existsSync(base + suffix)) {
        visit(base + suffix);
        any = true;
      }
    }
    if (!any) check(`deep import exists: ${s}`, false);
  }
  const closure = [...seen].map((f) => f.slice(build.length + 1));
  check('the deep imports never reach the push-token code, its Expo Go throw or the package index',
    closure.length > 10 && !closure.some((f) => /DevicePushTokenAutoRegistration|TokenEmitter|warnOfExpoGoPushUsage|getExpoPushTokenAsync|getDevicePushTokenAsync|updateDevicePushTokenAsync|^index\.js$/.test(f)),
    closure.join(','));
  const androidList = lib.slice(lib.indexOf('android: ['), lib.indexOf('],', lib.indexOf('android: [')));
  const missing = [...nativeNames].filter((n) => !androidList.includes(`'${n}'`));
  check('every native module the imported files bind is checked before loading them (Android list)', nativeNames.size >= 5 && missing.length === 0, `missing: ${missing.join(', ')}`);
  // Phase 18 item 0: the notification icon through the expo-notifications
  // config plugin (the Chairperson's decision of 2026-10-11). The entry
  // carries exactly the small icon and its tint; sounds, defaultChannel (an
  // FCM setting), mode and enableBackgroundRemoteNotifications (iOS remote
  // pushes) stay unset because the wallet uses no push service.
  const appJson = JSON.parse(read('app.json'));
  const notificationPlugins = (appJson.expo.plugins ?? []).filter((p) => (Array.isArray(p) ? p[0] : p) === 'expo-notifications');
  const notificationProps = Array.isArray(notificationPlugins[0]) ? notificationPlugins[0][1] : undefined;
  check('app.json lists the expo-notifications config plugin exactly once, with properties',
    notificationPlugins.length === 1 && notificationProps !== null && typeof notificationProps === 'object', JSON.stringify(notificationPlugins));
  check('its properties are exactly { icon, color }: no sounds, defaultChannel, mode or enableBackgroundRemoteNotifications',
    JSON.stringify(Object.keys(notificationProps ?? {}).sort()) === JSON.stringify(['color', 'icon']), JSON.stringify(notificationProps));
  check('the icon is ./assets/notification-icon.png', notificationProps?.icon === './assets/notification-icon.png', String(notificationProps?.icon));
  check('the tint colour is the light theme accent #a65d13 (src/theme-palette.ts lightTheme.accent)',
    notificationProps?.color === '#a65d13' && lightTheme.accent === notificationProps?.color, `${notificationProps?.color} vs ${lightTheme.accent}`);
  const iconFile = join(appDir, 'assets/notification-icon.png');
  check('the generator writes the same path the plugin entry names', resolvePath(NOTIFICATION_ICON_PATH) === resolvePath(iconFile), NOTIFICATION_ICON_PATH);
  let icon = null;
  try {
    icon = existsSync(iconFile) ? decodePng(readFileSync(iconFile)) : null;
  } catch (e) {
    check('the icon decodes as an 8-bit RGBA PNG with valid chunk CRCs', false, String(e));
  }
  check('the icon file exists and is a 96 x 96 PNG (the plugin documentation\'s "96x96 all-white png with transparency")',
    icon !== null && icon.width === 96 && icon.height === 96 && NOTIFICATION_ICON_SIZE === 96, icon ? `${icon.width} x ${icon.height}` : 'missing');
  const allWhite = (rgba) => {
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i] !== 255 || rgba[i + 1] !== 255 || rgba[i + 2] !== 255) return false;
    return true;
  };
  check('every pixel of the icon is white (R = G = B = 255, transparent ones too); only alpha varies', icon !== null && allWhite(icon.rgba));
  if (icon) {
    let opaque = 0;
    let clear = 0;
    let borderClear = true;
    for (let y = 0; y < icon.height; y++) {
      for (let x = 0; x < icon.width; x++) {
        const a = icon.rgba[(y * icon.width + x) * 4 + 3];
        if (a === 255) opaque++;
        if (a === 0) clear++;
        if ((x < 8 || y < 8 || x >= 88 || y >= 88) && a !== 0) borderClear = false;
      }
    }
    check('the icon has both a solid mark and a transparent background (about a third to two thirds opaque)',
      opaque > 96 * 96 * 0.3 && clear > 96 * 96 * 0.3, `opaque ${opaque}, transparent ${clear}`);
    check('the 8-pixel border (2 dp at 24 dp) is fully transparent', borderClear);
    const flipped = new Uint8Array(icon.rgba);
    flipped[(48 * 96 + 48) * 4] = 254;
    check('the whiteness test refuses a single off-white pixel (self-test)', !allWhite(flipped));
  }
  const model = renderNotificationIcon();
  check('the checked-in icon is exactly what scripts/make-notification-icon.mjs draws (reproducible from source)',
    icon !== null && Buffer.from(icon.rgba).equals(Buffer.from(model)));
  if (existsSync(iconFile)) {
    const corrupt = Buffer.from(readFileSync(iconFile));
    corrupt[40] ^= 0xff;
    let refused = false;
    try {
      decodePng(corrupt);
    } catch {
      refused = true;
    }
    check('the PNG reader refuses a file with one corrupted byte (self-test)', refused);
  }
  // The installed plugin's behaviour this entry relies on (expo-notifications
  // 57.0.22, plugin/build/withNotificationsAndroid.js and withNotificationsIOS.js).
  const pluginAndroid = read('node_modules/expo-notifications/plugin/build/withNotificationsAndroid.js');
  check('the installed plugin writes the icon as @drawable/notification_icon at 24 px x density and the local-notification meta-data',
    /BASELINE_PIXEL_SIZE = 24/.test(pluginAndroid) &&
      pluginAndroid.includes("'expo.modules.notifications.default_notification_icon'") &&
      pluginAndroid.includes("'expo.modules.notifications.default_notification_color'") &&
      pluginAndroid.includes("NOTIFICATION_ICON = 'notification_icon'") &&
      pluginAndroid.includes("NOTIFICATION_ICON_COLOR = 'notification_icon_color'"));
  const pluginIos = read('node_modules/expo-notifications/plugin/build/withNotificationsIOS.js');
  check('the installed iOS plugin sets aps-environment (default development) only when absent — the entitlement recorded as accepted in docs/RELEASE.md',
    /mode = 'development'/.test(pluginIos) && /config\.modResults\['aps-environment'\] = mode/.test(pluginIos));
  const releaseDoc = readFileSync(join(appDir, '../docs/RELEASE.md'), 'utf8');
  check('docs/RELEASE.md records the icon as done and the aps-environment entitlement as accepted',
    /Notification icon \(done/.test(releaseDoc) && /aps-environment/.test(releaseDoc) && /accepted/i.test(releaseDoc) && !/Notification icon \(placeholder today\)/.test(releaseDoc));
  const manifest = read('node_modules/expo-notifications/android/src/main/AndroidManifest.xml');
  check('the installed library declares POST_NOTIFICATIONS and RECEIVE_BOOT_COMPLETED itself',
    manifest.includes('android.permission.POST_NOTIFICATIONS') && manifest.includes('android.permission.RECEIVE_BOOT_COMPLETED'));
  const pkg = JSON.parse(read('package.json'));
  check('expo-notifications is a dependency on the SDK 57 line', /^~57\./.test(pkg.dependencies['expo-notifications'] ?? ''));
  const privacyDoc = readFileSync(join(appDir, '../docs/PRIVACY.md'), 'utf8');
  check('docs/PRIVACY.md describes the local reminders and that no notification server is contacted',
    /Local reminders/.test(privacyDoc) && /no push service/i.test(privacyDoc));
}

// Phase 23 item 2: the launcher-badge permissions that ShortcutBadger 1.1.22
// (a dependency of expo-notifications, android/build.gradle line 45) adds
// to the Android manifest are removed by the wallet's own config plugin
// app/plugins/withoutShortcutBadger.js. The sixteen names below are the
// <uses-permission> entries of the library's own AndroidManifest.xml
// (ShortcutBadger-1.1.22.aar, lines 19-50; its four
// com.android.launcher.permission.* lines are commented out) and exactly
// the badge entries `aapt2 dump permissions` listed in every kept APK on
// 2026-10-27. The plugin's manifest change is run here on a fake manifest;
// the MERGED manifest needs a Gradle build and is checked there.
{
  const SHORTCUT_BADGER_1_1_22 = [
    'com.sec.android.provider.badge.permission.READ',
    'com.sec.android.provider.badge.permission.WRITE',
    'com.htc.launcher.permission.READ_SETTINGS',
    'com.htc.launcher.permission.UPDATE_SHORTCUT',
    'com.sonyericsson.home.permission.BROADCAST_BADGE',
    'com.sonymobile.home.permission.PROVIDER_INSERT_BADGE',
    'com.anddoes.launcher.permission.UPDATE_COUNT',
    'com.majeur.launcher.permission.UPDATE_BADGE',
    'com.huawei.android.launcher.permission.CHANGE_BADGE',
    'com.huawei.android.launcher.permission.READ_SETTINGS',
    'com.huawei.android.launcher.permission.WRITE_SETTINGS',
    'android.permission.READ_APP_BADGE',
    'com.oppo.launcher.permission.READ_SETTINGS',
    'com.oppo.launcher.permission.WRITE_SETTINGS',
    'me.everything.badger.permission.BADGE_COUNT_READ',
    'me.everything.badger.permission.BADGE_COUNT_WRITE',
  ];
  const PLUGIN_ENTRY = './plugins/withoutShortcutBadger';
  const pluginListed = (appJsonObject) => (appJsonObject?.expo?.plugins ?? []).filter((p) => (Array.isArray(p) ? p[0] : p) === PLUGIN_ENTRY).length === 1;
  const appJsonObject = JSON.parse(read('app.json'));
  check('app.json lists the wallet\'s own plugin ./plugins/withoutShortcutBadger exactly once', pluginListed(appJsonObject));
  const notificationsLib = read('node_modules/expo-notifications/android/build.gradle');
  check('the installed expo-notifications still depends on ShortcutBadger 1.1.22 (the version the list was read from)',
    notificationsLib.includes("implementation 'me.leolin:ShortcutBadger:1.1.22@aar'"));
  const pluginRequire = createRequire(join(appDir, 'package.json'));
  const plugin = pluginRequire(join(appDir, 'plugins/withoutShortcutBadger.js'));
  check('the plugin removes exactly the sixteen permissions ShortcutBadger 1.1.22 declares, nothing more',
    JSON.stringify([...plugin.SHORTCUT_BADGER_PERMISSIONS]) === JSON.stringify(SHORTCUT_BADGER_1_1_22), JSON.stringify(plugin.SHORTCUT_BADGER_PERMISSIONS));
  const applyPlugin = async (fn) => {
    const config = fn({ name: 'Shiba Wallet', slug: 'shiba-wallet' });
    const modResults = {
      manifest: {
        $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
        'uses-permission': [{ $: { 'android:name': 'android.permission.INTERNET' } }, { $: { 'android:name': 'android.permission.POST_NOTIFICATIONS' } }],
      },
    };
    const out = await config.mods.android.manifest({
      ...config,
      modResults,
      modRequest: { platform: 'android', modName: 'manifest', projectRoot: appDir, platformProjectRoot: appDir, introspect: true },
    });
    return out.modResults.manifest;
  };
  const generated = await applyPlugin(plugin);
  const removed = generated['uses-permission'].filter((u) => u.$['tools:node'] === 'remove').map((u) => u.$['android:name']);
  const kept = generated['uses-permission'].filter((u) => u.$['tools:node'] === undefined).map((u) => u.$['android:name']);
  check('its manifest change declares the tools namespace (Android: "All markers belong to the Android tools namespace")',
    generated.$['xmlns:tools'] === 'http://schemas.android.com/tools');
  check('…and writes one <uses-permission tools:node="remove"> per name, in the library\'s order',
    JSON.stringify(removed) === JSON.stringify(SHORTCUT_BADGER_1_1_22), JSON.stringify(removed));
  check('…leaving every other permission alone (INTERNET and the reminders\' POST_NOTIFICATIONS stay requested)',
    JSON.stringify(kept) === JSON.stringify(['android.permission.INTERNET', 'android.permission.POST_NOTIFICATIONS']), JSON.stringify(kept));
  check('the wallet never asks for a badge (the reason the permissions can go)',
    FOREGROUND_BEHAVIOR.shouldSetBadge === false && read('src/wallet/notifications.ts').includes('allowBadge: false'));
  const unlisted = structuredClone(appJsonObject);
  unlisted.expo.plugins = unlisted.expo.plugins.filter((p) => (Array.isArray(p) ? p[0] : p) !== PLUGIN_ENTRY);
  check('mutant (the plugin dropped from app.json) is caught', !pluginListed(unlisted));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);

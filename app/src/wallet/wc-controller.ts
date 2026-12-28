// Explicit .ts extensions: this module is imported by scripts/check-wc.mjs
// under Node's type stripping, which resolves relative specifiers literally.
import {
  ERC5792_ERRORS,
  WC_ERRORS,
  WcRequestRejection,
  accountMismatchMessage,
  decideGetCapabilities,
  decideSupportedExecutionPermissions,
  decideSwitchChain,
  declineProposal,
  describeBrowserIdentity,
  describeProposal,
  describeVerifyContext,
  parseWcRequest,
  applySiweGate,
  siweSheetState,
  respondApproved,
  respondRejected,
  sessionAddressesOf,
  sessionBindsAddress,
  sessionChainsOf,
  saveSmartBinding,
  loadSmartBindings,
  smartAccountMismatchMessage,
  smartBindingKey,
  summarizeSessions,
  type ParsedWcRequest,
  type WcSmartBinding,
  type WcClient,
  type WcDappIdentity,
  type WcProposalSummary,
  type WcRequestEvent,
  type WcSessionSummary,
} from './walletconnect.ts';
import type { KeyValueStore } from './tokens.ts';
import { notifyWcEvent } from './wc-extensions.ts';
import { WC_UNKNOWN_DAPP_NAME } from './wc-sent.ts';
import { t } from '../i18n/index.ts';

/**
 * The notice for a request or a connection request whose expiry the library
 * reported (dropExpired). `actedOn` is true when the user had already
 * answered the item and the wallet was still carrying the answer out.
 */
export function expiredNotice(label: string, who: string, actedOn: boolean, isRequest: boolean): string {
  if (!actedOn) return `A ${label} from ${who} expired before it was answered.`;
  return isRequest
    ? `A ${label} from ${who} expired while the wallet was carrying out your answer to it. If you approved a transaction, it may still be sent: check Activity.`
    : `A ${label} from ${who} expired while the wallet was carrying out your answer to it. Check Connected apps to see whether the connection was made.`;
}

/**
 * The notice for a connection the dApp ended (onSessionDelete). `dropped` is
 * the number of its requests that left the queue; `actedOn` is true when the
 * user had already answered one of them and the wallet was still carrying
 * that answer out, in which case "cancelled" would be false for it: an
 * approved transaction may still be sent.
 */
export function sessionEndedNotice(name: string, dropped: number, actedOn: boolean): string {
  if (dropped === 0) return `${name} disconnected.`;
  if (!actedOn) return `${name} disconnected; its ${dropped} pending request(s) were cancelled.`;
  return (
    `${name} disconnected; its ${dropped} pending request(s) were removed. The wallet was carrying out your answer ` +
    'to one of them. If you approved a transaction, it may still be sent: check Activity.'
  );
}

/**
 * The notice for a connection that left the list of active connections
 * without a session_delete event (refreshSessions, slice 36-44): the user
 * ended it with Disconnect, which the WalletConnect client carries out
 * without that event, or the client dropped it in some other silent way.
 * `name` is the dApp's name read before the connection went; `dropped` is
 * the number of its requests that left the queue (at least one: with none,
 * no notice is given); `actedOn` is as in sessionEndedNotice. The dApp did
 * not end the connection, so the sentence does not say that it disconnected.
 */
export function connectionGoneNotice(name: string, dropped: number, actedOn: boolean): string {
  return actedOn
    ? t('wc.connectionGone.removedActedOn', { name, count: dropped })
    : t('wc.connectionGone.removed', { name, count: dropped });
}

/**
 * The notice for requests the in-app browser withdrew (onRequestsWithdrawn).
 * `base` is the bridge's sentence, which says whose requests they were and
 * why they were withdrawn. "Nothing was signed for them." is true only when
 * the wallet was not carrying out the user's answer to one of them; the
 * bridge cannot know that, so the controller adds the ending.
 */
export function withdrawnNotice(base: string, actedOn: boolean): string {
  return actedOn
    ? `${base} The wallet was carrying out your answer to one of them. If you approved a transaction, it may still be sent: check Activity.`
    : `${base} Nothing was signed for them.`;
}

/**
 * App-wide WalletConnect request queue (phase 6, item 5). Pure TypeScript
 * with no React or React Native imports, so scripts/check-wc.mjs drives it
 * against a fake WalletKit client exactly as the app does.
 *
 * What it owns:
 *  - the SDK event listeners (session_proposal, session_request,
 *    session_delete, session_request_expire, proposal_expire), attached
 *    once for the life of the app by WalletConnectContext;
 *  - the approval queue: proposals and signing requests, strictly one at
 *    a time in arrival order (the head is the only item the UI shows);
 *  - the lock hold: while `locked` is true the head is null, so no
 *    approval UI renders and nothing can be claimed for action — items
 *    stay queued, untouched, until unlock;
 *  - automatic answers that need no user decision and touch no key:
 *    malformed / unsupported / wrong-chain requests, and requests for a
 *    session bound to an account other than the active one (phase 6
 *    item 3 — a session is bound to the EVM address it was approved
 *    with), are declined with the matching SDK error at once (never left
 *    to time out), and
 *    wallet_switchEthereumChain to the already-active chain is answered
 *    null (decideSwitchChain). These are answered even while locked: they
 *    reveal nothing and leaving them unanswered would block the SDK's own
 *    one-at-a-time request queue behind the lock screen;
 *  - notices: plain-language lines about those automatic answers,
 *    disconnects and expiries, for the UI to show.
 *
 * What it never does: sign, or decline a request because time passed. A
 * request only leaves the queue by an explicit user decision, by the dApp
 * deleting the session (session_delete — the SDK already failed its
 * pending requests with USER_DISCONNECTED, per sign-client engine
 * deleteSession), or by the SDK's own expiry event
 * (session_request_expire / proposal_expire, which the SDK emits after
 * deleting the pending item itself — engine deletePendingSessionRequest).
 *
 * Why an app-level queue at all, given the SDK already serializes: the
 * sign-client (src/controllers/engine.ts processSessionRequestQueue /
 * emitSessionRequest, 2.25.0) emits ONE session_request at a time, marks
 * its queue active until the wallet responds, and never re-emits an id it
 * already emitted in this process. A request emitted while no listener was
 * attached (previously: whenever the Connections screen was not mounted)
 * was therefore lost until an app restart AND blocked every later request.
 * The global listener removes that failure; this queue additionally keeps
 * proposals and requests in one ordered line and implements the lock hold.
 *
 * Smart-account sessions (phase 7 items 2 and 3): a session approved with
 * the smart account's address has a WcSmartBinding (walletconnect.ts),
 * loaded from storage at attach and written before such a session is
 * approved. Its requests are served only while the binding's OWNER is the
 * active account, `from` fields are checked against the smart-account
 * address, and it additionally gets the ERC-5792 methods:
 * wallet_getCapabilities and wallet_getCallsStatus are answered
 * automatically (they reveal no key and sign nothing), wallet_sendCalls is
 * queued for approval like a transaction.
 */

export type WcQueueItem =
  | {
      type: 'proposal';
      key: string;
      event: { id: number; params: unknown };
      summary: WcProposalSummary;
      /** WalletConnect Verify result for the proposer (walletconnect.ts describeVerifyContext). */
      identity: WcDappIdentity;
    }
  | {
      type: 'request';
      key: string;
      event: WcRequestEvent;
      parsed: ParsedWcRequest;
      /** The active chain the request was validated against on arrival. */
      chain: string;
      /**
       * The session's bound EVM address: the active account's EOA on
       * arrival, or — for a smart-account session — the smart-account
       * address (whose owner was the active EOA on arrival). Approval
       * re-checks it (see staleAccountError).
       */
      address: string;
      /** The smart-account binding, or null for an EOA session. */
      smart: WcSmartBinding | null;
      /**
       * WalletConnect Verify result for THIS request (the SDK resolves it per
       * message, against the session peer's claimed URL).
       */
      identity: WcDappIdentity;
    };

export interface WcNotice {
  id: number;
  text: string;
}

export interface WcControllerSnapshot {
  /** Every queued item, arrival order. */
  queue: readonly WcQueueItem[];
  /** The item the UI may show — queue[0], or null while locked. */
  head: WcQueueItem | null;
  locked: boolean;
  /** Key of the item currently being acted on (spinner), or null. */
  busyKey: string | null;
  /**
   * True while the wallet is still carrying out the user's answer to an item
   * that has left the queue: it expired, its dApp ended the connection, or
   * the in-app browser withdrew it. Until that ends nothing else can be
   * approved (a decline still works); see WcController.detachedKeys.
   */
  answerOutstanding: boolean;
  sessions: readonly WcSessionSummary[];
  /** Newest first, at most MAX_NOTICES. */
  notices: readonly WcNotice[];
  /** Known smart-account bindings (for session labels). */
  smartBindings: readonly WcSmartBinding[];
}

export interface WcControllerContext {
  /** The ACTIVE account's EVM address, or null when unavailable. */
  address: string | null;
  /** CAIP-2 id of the ACTIVE EVM chain (config/evm-chain.ts). */
  activeChain: string;
  /**
   * Display label for one of this wallet's addresses, e.g.
   * "Account 1 (0x9858…Eda94)", or null for an unknown address. Used only
   * in plain-language messages.
   */
  labelFor?: (address: string) => string | null;
  /**
   * wallet_getCallsStatus lookup (provider-supplied: needs the batch store
   * and the bundler). Absent → the request is declined as unknown.
   */
  lookupCallsStatus?: (args: {
    id: string;
    from: string;
    dappUrl: string;
  }) => Promise<{ result: unknown } | { error: { code: number; message: string } }>;
  /** True when an app-provided wallet_sendCalls id was already used. */
  callsIdKnown?: (args: { id: string; from: string; dappUrl: string }) => Promise<boolean>;
  /**
   * The smart accounts whose control the key of the regular account `owner`
   * holds on `chain` (provider-supplied: it reads the wallet's accounts and
   * the AA configuration, and on a network configured with a SimpleAccount
   * factory reads that account's address from the factory, bounded in time;
   * activity-sentences.ts ownedSmartAccountsOfOwner). Asked for every
   * eth_sendTransaction on a connection made with the regular account, so
   * that the parser refuses a call with call data to one of them
   * (walletconnect.ts OWNED_SMART_ACCOUNT_WC_REFUSAL). Absent, rejecting, or
   * answering anything but an array means that the list is not known, and
   * the parser then refuses every such call with call data.
   */
  ownedSmartAccounts?: (args: { owner: string; chain: string }) => Promise<readonly string[]>;
}

const MAX_NOTICES = 5;

/**
 * The in-app browser's first-hand identity of an event, or null for every
 * WalletConnect event (feature 79; docs/DAPP_BROWSER.md section 2.7). Only
 * the browser bridge (browser-bridge.ts) sets `browserOrigin`, and only on
 * events it emits itself: negative ids and "browser:" topics, which the
 * WalletConnect SDK never produces (its ids are positive, from
 * @walletconnect/jsonrpc-utils payloadId, and its topics are hex). The
 * composite client also strips the field from anything WalletKit emits, so
 * a WalletConnect event can never borrow this identity.
 */
function browserIdentityOf(event: unknown, browserScoped: boolean): WcDappIdentity | null {
  if (!browserScoped) return null;
  const origin = (event as { browserOrigin?: unknown } | null)?.browserOrigin;
  return typeof origin === 'string' && origin !== '' ? describeBrowserIdentity(origin) : null;
}

export class WcController {
  client: WcClient;
  getContext: () => WcControllerContext;
  queue: WcQueueItem[] = [];
  locked: boolean;
  busyKey: string | null = null;
  /**
   * Items that left the queue while the user's answer to them was being
   * carried out (an expiry, a session the dApp ended, a request the in-app
   * browser withdrew). The action itself goes on: in pass p32-7f a payment
   * was signed and sent after its request had expired. The busy mark cannot
   * stay on such an item, because the sheet draws the queue's new head, so
   * the key moves here, and while this set is not empty nothing can be
   * approved (canApprove). Without it the next request could be approved
   * beside an action that is still signing or sending; for a regular
   * account that could be two transactions quoted at the same nonce. A key
   * leaves the set when its action ends (release or complete), and only
   * then. An action that never ends therefore blocks approvals until the
   * app is restarted; the sheet says so (wc.wait.earlier). A decline is
   * not held back: it signs nothing.
   */
  detachedKeys = new Set<string>();
  /**
   * The requests that onRequest is still routing, by key, with the topic of
   * their connection and whether they left meanwhile. Routing awaits before
   * a request is queued (the stored bindings at start-up, the smart accounts
   * of a regular account, a batch id), and a session_delete, an expiry or a
   * withdrawal by the in-app browser can arrive during such a wait. It then
   * finds nothing in the queue to remove, so it marks the arriving request
   * as left instead, and onRequest drops it without an answer: the
   * connection is gone, the SDK has expired the request, or the bridge has
   * already answered the page. Each entry is removed when onRequest returns,
   * so the map holds only the requests being routed at that moment.
   */
  arriving = new Map<string, { topic: string; left: boolean }>();
  sessions: WcSessionSummary[] = [];
  /** The topics of the last successful read of the active connections; null before the first. */
  knownTopics: Set<string> | null = null;
  /** The dApp name of each connection of the last successful read, by topic. */
  knownNames = new Map<string, string>();
  /**
   * The connections whose end has been handled, by topic: by onSessionDelete
   * (the dApp, or the in-app browser, ended it) or by refreshSessions (it
   * left the list without that event). Each end is handled once, by
   * whichever comes first; the WalletConnect client deletes a session
   * before it emits session_delete, with awaits in between, so a read of
   * the sessions can come first. `noticed` says whether a notice was given.
   * A topic leaves the map when a successful read lists it again (an in-app
   * browser origin that is connected again has the same topic).
   */
  endedTopics = new Map<string, { name: string; noticed: boolean }>();
  notices: WcNotice[] = [];
  noticeSeq = 0;
  listeners = new Set<() => void>();
  snapshotCache: WcControllerSnapshot | null = null;
  /** Smart-account bindings keyed by smartBindingKey(chain, address). */
  smartBindings = new Map<string, WcSmartBinding>();
  /** Persistence for the bindings; null keeps them in memory only. */
  bindingStore: KeyValueStore | null;
  /** Resolves once stored bindings are loaded (requests wait for it). */
  bindingsReady: Promise<void> = Promise.resolve();

  // No TS parameter properties: Node's strip-only type stripping (used by
  // scripts/check-wc.mjs) rejects them.
  constructor(
    client: WcClient,
    getContext: () => WcControllerContext,
    options: { locked?: boolean; bindingStore?: KeyValueStore | null } = {},
  ) {
    this.client = client;
    this.getContext = getContext;
    this.locked = options.locked ?? false;
    this.bindingStore = options.bindingStore ?? null;
  }

  // ------------------------------------------------------------ store API

  /** Subscribe to snapshot changes (React useSyncExternalStore shape). */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Stable snapshot object until the next change. */
  getSnapshot = (): WcControllerSnapshot => {
    if (!this.snapshotCache) {
      this.snapshotCache = {
        queue: [...this.queue],
        head: this.locked ? null : (this.queue[0] ?? null),
        locked: this.locked,
        busyKey: this.busyKey,
        answerOutstanding: this.detachedKeys.size > 0,
        sessions: [...this.sessions],
        notices: [...this.notices],
        smartBindings: [...this.smartBindings.values()],
      };
    }
    return this.snapshotCache;
  };

  emit(): void {
    this.snapshotCache = null;
    for (const listener of [...this.listeners]) listener();
  }

  // ---------------------------------------------------------- SDK wiring

  /** Registers the SDK listeners; returns the detach function. */
  attach(): () => void {
    const onProposal = (e: { id: number; params: unknown }) => this.onProposal(e);
    // Returns the routing promise (emitters ignore it; tests can await it).
    const onRequest = (e: WcRequestEvent) => this.onRequest(e).catch(() => undefined);
    const onDelete = (e: { topic?: string }) => this.onSessionDelete(e);
    const onRequestExpire = (e: { id?: number }) => this.onRequestExpire(e);
    const onProposalExpire = (e: { id?: number }) => this.onProposalExpire(e);
    const onWithdrawn = (e: { ids?: unknown; notice?: unknown }) => this.onRequestsWithdrawn(e);
    this.client.on('session_proposal', onProposal as never);
    this.client.on('session_request', onRequest as never);
    this.client.on('session_delete', onDelete as never);
    this.client.on('session_request_expire', onRequestExpire as never);
    this.client.on('proposal_expire', onProposalExpire as never);
    this.client.on('browser_requests_withdrawn', onWithdrawn as never);
    if (this.bindingStore) {
      const store = this.bindingStore;
      this.bindingsReady = loadSmartBindings(store).then((list) => {
        for (const b of list) {
          const key = smartBindingKey(b.chain, b.address);
          if (!this.smartBindings.has(key)) this.smartBindings.set(key, b);
        }
        this.emit();
      });
    }
    this.refreshSessions();
    return () => {
      this.client.off('session_proposal', onProposal as never);
      this.client.off('session_request', onRequest as never);
      this.client.off('session_delete', onDelete as never);
      this.client.off('session_request_expire', onRequestExpire as never);
      this.client.off('proposal_expire', onProposalExpire as never);
      this.client.off('browser_requests_withdrawn', onWithdrawn as never);
    };
  }

  refreshSessions(): void {
    try {
      const active = this.client.getActiveSessions();
      const summaries = summarizeSessions(active);
      this.sessions = summaries;
      // Observers (wc-extensions.ts) learn which connections are gone, and
      // the requests of a connection that went without a session_delete
      // leave (endedWithoutEvent). Only a successful read is compared, so a
      // failed read ends nothing.
      const now = new Set(Object.keys(active));
      const namesBefore = this.knownNames;
      if (this.knownTopics !== null) {
        for (const topic of this.knownTopics) {
          if (now.has(topic)) continue;
          notifyWcEvent({ kind: 'connection-ended', topic });
          this.endedWithoutEvent(topic, namesBefore.get(topic) ?? WC_UNKNOWN_DAPP_NAME);
        }
      }
      for (const topic of now) this.endedTopics.delete(topic);
      this.knownTopics = now;
      this.knownNames = new Map(summaries.map((s) => [s.topic, s.name]));
    } catch {
      this.sessions = [];
    }
    this.emit();
  }

  /** The bound address(es) of the live session for `topic` (empty if unknown). */
  sessionAddresses(topic: string): string[] {
    try {
      return sessionAddressesOf(this.client.getActiveSessions()[topic]);
    } catch {
      return [];
    }
  }

  /** Chains the live session for `topic` exposes (empty if unknown). */
  sessionChains(topic: string): string[] {
    try {
      return sessionChainsOf(this.client.getActiveSessions()[topic]);
    } catch {
      return [];
    }
  }

  dappName(topic: string): string {
    return this.sessions.find((s) => s.topic === topic)?.name ?? WC_UNKNOWN_DAPP_NAME;
  }

  /** The requesting dApp's URL from the live session (the ERC-5792 app scope). */
  dappUrl(topic: string): string {
    try {
      const session = this.client.getActiveSessions()[topic] as
        | { peer?: { metadata?: { url?: unknown } } }
        | undefined;
      const url = session?.peer?.metadata?.url;
      return typeof url === 'string' ? url : '';
    } catch {
      return '';
    }
  }

  /**
   * Records a smart-account binding (in memory at once, then persisted).
   * Called BEFORE approving a smart-account session, so requests that
   * arrive right after settlement find it.
   */
  async rememberSmartBinding(binding: WcSmartBinding): Promise<void> {
    this.smartBindings.set(smartBindingKey(binding.chain, binding.address), binding);
    this.emit();
    if (this.bindingStore) await saveSmartBinding(binding, this.bindingStore);
  }

  /** The smart-account binding of a session, or null (EOA or unknown). */
  smartBindingFor(topic: string): WcSmartBinding | null {
    const addresses = this.sessionAddresses(topic);
    for (const chain of this.sessionChains(topic)) {
      for (const address of addresses) {
        const binding = this.smartBindings.get(smartBindingKey(chain, address));
        if (binding) return binding;
      }
    }
    return null;
  }

  /**
   * The smart accounts the key of the regular account `owner` controls on
   * `chain`, for the parser's refusal of calls to them: the provider's list
   * (WcControllerContext.ownedSmartAccounts) together with the address of
   * every smart-account binding this controller holds for that owner and
   * chain (a SimpleAccount a connection was made with, also after the
   * network's factory has changed). Null when the provider's list is not
   * known: no provider, a rejected lookup, or an answer that is not an
   * array. The
   * bindings alone never stand in for it, because they hold only the
   * accounts a connection was once made with.
   */
  async ownedSmartAccountsOf(context: WcControllerContext, owner: string, chain: string): Promise<string[] | null> {
    if (!context.ownedSmartAccounts) return null;
    let listed: unknown;
    try {
      listed = await context.ownedSmartAccounts({ owner, chain });
    } catch {
      return null;
    }
    if (!Array.isArray(listed) || !listed.every((a) => typeof a === 'string')) return null;
    const out: string[] = [...(listed as string[])];
    const lowerOwner = owner.toLowerCase();
    for (const binding of this.smartBindings.values()) {
      if (binding.chain === chain && binding.owner.toLowerCase() === lowerOwner) out.push(binding.address);
    }
    return out;
  }

  addNotice(text: string): void {
    this.noticeSeq += 1;
    this.notices = [{ id: this.noticeSeq, text }, ...this.notices].slice(0, MAX_NOTICES);
    this.emit();
  }

  dismissNotice(id: number): void {
    this.notices = this.notices.filter((n) => n.id !== id);
    this.emit();
  }

  // -------------------------------------------------------------- events

  onProposal(event: { id: number; params: unknown }): void {
    const key = `p:${event.id}`;
    if (this.queue.some((i) => i.key === key)) return; // at-least-once delivery
    const { activeChain } = this.getContext();
    const summary = describeProposal(event, [activeChain]);
    this.queue.push({
      type: 'proposal',
      key,
      event,
      summary,
      // The SDK delivers verifyContext beside id/params (sign-client 2.25.0
      // engine.ts onSessionProposal); it is read defensively. A proposal from
      // the in-app browser carries the web view's origin instead.
      identity:
        browserIdentityOf(event, event.id < 0) ??
        describeVerifyContext((event as { verifyContext?: unknown }).verifyContext, summary.url),
    });
    this.emit();
  }

  /**
   * Routes one session_request: automatic answer (decline / switch no-op)
   * or into the approval queue. Returns when any automatic answer has been
   * sent, so tests can await it.
   */
  async onRequest(event: WcRequestEvent): Promise<void> {
    const key = `r:${event.id}`;
    // A request delivered again while the answer to its first delivery is
    // still being carried out (detachedKeys) is not queued: declining the
    // copy would end the hold of the original (complete removes the key).
    // Nor is one delivered again while its first delivery is still being
    // routed (arriving).
    if (this.queue.some((i) => i.key === key) || this.detachedKeys.has(key) || this.arriving.has(key)) return; // at-least-once delivery
    this.arriving.set(key, { topic: event.topic, left: false });
    try {
      await this.routeRequest(event, key);
    } finally {
      this.arriving.delete(key);
    }
  }

  /**
   * After a wait in routeRequest: true while the request `key` may still be
   * answered or queued, that is, it was not queued or carried out meanwhile
   * by another delivery, and it did not leave (its connection ended, it
   * expired, or the in-app browser withdrew it; see arriving).
   */
  stillArriving(key: string): boolean {
    return !this.queue.some((i) => i.key === key) && !this.detachedKeys.has(key) && this.arriving.get(key)?.left !== true;
  }

  /** Marks the arriving requests that `matches` selects as left (see arriving). */
  markLeft(matches: (key: string, topic: string) => boolean): void {
    for (const [key, entry] of this.arriving) {
      if (matches(key, entry.topic)) entry.left = true;
    }
  }

  /** The body of onRequest, run while the request is marked as arriving. */
  async routeRequest(event: WcRequestEvent, key: string): Promise<void> {
    if (this.bindingStore) {
      await this.bindingsReady;
      if (!this.stillArriving(key)) return; // redelivered, or left while waiting
    }
    const context = this.getContext();
    const { address, activeChain, labelFor } = context;
    const method = event.params?.request?.method;
    const dapp = this.dappName(event.topic);

    if (!address) {
      await this.autoDecline(event, { code: -32603, message: 'Wallet account unavailable.' }, dapp);
      return;
    }

    // Account binding: a session serves only the account it was approved
    // with. After an account switch its requests are declined with a
    // plain sentence naming the bound account — never signed by the
    // active one, never left pending (the SDK would block every later
    // request behind it). A smart-account session is served only while
    // its OWNER is the active account.
    const bound = this.sessionAddresses(event.topic);
    const smart = sessionBindsAddress(bound, address) ? null : this.smartBindingFor(event.topic);
    if (smart) {
      if (smart.owner.toLowerCase() !== address.toLowerCase()) {
        await this.autoDecline(
          event,
          {
            code: WC_ERRORS.unsupportedAccounts.code,
            message: smartAccountMismatchMessage(smart, address, labelFor),
          },
          dapp,
        );
        return;
      }
    } else if (!sessionBindsAddress(bound, address)) {
      await this.autoDecline(
        event,
        {
          code: WC_ERRORS.unsupportedAccounts.code,
          message: accountMismatchMessage(bound, address, labelFor),
        },
        dapp,
      );
      return;
    }
    // The address requests must name: the smart account, or the EOA.
    const boundAddress = smart ? smart.address : address;

    // ERC-5792 read-only methods: answered without UI (no key, no state
    // change). Chain first, exactly like every other request.
    if (method === 'wallet_getCapabilities' || method === 'wallet_getCallsStatus') {
      if (event.params?.chainId !== activeChain) {
        await this.autoDecline(
          event,
          {
            code: WC_ERRORS.unsupportedChains.code,
            message: 'This connection serves only the active chain.',
          },
          dapp,
        );
        return;
      }
      if (method === 'wallet_getCapabilities') {
        const answer = decideGetCapabilities(
          event.params?.request?.params,
          boundAddress,
          activeChain,
          smart !== null,
        );
        if ('error' in answer) {
          await this.autoDecline(event, answer.error, dapp);
          return;
        }
        try {
          await respondApproved(this.client, event.topic, event.id, answer.result);
        } catch {
          // Session gone mid-answer.
        }
        return;
      }
      const params = event.params?.request?.params;
      const id = Array.isArray(params) && typeof params[0] === 'string' ? params[0] : null;
      if (id === null) {
        await this.autoDecline(
          event,
          { code: ERC5792_ERRORS.invalidParams, message: 'wallet_getCallsStatus: expected [id].' },
          dapp,
        );
        return;
      }
      const answer =
        smart && context.lookupCallsStatus
          ? await context
              .lookupCallsStatus({ id, from: boundAddress, dappUrl: this.dappUrl(event.topic) })
              .catch((e: unknown) => ({
                error: { code: -32603, message: e instanceof Error ? e.message : 'Status lookup failed.' },
              }))
          : { error: { code: ERC5792_ERRORS.unknownBundle, message: 'Unknown bundle id.' } };
      if ('error' in answer) {
        // Status queries are routine polling: answered without a notice.
        try {
          await respondRejected(this.client, event.topic, event.id, answer.error);
        } catch {
          // Session gone.
        }
        return;
      }
      try {
        await respondApproved(this.client, event.topic, event.id, answer.result);
      } catch {
        // Session gone mid-answer.
      }
      return;
    }

    // ERC-7715 discovery (phase 8 item 2): answered without UI on Kernel
    // smart-account sessions, declined (5101) everywhere else.
    if (method === 'wallet_getSupportedExecutionPermissions') {
      if (event.params?.chainId !== activeChain) {
        await this.autoDecline(
          event,
          { code: WC_ERRORS.unsupportedChains.code, message: 'This connection serves only the active chain.' },
          dapp,
        );
        return;
      }
      const answer = decideSupportedExecutionPermissions(smart, activeChain);
      if ('error' in answer) {
        await this.autoDecline(event, answer.error, dapp);
        return;
      }
      try {
        await respondApproved(this.client, event.topic, event.id, answer.result);
      } catch {
        // Session gone mid-answer.
      }
      return;
    }

    if (method === 'wallet_switchEthereumChain') {
      const decision = decideSwitchChain(event, activeChain, this.sessionChains(event.topic));
      if (decision.kind === 'answer') {
        try {
          await respondApproved(this.client, event.topic, event.id, decision.result);
        } catch {
          // Session gone mid-answer; nothing else to do.
        }
        return;
      }
      await this.autoDecline(event, decision.error, dapp);
      return;
    }

    // A transaction on a connection made with the regular account: the smart
    // accounts that account's key controls, which the parser refuses as
    // targets of a call with call data (null when they are not known).
    let ownedSmartAccounts: readonly string[] | null = null;
    if (!smart && method === 'eth_sendTransaction') {
      ownedSmartAccounts = await this.ownedSmartAccountsOf(context, boundAddress, activeChain);
      if (!this.stillArriving(key)) return; // redelivered, or left while waiting
    }

    let parsed: ParsedWcRequest;
    try {
      parsed = parseWcRequest(
        event,
        boundAddress,
        activeChain,
        smart
          ? {
              smartAccount: {
                accountType: smart.accountType,
                signsMessages: smart.accountType === 'kernel-v3.3',
              },
            }
          : { ownedSmartAccounts },
      );
    } catch (e) {
      const rejection =
        e instanceof WcRequestRejection
          ? { code: e.code, message: e.message }
          : { code: -32603, message: 'The request could not be processed.' };
      await this.autoDecline(event, rejection, dapp);
      return;
    }
    if (parsed.kind === 'calls' && parsed.batch.id !== null && context.callsIdKnown) {
      const known = await context
        .callsIdKnown({ id: parsed.batch.id, from: boundAddress, dappUrl: this.dappUrl(event.topic) })
        .catch(() => false);
      if (!this.stillArriving(key)) return; // redelivered, or left while waiting
      if (known) {
        await this.autoDecline(
          event,
          {
            code: ERC5792_ERRORS.duplicateId,
            message: 'There is already a batch submitted with this id.',
          },
          dapp,
        );
        return;
      }
    }
    if (this.queue.some((i) => i.key === key)) return;
    const identity =
      browserIdentityOf(event, typeof event.topic === 'string' && event.topic.startsWith('browser:') && event.id < 0) ??
      describeVerifyContext((event as { verifyContext?: unknown }).verifyContext, this.dappUrl(event.topic));
    // Sign-In with Ethereum (EIP-4361): a sign-in for a site other than the
    // request origin needs the risk switch (walletconnect.ts applySiweGate).
    const siwe = siweSheetState(
      { parsed, identity, address: boundAddress, chain: activeChain, smart },
      Date.now(),
    );
    this.queue.push({
      type: 'request',
      key,
      event,
      parsed,
      chain: activeChain,
      address: boundAddress,
      smart,
      identity: applySiweGate(identity, siwe),
    });
    this.emit();
  }

  async autoDecline(
    event: WcRequestEvent,
    error: { code: number; message: string },
    dapp: string,
  ): Promise<void> {
    try {
      await respondRejected(this.client, event.topic, event.id, error);
    } catch {
      // Session already gone; the notice still tells the user what happened.
    }
    this.addNotice(
      `Declined ${event.params?.request?.method ?? 'a request'} from ${dapp}: ${error.message}`,
    );
  }

  /**
   * A connection left the list of active connections without a
   * session_delete (slice 36-44, register row C-108). The WalletConnect
   * client ends a connection the user disconnects without that event
   * (sign-client 2.25.0 engine disconnect: deleteSession with emitEvent
   * false), so its requests would stay in the queue, approvable, under a
   * name the wallet no longer has. They are handled as onSessionDelete
   * handles the requests of a connection the dApp ended: the queued ones
   * leave without an answer (none could reach the dApp), one being acted on
   * moves to the detached set, the arriving ones are marked as left, and a
   * notice names the dApp by the name read before the connection went. With
   * no request queued there is no notice: the user who pressed Disconnect
   * sees the list change. Proposals are not touched.
   */
  endedWithoutEvent(topic: string, name: string): void {
    if (this.endedTopics.has(topic)) return; // onSessionDelete handled it already
    const dropped = this.queue.filter((i) => i.type === 'request' && i.event.topic === topic);
    this.queue = this.queue.filter((i) => !(i.type === 'request' && i.event.topic === topic));
    const actedOn = this.busyKey !== null && dropped.some((i) => i.key === this.busyKey);
    if (actedOn) this.detachBusy();
    this.markLeft((_arrivingKey, arrivingTopic) => arrivingTopic === topic);
    const noticed = dropped.length > 0;
    if (noticed) this.addNotice(connectionGoneNotice(name, dropped.length, actedOn));
    this.endedTopics.set(topic, { name, noticed });
  }

  onSessionDelete(event: { topic?: string }): void {
    const topic = event?.topic;
    const endedBefore = typeof topic === 'string' ? this.endedTopics.get(topic) : undefined;
    if (typeof topic === 'string' && endedBefore) {
      // refreshSessions handled this connection's end already, so its
      // requests have left. Its notice is not given twice; if none was
      // given (no request was waiting), the dApp's ending is told by the
      // name read before the connection went.
      if (!endedBefore.noticed) {
        endedBefore.noticed = true;
        this.addNotice(sessionEndedNotice(endedBefore.name, 0, false));
      }
    } else if (typeof topic === 'string') {
      const name = this.dappName(topic);
      const dropped = this.queue.filter((i) => i.type === 'request' && i.event.topic === topic);
      this.queue = this.queue.filter((i) => !(i.type === 'request' && i.event.topic === topic));
      const actedOn = this.busyKey !== null && dropped.some((i) => i.key === this.busyKey);
      if (actedOn) this.detachBusy();
      this.markLeft((_key, arrivingTopic) => arrivingTopic === topic);
      this.addNotice(sessionEndedNotice(name, dropped.length, actedOn));
      this.endedTopics.set(topic, { name, noticed: true });
    }
    this.refreshSessions();
  }

  /**
   * The in-app browser withdrew requests it had queued: the page that sent
   * them was left or closed, so no answer could reach it any more
   * (docs/DAPP_BROWSER.md section 2.5: "Navigating to another origin
   * declines anything queued from the old one"). Like a session_delete,
   * the items leave the queue (also when one is being acted on; its answer
   * is then dropped by the bridge), and the bridge's sentence is shown.
   */
  onRequestsWithdrawn(event: { ids?: unknown; notice?: unknown }): void {
    const ids = Array.isArray(event?.ids) ? event.ids.filter((x): x is number => typeof x === 'number' && x < 0) : [];
    if (ids.length === 0) return;
    const keys = new Set(ids.flatMap((id) => [`p:${id}`, `r:${id}`]));
    this.markLeft((key) => keys.has(key));
    const before = this.queue.length;
    this.queue = this.queue.filter((i) => !keys.has(i.key));
    const actedOn = this.busyKey !== null && keys.has(this.busyKey);
    if (actedOn) this.detachBusy();
    if (this.queue.length === before) return;
    if (typeof event.notice === 'string' && event.notice !== '') this.addNotice(withdrawnNotice(event.notice, actedOn));
    else this.emit();
  }

  onRequestExpire(event: { id?: number }): void {
    const key = `r:${event?.id}`;
    this.markLeft((arrivingKey) => arrivingKey === key);
    this.dropExpired(key, 'request');
  }

  onProposalExpire(event: { id?: number }): void {
    this.dropExpired(`p:${event?.id}`, 'connection request');
  }

  dropExpired(key: string, label: string): void {
    const item = this.queue.find((i) => i.key === key);
    if (!item) return;
    // An item that is being acted on has already been answered by the user
    // (begin is called only by an approval or a decline), and the wallet is
    // still carrying that answer out: preparing the key, signing, sending.
    // Saying that it "expired before it was answered" would be false, and
    // for an approved transaction it would hide that the transaction may
    // still be sent (phase 32, pass p32-7f, finding 1: a payment approved
    // two seconds before its request expired was sent and included, and
    // the inbox said the request had expired unanswered).
    const actedOn = this.busyKey === key;
    this.queue = this.queue.filter((i) => i.key !== key);
    // The action is still running: the key moves from the busy mark to the
    // detached set, which holds approvals back until the action ends
    // (slice p32-7i; see detachedKeys).
    if (actedOn) this.detachBusy();
    const who = item.type === 'request' ? this.dappName(item.event.topic) : item.summary.name;
    this.addNotice(expiredNotice(label, who, actedOn, item.type === 'request'));
  }

  // ---------------------------------------------------------- lock hold

  setLocked(locked: boolean): void {
    if (this.locked === locked) return;
    this.locked = locked;
    this.emit();
  }

  // ------------------------------------------------------- user actions

  /**
   * The item being acted on has left the queue while its action is still
   * running: its key moves from the busy mark to the detached set (see
   * detachedKeys). The caller emits (every caller adds a notice or emits).
   */
  detachBusy(): void {
    if (this.busyKey === null) return;
    this.detachedKeys.add(this.busyKey);
    this.busyKey = null;
  }

  /** True when `key` is the visible head, unlocked, and nothing is busy. */
  canAct(key: string): boolean {
    return !this.locked && this.busyKey === null && this.queue[0]?.key === key;
  }

  /**
   * True when `key` may be approved: canAct, and no earlier answer is still
   * being carried out for an item that has left the queue (detachedKeys).
   */
  canApprove(key: string): boolean {
    return this.detachedKeys.size === 0 && this.canAct(key);
  }

  /**
   * Claims the head for an action (sets busy). Returns null — and does
   * nothing — while locked, while another action runs, or if `key` is no
   * longer the head (expired / session deleted meanwhile).
   */
  begin(key: string): WcQueueItem | null {
    if (!this.canAct(key)) return null;
    this.busyKey = key;
    this.emit();
    return this.queue[0]!;
  }

  /**
   * Claims the head for an approval: as begin, and also refused while an
   * earlier answer is still being carried out for an item that has left the
   * queue (detachedKeys). Every approval path of the provider claims with
   * this; a decline claims with begin.
   */
  beginApproval(key: string): WcQueueItem | null {
    if (!this.canApprove(key)) return null;
    return this.begin(key);
  }

  /**
   * Ends an action without removing the item (e.g. a send failed). Also ends
   * the action of an item that left the queue meanwhile (detachedKeys).
   */
  release(key: string): void {
    const detached = this.detachedKeys.delete(key);
    if (this.busyKey !== key && !detached) return;
    if (this.busyKey === key) this.busyKey = null;
    this.emit();
  }

  /**
   * Removes a finished item and clears busy. Also ends the action of an item
   * that left the queue meanwhile (detachedKeys).
   */
  complete(key: string): void {
    this.queue = this.queue.filter((i) => i.key !== key);
    if (this.busyKey === key) this.busyKey = null;
    this.detachedKeys.delete(key);
    this.emit();
  }

  /**
   * The re-checks of a claimed request at approval, run by the provider
   * after the device check and the claim and before anything is signed:
   * the connection first (slice 36-44: nothing is signed for a connection
   * that no longer exists, whatever else holds), then the chain, then the
   * account. Returns the first decline to send, or null.
   */
  approvalRecheck(item: WcQueueItem): { code: number; message: string } | null {
    return this.staleConnectionError(item) ?? this.staleChainError(item) ?? this.staleAccountError(item);
  }

  /**
   * Re-checks a claimed request against the CURRENT list of active
   * connections (slice 36-44, register row C-108): nothing is signed for a
   * connection that no longer exists. It is the first of the re-checks
   * (approvalRecheck). A connection the list does not hold is gone; the
   * decline then reaches nobody, and the user is told why. When the list cannot be
   * read, the connection's existence cannot be shown, and the request is
   * refused too (in ordinary use the read does not fail: the in-app
   * browser's list is read from memory, and WalletConnect's is joined to
   * the composite client only once it has started). Returns the decline to
   * send, or null.
   */
  staleConnectionError(item: WcQueueItem): { code: number; message: string } | null {
    if (item.type !== 'request') return null;
    let active: unknown;
    try {
      active = this.client.getActiveSessions();
    } catch {
      active = null;
    }
    if (typeof active !== 'object' || active === null) {
      return { code: WC_ERRORS.userRejected.code, message: t('wc.connectionGone.unreadable') };
    }
    if (Object.prototype.hasOwnProperty.call(active, item.event.topic)) return null;
    return { code: WC_ERRORS.userDisconnected.code, message: t('wc.connectionGone.notSigned') };
  }

  /**
   * Re-checks a claimed request against the CURRENT active chain: a mode
   * switch between arrival and approval must not let the wallet sign for a
   * chain that is no longer active. Returns the decline to send, or null.
   */
  staleChainError(item: WcQueueItem): { code: number; message: string } | null {
    if (item.type !== 'request') return null;
    const { activeChain } = this.getContext();
    if (item.chain === activeChain) return null;
    return {
      code: WC_ERRORS.unsupportedChains.code,
      message:
        'The wallet mode changed while this request was waiting, so it was declined. ' +
        'Send it again from the dApp.',
    };
  }

  /**
   * Re-checks a claimed request against the CURRENT active account: an
   * account switch between arrival and approval must not let the wallet
   * sign with an account the session is not bound to. Returns the decline
   * to send, or null.
   */
  staleAccountError(item: WcQueueItem): { code: number; message: string } | null {
    if (item.type !== 'request') return null;
    const { address, labelFor } = this.getContext();
    if (item.smart) {
      if (address && address.toLowerCase() === item.smart.owner.toLowerCase()) return null;
      return {
        code: WC_ERRORS.unsupportedAccounts.code,
        message: smartAccountMismatchMessage(item.smart, address ?? '', labelFor),
      };
    }
    if (address && address.toLowerCase() === item.address.toLowerCase()) return null;
    return {
      code: WC_ERRORS.unsupportedAccounts.code,
      message: accountMismatchMessage([item.address], address ?? '', labelFor),
    };
  }

  /**
   * Explicit user decline of the head. Requests get USER_REJECTED (or a
   * given error); proposals get USER_REJECTED, or the specific SDK error
   * when the wallet cannot serve them (declineProposal). Returns false if
   * the item could not be claimed (locked / not head / busy).
   */
  async decline(key: string, error?: { code: number; message: string }): Promise<boolean> {
    const item = this.begin(key);
    if (!item) return false;
    try {
      if (item.type === 'proposal') {
        const { address, activeChain } = this.getContext();
        await declineProposal(this.client, item.event, address ?? '', activeChain);
      } else {
        await respondRejected(this.client, item.event.topic, item.event.id, error);
      }
    } catch {
      // The dApp side may have expired it or disconnected; move on.
    } finally {
      this.complete(key);
    }
    return true;
  }
}

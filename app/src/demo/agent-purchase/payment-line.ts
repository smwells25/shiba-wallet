// Explicit .ts extensions: this module is imported by
// scripts/check-agent-purchase-app.mjs under Node's type stripping, which
// resolves relative specifiers literally.
import { toChecksumAddress } from '@shiba-wallet/core';
import { termsTokenAddress, type AgentPaymentProtocol, type Call, type PurchaseTerms } from '@shiba-wallet/chains-evm';
import { formatSummaryAmount, formatSummaryTime, type TrackedTokenRef } from '../../wallet/typed-data-summary.ts';
import type {
  SendCallsAnnotation,
  SendCallsAnnotationInput,
  SendCallsAnnotator,
  WcCallRef,
  WcEvent,
  WcEventObserver,
} from '../../wallet/wc-extensions.ts';
import { visibleText } from './text.ts';

/**
 * The matching line of the personal-agent demonstration: a wallet_sendCalls
 * annotator (wallet/wc-extensions.ts) that says whether a payment request
 * pays a purchase the user approved earlier on the same connection.
 *
 * What is remembered, and where: the terms of each approval the user
 * actually SIGNED (the wallet signed it and handed the signature back to the
 * dApp), kept per WalletConnect session topic and per signing account, in
 * this module's memory only. Nothing is written to storage. A card that was
 * only shown, or an approval that was rejected or failed, is never
 * remembered: the memory is fed by the "typed-data-signed" event, which the
 * wallet sends only after a signature was handed back, and never by the
 * card.
 *
 * What it says: MATCHES, naming the item, the amount with its symbol and
 * the payee, only when the engine's matchesPayment says so for an approval
 * not yet paid. Otherwise a warning that says in plain words what differs.
 * With no signed approval on the connection it says nothing. It is a
 * statement, never a block: the buttons are the sheet's and stay as they are.
 *
 * Decisions (with reasons):
 *  - After a matching payment was sent, that approval counts as paid. A
 *    second payment with the same terms gets a warning that it would pay a
 *    second time, because the shop's order is paid once.
 *  - After the expiry the approval is kept, so that a late payment request
 *    gets a warning naming the expiry rather than no line at all (which
 *    would look like "nothing approved").
 *  - When the connection ends, everything remembered for its topic is
 *    forgotten: a new connection is a new agent session. The wallet tells
 *    the observer when it next reads its list of connections
 *    (wc-controller.ts refreshSessions), so a connection that expired is
 *    noticed at that read. The installed WalletConnect library deletes an
 *    expired session itself, so no request is expected on it in between.
 *  - Several approvals open on one connection: each is kept (up to
 *    MAX_APPROVALS_PER_CONNECTION, the oldest dropped first). A payment
 *    matches when it matches any unpaid one; when more than one has exactly
 *    the same terms the line says it cannot tell which order is paid, and a
 *    payment sent marks the most recent matching one as paid. A payment that
 *    matches none is compared with the unpaid approval it differs from
 *    least (the most recent one on a tie).
 *  - A restart of the app forgets everything (nothing is stored). There is
 *    no other way to forget everything at once: the switch that did so was
 *    removed in slice p32-7b, and an approval stays while the connection
 *    that holds its signature lasts, because the dApp still holds that
 *    signature.
 *  - A payment matches an approval only on the network the approval names.
 *    The same batch on another network gets a warning that names both
 *    networks, and sending it there does not mark the approval as paid.
 *  - On a network the readiness table does not allow (gate.ts), nothing is
 *    remembered and nothing is said; what was remembered on a test network
 *    stays until one of the moments above.
 */

/** At most this many approvals are kept per connection and account; the oldest goes first. */
export const MAX_APPROVALS_PER_CONNECTION = 20;
/** At most this many connections and accounts are kept; the one with the oldest approval goes first. */
export const MAX_CONNECTIONS = 50;

interface Remembered {
  terms: PurchaseTerms;
  /** When it was signed, seconds since the epoch. */
  signedAt: number;
  paid: boolean;
  /** Increasing number: which approval is the most recent. */
  seq: number;
}

/** Copy of the engine's Call for a parsed WalletConnect call. */
function toEngineCalls(calls: readonly WcCallRef[]): Call[] {
  return calls.map((c) => ({ to: c.to, value: c.valueWei, data: c.data }));
}

function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** The ERC-20 transfer(address,uint256) selector. */
const TRANSFER_SELECTOR = [0xa9, 0x05, 0x9c, 0xbb];

/** The recipient and the amount of a plain ERC-20 transfer call, or null when the data is not exactly one. */
function readTransfer(data: Uint8Array): { to: string; amount: bigint } | null {
  if (data.length !== 4 + 32 + 32) return null;
  if (!TRANSFER_SELECTOR.every((b, i) => data[i] === b)) return null;
  // The address word: twelve zero bytes, then the twenty address bytes.
  for (let i = 4; i < 16; i++) if (data[i] !== 0) return null;
  const hex = (from: number, to: number): string => [...data.slice(from, to)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { to: toChecksumAddress(data.slice(16, 36)), amount: BigInt(`0x${hex(36, 68)}`) };
}

interface ShowOptions {
  chainCaip2: string;
  trackedTokens: readonly TrackedTokenRef[];
  hidden: boolean;
}

function amountText(terms: PurchaseTerms, raw: bigint, opts: ShowOptions): string {
  const token = termsTokenAddress(terms);
  return token === null ? `${raw.toString()} base units` : formatSummaryAmount(raw, token, opts).text;
}

function purchaseText(terms: PurchaseTerms, opts: ShowOptions): string {
  const item = terms.item ? visibleText(terms.item.description) : 'the purchase';
  return `${item}, ${amountText(terms, terms.amount, opts)} to ${terms.payee}`;
}

export const paymentLineMatches = (purchase: string): string =>
  `This payment matches the purchase you approved on this connection: ${purchase}.`;

export const PAYMENT_LINE_SEVERAL =
  'More than one approval on this connection has exactly these terms, so the wallet cannot tell which order this pays.';

export const paymentLineAlreadyPaid = (purchase: string): string =>
  `A payment with these terms was already sent on this connection for the purchase you approved (${purchase}). Approving this one pays a second time.`;

export const paymentLineDiffers = (purchase: string, differences: readonly string[]): string =>
  `This payment does not match the purchase you approved on this connection (${purchase}): ${differences.join('; ')}.`;

export const PAYMENT_LINE_UNEXPLAINED =
  'it differs in a way the wallet cannot name (the engine’s comparison says it does not match)';

/** The difference named first when the batch is on another network than the one the approval names. */
export const paymentLineOtherNetwork = (here: string, named: string): string =>
  `it is on the network ${here}, and the approval names the network ${named}`;

export const PAYMENT_LINE_ALL_PAID =
  'This payment does not match any purchase still open on this connection: a matching payment was already sent for every purchase you approved here.';

/** The differences between `calls` and `terms`, in plain words, as sentence fragments. */
function differencesOf(terms: PurchaseTerms, calls: readonly WcCallRef[], sender: string, nowSec: number, opts: ShowOptions): string[] {
  const out: string[] = [];
  if (terms.chain !== opts.chainCaip2) out.push(paymentLineOtherNetwork(opts.chainCaip2, terms.chain));
  if (calls.length !== 1) {
    out.push(`it has ${calls.length} calls, and the approved payment is exactly one token transfer`);
  } else {
    const call = calls[0]!;
    const token = termsTokenAddress(terms);
    if (token !== null && !same(call.to, token)) out.push(`it calls ${call.to}, not the approved token contract ${token} (another token)`);
    if (call.valueWei !== 0n) out.push('it also sends some of the network’s own coin');
    const transfer = readTransfer(call.data);
    if (transfer === null) {
      out.push('it is not a plain token transfer');
    } else {
      if (!same(transfer.to, terms.payee)) out.push(`it pays ${transfer.to}, not the approved payee ${terms.payee} (another payee)`);
      if (transfer.amount !== terms.amount) {
        out.push(
          `it pays ${amountText(terms, transfer.amount, opts)}, not the approved ${amountText(terms, terms.amount, opts)} (another amount)`,
        );
      }
    }
  }
  if (terms.expiresAt !== null && nowSec > terms.expiresAt) {
    out.push(`the approval expired at ${formatSummaryTime(BigInt(terms.expiresAt), nowSec)}`);
  }
  if (!same(sender, terms.payer)) out.push(`it would be sent from ${sender}, not from the approving account ${terms.payer}`);
  return out;
}

export interface AgentPurchaseMemory {
  /** The annotator for wallet_sendCalls (register with registerSendCallsAnnotator). */
  annotator: SendCallsAnnotator;
  /** The observer of signed approvals, sent payments and ended connections (register with registerWcEventObserver). */
  observer: WcEventObserver;
  /** How many approvals are remembered, over all connections (for the checks). */
  size(): number;
}

/**
 * The memory, the annotator and the observer. `isActive(caip2)` is the
 * readiness check (gate.ts agentPurchaseDemoActive: test networks only): when
 * it is false nothing is remembered and nothing is said.
 */
export function createAgentPurchaseMemory(
  protocol: AgentPaymentProtocol,
  isActive: (caip2: string) => boolean,
): AgentPurchaseMemory {
  const approvals = new Map<string, Remembered[]>();
  let seq = 0;
  const keyOf = (topic: string, account: string) => `${topic}\n${account.toLowerCase()}`;

  function remember(topic: string, account: string, terms: PurchaseTerms, signedAt: number): void {
    const key = keyOf(topic, account);
    const list = approvals.get(key) ?? [];
    list.push({ terms, signedAt, paid: false, seq: ++seq });
    while (list.length > MAX_APPROVALS_PER_CONNECTION) list.shift();
    approvals.delete(key);
    approvals.set(key, list);
    while (approvals.size > MAX_CONNECTIONS) {
      const oldest = approvals.keys().next().value as string;
      approvals.delete(oldest);
    }
  }

  /**
   * The approvals of `list` this batch pays: those the engine says it
   * matches AND whose terms name the network the batch is on. The engine's
   * comparison knows the terms' network but not the batch's, so the second
   * condition is made here; without it the same call on another network,
   * where the token's address may be another contract, would be called a
   * match.
   */
  function matching(list: readonly Remembered[], calls: readonly WcCallRef[], sender: string, nowSec: number, chain: string): Remembered[] {
    const engineCalls = toEngineCalls(calls);
    return list.filter((a) => {
      if (a.terms.chain !== chain) return false;
      try {
        return protocol.matchesPayment(a.terms, engineCalls, { sender, now: nowSec });
      } catch {
        return false;
      }
    });
  }

  const mostRecent = (list: readonly Remembered[]): Remembered =>
    list.reduce((best, a) => (a.seq > best.seq ? a : best));

  const observer: WcEventObserver = (event: WcEvent) => {
    if (event.kind === 'connection-ended') {
      const prefix = `${event.topic}\n`;
      for (const key of [...approvals.keys()]) if (key.startsWith(prefix)) approvals.delete(key);
      return;
    }
    if (!isActive(event.connection.chain)) return;
    const { topic, account } = event.connection;
    if (event.kind === 'typed-data-signed') {
      const terms = protocol.readSigningRequest(event.typedData, { signer: account });
      if (terms !== null) remember(topic, account, terms, event.nowSec);
      return;
    }
    // calls-sent: the most recent unpaid approval this batch matches is now paid.
    const list = approvals.get(keyOf(topic, account));
    if (!list) return;
    const open = matching(
      list.filter((a) => !a.paid),
      event.calls,
      account,
      event.nowSec,
      event.connection.chain,
    );
    if (open.length > 0) mostRecent(open).paid = true;
  };

  const annotator: SendCallsAnnotator = (input: SendCallsAnnotationInput): SendCallsAnnotation | null => {
    const { connection, calls, nowSec } = input;
    if (!isActive(connection.chain)) return null;
    const list = approvals.get(keyOf(connection.topic, connection.account));
    if (!list || list.length === 0) return null;
    const show: ShowOptions = { chainCaip2: connection.chain, trackedTokens: input.trackedTokens, hidden: input.hidden };

    const unpaid = list.filter((a) => !a.paid);
    const openMatches = matching(unpaid, calls, connection.account, nowSec, connection.chain);
    if (openMatches.length > 0) {
      const text = paymentLineMatches(purchaseText(mostRecent(openMatches).terms, show));
      return { tone: 'statement', text: openMatches.length > 1 ? `${text} ${PAYMENT_LINE_SEVERAL}` : text };
    }
    const paidMatches = matching(
      list.filter((a) => a.paid),
      calls,
      connection.account,
      nowSec,
      connection.chain,
    );
    if (paidMatches.length > 0) {
      return { tone: 'warning', text: paymentLineAlreadyPaid(purchaseText(mostRecent(paidMatches).terms, show)) };
    }
    if (unpaid.length === 0) return { tone: 'warning', text: PAYMENT_LINE_ALL_PAID };

    // The unpaid approval this payment differs from least; the most recent on a tie.
    let best: { approval: Remembered; differences: string[] } | null = null;
    for (const approval of unpaid) {
      const differences = differencesOf(approval.terms, calls, connection.account, nowSec, show);
      if (
        best === null ||
        differences.length < best.differences.length ||
        (differences.length === best.differences.length && approval.seq > best.approval.seq)
      ) {
        best = { approval, differences };
      }
    }
    const chosen = best!;
    const differences = chosen.differences.length > 0 ? chosen.differences : [PAYMENT_LINE_UNEXPLAINED];
    return { tone: 'warning', text: paymentLineDiffers(purchaseText(chosen.approval.terms, show), differences) };
  };

  return {
    annotator,
    observer,
    size: () => [...approvals.values()].reduce((n, list) => n + list.length, 0),
  };
}

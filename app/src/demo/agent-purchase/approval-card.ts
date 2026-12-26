// Explicit .ts extensions: this module is imported by
// scripts/check-agent-purchase-app.mjs under Node's type stripping, which
// resolves relative specifiers literally.
import { termsTokenAddress, type AgentPaymentProtocol } from '@shiba-wallet/chains-evm';
import {
  formatSummaryAmount,
  formatSummaryTime,
  type AdditionalSummarizer,
  type AdditionalSummary,
  type SummaryRow,
} from '../../wallet/typed-data-summary.ts';
import { hasHiddenCharacters, sentencesNow, visibleText } from './text.ts';

/**
 * The purchase card of the personal-agent demonstration: an additional
 * typed-data summariser (wallet/typed-data-summary.ts) for the approval the
 * demonstration's agent asks the wallet to sign before it pays (Path 1,
 * docs/PERSONAL_AGENT_DEMO.md).
 *
 * The request is recognised ONLY through the engine's readSigningRequest of
 * the Personal Agent Protocol module, which accepts exactly the approval's
 * type definition and domain and refuses any value it cannot read; this
 * file does no matching of its own. Everything else gets the generic card.
 *
 * What the engine already refuses is not repeated here: a zero amount, a
 * zero quantity, a domain chain other than the module's, empty or overlong
 * names and names with control characters. The message names no payer (the
 * engine takes the signer as the payer), so a payer that differs from the
 * signer cannot arise.
 *
 * The card speaks the app's language (slice p33-26): its texts are the
 * string-table entries "agent-purchase-demo.card.*" and
 * "agent-purchase-demo.row.*", plus the general "send.row.tokenContract",
 * read once per card (text.ts sentencesNow). The English constants and
 * functions below are those entries' English texts, exported for the checks
 * and the demonstration's trials; check-agent-purchase-app.mjs proves that
 * the two are the same. The company, shop and item stay as the request wrote
 * them, in rows whose labels say so, in every language.
 */

export const APPROVAL_CARD_TITLE = 'Purchase approval (personal agent, demonstration)';

export const APPROVAL_CARD_DOES_NOT_PAY =
  'Signing approves this purchase on these terms. It does not pay. A payment request should follow. If it comes as a batch request on this connection, the wallet says whether it matches these terms; about a payment asked for in any other way, the wallet says nothing.';

export const APPROVAL_CARD_DIGEST_NOTE =
  'The message also carries a digest of the order’s full terms (Terms digest below). The wallet cannot check that digest against the fields shown, because it does not receive the terms the digest was computed from.';

export const APPROVAL_CARD_NAMES_UNVERIFIED =
  'The company, shop and item names are what the request says. The wallet cannot check who is behind them or what will be delivered: anyone can write any name.';

export const APPROVAL_CARD_HIDDEN_CHARACTERS =
  'A name or the item contains invisible or direction-changing characters. They are shown above as spaces. Text written this way can be made to look like other text.';

/**
 * An approval valid for longer than this from now gets a warning. A purchase
 * made on the spot is paid within minutes of its approval; the demonstration
 * shop, for example, keeps an order open for ten minutes
 * (demo/agent-purchase/shop/shop.mjs, orderLifetimeSeconds 600). One hour
 * leaves room for a slow payer and a clock that is a few minutes off, and is
 * still far shorter than an on-the-spot purchase needs. The warning itself
 * names no shop, because any app connected on a test network can ask for an
 * approval.
 */
export const APPROVAL_FAR_EXPIRY_SECONDS = 60 * 60;

export const approvalCardUntrackedToken = (token: string): string =>
  `The token ${token} is not tracked on this network, so its symbol and decimals are unknown and the price is shown in base units.`;

export const approvalCardExpired = (time: string): string =>
  `This approval expired at ${time}. A payment request for it will not be shown as matching.`;

export const approvalCardFarExpiry = (time: string): string =>
  `This approval stays valid until ${time}, more than an hour from now. A purchase made on the spot is usually paid within minutes, so an approval that stays valid this long is unusual.`;

export const approvalCardOtherChain = (named: string, connected: string): string =>
  `This approval names the network ${named}, not the connected network ${connected}.`;

/**
 * The summariser. `isActive(chainCaip2)` is the readiness check (gate.ts
 * agentPurchaseDemoActive: test networks only); when it is false the
 * summariser answers null and the generic card is shown.
 */
export function createApprovalCardSummarizer(
  protocol: AgentPaymentProtocol,
  isActive: (caip2: string) => boolean,
): AdditionalSummarizer {
  return (td, opts): AdditionalSummary | null => {
    if (!isActive(opts.chainCaip2)) return null;
    const terms = protocol.readSigningRequest(td, { signer: opts.signer });
    if (terms === null) return null;
    const token = termsTokenAddress(terms);
    if (token === null || terms.merchant === undefined || terms.item === undefined || terms.reference === null) return null;
    if (terms.expiresAt === null) return null;
    const digest = td.message.termsDigest;
    if (typeof digest !== 'string') return null;

    const company = terms.merchant.company;
    const shop = terms.merchant.shop ?? '';
    const item = terms.item.description;
    const price = formatSummaryAmount(terms.amount, token, opts);
    const expiry = formatSummaryTime(BigInt(terms.expiresAt), opts.nowSec);

    const say = sentencesNow();
    const rows: SummaryRow[] = [
      { label: say('agent-purchase-demo.row.company'), value: visibleText(company) },
      { label: say('agent-purchase-demo.row.shop'), value: visibleText(shop) },
      { label: say('agent-purchase-demo.row.item'), value: visibleText(item) },
      { label: say('agent-purchase-demo.row.quantity'), value: terms.item.quantity.toString() },
      { label: say('agent-purchase-demo.row.price'), value: price.text },
      { label: say('send.row.tokenContract'), value: token, mono: true },
      { label: say('agent-purchase-demo.row.payee'), value: terms.payee, mono: true },
      { label: say('agent-purchase-demo.row.validUntil'), value: expiry },
      { label: say('agent-purchase-demo.row.orderId'), value: terms.reference.id, mono: true },
      { label: say('agent-purchase-demo.row.revision'), value: terms.reference.revision ?? '', mono: true },
      { label: say('agent-purchase-demo.row.termsDigest'), value: digest.toLowerCase(), mono: true },
    ];

    const warnings: string[] = [say('agent-purchase-demo.card.namesUnverified')];
    if ([company, shop, item].some(hasHiddenCharacters)) warnings.push(say('agent-purchase-demo.card.hiddenCharacters'));
    if (!price.tracked) warnings.push(say('agent-purchase-demo.card.untrackedToken', { token }));
    if (opts.nowSec > terms.expiresAt) warnings.push(say('agent-purchase-demo.card.expired', { time: expiry }));
    else if (terms.expiresAt - opts.nowSec > APPROVAL_FAR_EXPIRY_SECONDS) warnings.push(say('agent-purchase-demo.card.farExpiry', { time: expiry }));
    if (terms.chain !== opts.chainCaip2) {
      warnings.push(say('agent-purchase-demo.card.otherChain', { named: terms.chain, connected: opts.chainCaip2 }));
    }

    return {
      title: say('agent-purchase-demo.card.title'),
      explanation: `${say('agent-purchase-demo.card.doesNotPay')} ${say('agent-purchase-demo.card.digestNote')}`,
      rows,
      // The payee, in full: the sheet shows it with the contacts exact-match
      // rule and states its class (a regular account or a contract).
      spenders: [terms.payee],
      spenderRole: 'recipient',
      warnings,
    };
  };
}

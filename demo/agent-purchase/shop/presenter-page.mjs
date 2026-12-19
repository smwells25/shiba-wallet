// The presenter's page of the shop: one plain HTML page with the catalogue
// and every order with its state, so an audience can watch a purchase move.
//
// It loads nothing from anywhere: no script at all, no image, no font, no
// style sheet from a link; its style is inline. It reloads itself every two
// seconds with a meta refresh. The shop also sends a Content-Security-Policy
// header (PRESENTER_PAGE_CSP) that forbids the browser to fetch anything
// else, so even a mistake in this file could not make the page reach out.

/** No source of any kind is allowed except the page's own inline style. */
export const PRESENTER_PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const STATE_LABELS = {
  offered: 'Waiting for approval or payment',
  approved: 'Approved, waiting for payment',
  settling: 'Payment submitted, waiting for the network',
  paid: 'Paid',
  'receipt issued': 'Paid, receipt issued',
  refused: 'Refused',
  expired: 'Expired',
};

/** Escapes text for HTML element content and attribute values. */
export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * @param {object} view
 * @param {string} view.company
 * @param {string} view.shop
 * @param {string} view.tagline
 * @param {string} view.chainLabel
 * @param {string} view.symbol
 * @param {{ id: string, name: string, description: string, priceText: string }[]} view.items
 * @param {{ id: string, pathLabel: string, itemText: string, totalText: string, state: string,
 *           reason: string | null, account: string | null, transaction: string | null,
 *           history: { time: string, text: string }[] }[]} view.orders
 */
export function renderPresenterPage(view) {
  const e = escapeHtml;
  const items = view.items
    .map(
      (item) =>
        `<tr><td>${e(item.name)}</td><td>${e(item.description)}</td><td class="num">${e(item.priceText)} ${e(view.symbol)}</td></tr>`,
    )
    .join('\n');
  const orders = view.orders.length
    ? view.orders
        .slice()
        .reverse()
        .map((order) => {
          const steps = order.history.map((h) => `<li><span class="time">${e(h.time)}</span> ${e(h.text)}</li>`).join('');
          return `<section class="order state-${e(order.state.replace(' ', '-'))}">
<h3>${e(order.id)}: ${e(order.itemText)} for ${e(order.totalText)} ${e(view.symbol)}</h3>
<p class="state">${e(STATE_LABELS[order.state] ?? order.state)}${order.reason ? `: ${e(order.reason)}` : ''}</p>
<p>${e(order.pathLabel)}</p>
${order.account ? `<p>Buyer's account: <code>${e(order.account)}</code></p>` : ''}
${order.transaction ? `<p>Transaction: <code>${e(order.transaction)}</code></p>` : ''}
<ol>${steps}</ol>
</section>`;
        })
        .join('\n')
    : '<p>No orders yet.</p>';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="refresh" content="2">
<title>${e(view.shop)}: presenter's view</title>
<style>
body { font-family: system-ui, sans-serif; margin: 2rem; color: #222; background: #fffaf2; }
.notice { background: #fff1c2; border: 2px solid #d9a400; padding: 0.75rem 1rem; font-weight: 600; }
table { border-collapse: collapse; width: 100%; }
td, th { border-bottom: 1px solid #ddd; padding: 0.4rem; text-align: left; }
.num { text-align: right; white-space: nowrap; }
section.order { border: 1px solid #ccc; border-left: 6px solid #999; padding: 0.5rem 1rem; margin: 1rem 0; background: #fff; }
section.state-approved, section.state-settling { border-left-color: #d9a400; }
section.state-paid, section.state-receipt-issued { border-left-color: #2e8b57; }
section.state-refused, section.state-expired { border-left-color: #b22222; }
.state { font-weight: 600; }
.time { color: #666; font-family: monospace; }
code { word-break: break-all; }
</style>
</head>
<body>
<p class="notice">A demonstration on a test network (${e(view.chainLabel)}). Nothing real is sold, nothing is delivered, and the money is test USDC with no value.</p>
<h1>${e(view.shop)}</h1>
<p>The shop of ${e(view.company)}. ${e(view.tagline)}</p>
<h2>Catalogue</h2>
<table>
<tr><th>Item</th><th>Description</th><th class="num">Price</th></tr>
${items}
</table>
<h2>Orders</h2>
${orders}
</body>
</html>
`;
}

// The catalogue of "Bark & Mortar", the shop of the mock company
// "Shiba Supply Co.". Everything here is made up for a demonstration on a
// test network: nothing is real and nothing is ever delivered.
//
// Prices are in base units of the test USDC (six decimal places), so 250000
// is 0.25 test USDC. Every price is well under one test USDC.

export const COMPANY = 'Shiba Supply Co.';
export const SHOP = 'Bark & Mortar';
export const TAGLINE = 'Much supply. Very checkout.';

/** The most of one item a single order may hold. */
export const MAX_QUANTITY = 3;

/** @typedef {{ id: string, name: string, description: string, price: bigint }} CatalogueItem */

/** @type {readonly CatalogueItem[]} */
export const CATALOGUE = Object.freeze([
  {
    id: 'squeaky-bone',
    name: 'Squeaky Bone',
    description: 'A chew toy whose squeak can be heard two gardens away. Much fun.',
    price: 250_000n,
  },
  {
    id: 'treat-bag',
    name: 'Bag of Treats',
    description: 'Twelve crunchy biscuits for a very good dog.',
    price: 150_000n,
  },
  {
    id: 'tennis-ball',
    name: 'Tennis Ball',
    description: 'Fetch-tested and bounce-certified by our staff.',
    price: 100_000n,
  },
  {
    id: 'walkies-lead',
    name: 'Walkies Lead',
    description: 'A sturdy lead for the daily walk. Such adventure.',
    price: 300_000n,
  },
  {
    id: 'snooze-cushion',
    name: 'Snooze Cushion',
    description: 'A soft cushion for the long nap after the long walk.',
    price: 450_000n,
  },
  {
    id: 'red-bandana',
    name: 'Red Bandana',
    description: 'A neckerchief for formal occasions and family photographs.',
    price: 200_000n,
  },
]);

/** The item with this id, or undefined. */
export function findItem(id, catalogue = CATALOGUE) {
  return catalogue.find((item) => item.id === id);
}

/**
 * Writes an amount in base units as a decimal number of the token, for
 * example 250000n with 6 decimals as "0.25". Trailing zeros after the point
 * are dropped, but at least two decimals are kept so prices read as money.
 */
export function formatUnits(amount, decimals) {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  let fraction = (abs % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  if (fraction.length < 2 && decimals >= 2) fraction = fraction.padEnd(2, '0');
  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}

// Slice p33-13c: the one place where the wallet derives, from the bundler
// address the user configured, the address of the same ZeroDev project RPC
// with the provider that runs Pimlico's bundler selected (?provider=PIMLICO).
//
// Why (pass p33-1b and the read-only probe scripts/testnet/
// token-gas-pvg-probe.mjs, run on Ethereum Sepolia on 2026-12-26; the
// record is in docs/phases/phase-33.md): the wallet's bundler address is a
// ZeroDev project RPC, https://rpc.zerodev.app/api/v3/<project id>/chain/
// <chain id>. For the same "Pay the network fee in USDC" operation (the
// ERC-7677 route, which carries Pimlico's ERC-20 paymaster) the address as
// the app uses it advertised a fee floor of 2 / 577,118 wei (priority / max)
// and estimated preVerificationGas 79,303, while the same address with
// ?provider=PIMLICO advertised 23,100,000 / 23,734,399 wei and estimated
// preVerificationGas 107,845. On the emulator, three submissions of that
// operation through the address as it is were refused in the wording of
// Pimlico's bundler ("maxFeePerGas must be at least 22003142",
// "maxPriorityFeePerGas must be at least 22000000", "preVerificationGas is
// not enough, required: 96090, got: 83268"). So the prices and the estimate
// came from one bundler and the submission was judged by another, Pimlico's.
//
// THE ROUTING IS AN OBSERVATION, NOT DOCUMENTED BEHAVIOUR. ZeroDev documents
// the ?provider= parameter on its project RPC (the page cited in the header
// of scripts/testnet/paymaster-probe.mjs), but how the address without it
// chooses a bundler for an operation is not documented anywhere this project
// has read. Five refusals out of five were observed; nothing more is known.
//
// Only the QUOTE-SIDE questions of the ERC-7677 route use the derived
// address (aa.ts AaClientBundle.erc7677QuoteBundler: the fee floor its quote
// is priced over and its eth_estimateUserOperationGas requests). The paymaster
// questions, the submission and every later lookup stay on the configured
// address. If the observation stops holding, the refusals of pass p33-1b come
// back (and the learning of slice p33-13b, ./stated-fee-minimum.ts, applies
// to them as before); nothing is ever signed that a Review did not show,
// because signedFeeGuard, the final-terms check of the ERC-7677 transport and
// "the approval equals the maximum shown" do not depend on where the quote's
// figures came from.
//
// The derived address carries the same key as the configured one. It is
// returned to createAaClient only, which turns it into a transport at once;
// it is never logged, put in an error, a record, a pending entry, storage or
// a string shown on screen.

/** The ?provider= value that selects Pimlico's bundler on a ZeroDev project RPC. */
export const ZERODEV_PIMLICO_PROVIDER = 'PIMLICO';

/** The scheme and host a ZeroDev project RPC must have, compared without regard to letter case. */
const ZERODEV_RPC_ORIGIN = 'https://rpc.zerodev.app';

/** The path a ZeroDev project RPC must begin with, compared exactly. */
const ZERODEV_RPC_PATH_PREFIX = '/api/v3/';

/**
 * The address of the same ZeroDev project RPC with Pimlico's bundler selected,
 * or null when nothing is to be derived.
 *
 * Something is derived only when ALL of these hold:
 *  - the address is printable ASCII with no space, no backslash and no
 *    fragment ('#'), so that the text kept here is the text a URL parser
 *    would use (a parser rewrites a backslash or drops a tab or a newline);
 *  - it begins with https://rpc.zerodev.app (the scheme and host compared
 *    without regard to letter case, as both are case-insensitive) and the
 *    next character is '/': so a host that merely contains or ends with that
 *    name, another scheme, a user-info part ("name@") and an explicit port
 *    all derive nothing;
 *  - its path begins with exactly /api/v3/;
 *  - its query has no parameter named `provider` in any letter case (also
 *    percent-encoded); a query that cannot be decoded derives nothing. A user
 *    who chose a provider keeps that choice.
 * The result is the configured text unchanged with `provider=PIMLICO` added
 * as one more query parameter, so every other parameter is kept as it was.
 */
export function zeroDevPimlicoRouteUrl(configured: string): string | null {
  if (typeof configured !== 'string') return null;
  if (!/^[\x21-\x7e]+$/.test(configured) || configured.includes('\\') || configured.includes('#')) return null;
  if (configured.slice(0, ZERODEV_RPC_ORIGIN.length).toLowerCase() !== ZERODEV_RPC_ORIGIN) return null;
  const rest = configured.slice(ZERODEV_RPC_ORIGIN.length);
  const queryAt = rest.indexOf('?');
  const path = queryAt === -1 ? rest : rest.slice(0, queryAt);
  if (!path.startsWith(ZERODEV_RPC_PATH_PREFIX)) return null;
  if (queryAt !== -1) {
    const query = rest.slice(queryAt + 1);
    for (const part of query.split('&')) {
      if (part === '') continue;
      const rawName = part.split('=')[0]!;
      let name: string;
      try {
        name = decodeURIComponent(rawName.replace(/\+/g, ' '));
      } catch {
        return null;
      }
      if (name.toLowerCase() === 'provider') return null;
    }
  }
  const parameter = `provider=${ZERODEV_PIMLICO_PROVIDER}`;
  if (queryAt === -1) return `${configured}?${parameter}`;
  return configured.endsWith('?') || configured.endsWith('&') ? `${configured}${parameter}` : `${configured}&${parameter}`;
}

/**
 * The wording of the smart-account send (a module of the smart-account
 * family that ./aa.ts exports): what a smart account that cannot pay is
 * told, the titles of a failed quote, the fee and deposit sentences of the
 * confirm screen, the notes on Kernel deployments and bundler hosts, and the
 * device prompt and title for approving a send. The sentences are as they
 * were in ./aa.ts.
 *
 * ./aa.ts exports every exported name of this module again, and the app's
 * modules import them from there. This module takes values only from
 * ./aa-config.ts, which loads nothing of this module, so there is no import
 * cycle at run time. It has no module-level state.
 */

// Explicit .ts extensions: this module is loaded by the check scripts under
// Node's type stripping, which resolves relative specifiers literally.
import { formatUnits } from './balances.ts';
import { evmProfileByCaip2 } from '../config/evm-chain.ts';
import { t } from '../i18n/index.ts';
import {
  type AaAccountType,
  KERNEL_BUNDLER_NOTE,
  type AaChainConfig,
  maskUrlForDisplay,
} from './aa-config.ts';
import type { AaSendQuote } from './aa-client.ts';

// ---------------------------------------------------------------------------
// Funding, quote-failure wording, approval prompt and bundler-host notes
// (phase 11 item 2 follow-ups: bugs A, B and C of the in-app Kernel
// deployment run on 2026-10-03)
// ---------------------------------------------------------------------------

/** Alert/form title for a smart account that cannot pay for the operation. */
export const AA_FUNDING_TITLE = 'Your smart account needs funds first.';

/**
 * The same title for a multi-signature account ('kernel-multisig'): a
 * multisig has no owner address and is not "your smart account" in the
 * single-owner sense (finding 4 of the 2026-10-10 multisig emulator pass).
 */
export const AA_MULTISIG_FUNDING_TITLE = 'This multisig account needs funds first.';

/** How the multisig funding sentences say who pays the fee. */
const MULTISIG_PAYS_FEE = 'the multisig pays its own network fee from its balance and EntryPoint deposit';

/** The funding title for an account type: the multisig wording for 'kernel-multisig', else AA_FUNDING_TITLE. */
export function aaFundingTitleFor(accountType: AaAccountType | null | undefined): string {
  return accountType === 'kernel-multisig' ? AA_MULTISIG_FUNDING_TITLE : AA_FUNDING_TITLE;
}

/**
 * Title for any failure while a quote is being prepared (review step). Nothing
 * has been signed or sent at that point, so "could not be sent" would be
 * wrong.
 */
export const QUOTE_FAILED_TITLE = 'The quote could not be prepared.';

/** The generic title describeSendError (./send.ts) uses for unrecognized errors. */
const GENERIC_SEND_FAILURE_TITLE = 'The transaction could not be sent.';

/**
 * Re-titles a described error for the quote (review) step: the generic
 * "could not be sent" title becomes QUOTE_FAILED_TITLE; specific titles
 * (insufficient funds, unreachable endpoint, …) are kept, and the detail (and
 * any technical line) is never changed.
 */
export function retitleQuoteFailure<D extends { title: string; detail: string }>(described: D): D {
  return described.title === GENERIC_SEND_FAILURE_TITLE ? { ...described, title: QUOTE_FAILED_TITLE } : described;
}

/**
 * Title for a refusal where the smart account holds funds — enough to pay
 * for some send — but not for THIS amount (plus the network fee when the
 * account pays it in the same currency). AA_FUNDING_TITLE stays for an
 * account that could not pay for any send at all (empty, or unable to cover
 * even the fee).
 */
export function aaAmountShortfallTitle(symbol: string, withFee: boolean): string {
  return withFee
    ? `Not enough ${symbol} for this amount plus the network fee.`
    : `Not enough ${symbol} for this amount.`;
}

/** The chain's display currency ("ETH", "test ETH") for funding titles. */
function nativeSymbolFor(chainId: bigint): string {
  return evmProfileByCaip2(`eip155:${chainId}`)?.displaySymbol ?? 'ETH';
}

/**
 * Thrown when the smart account cannot pay for an operation (the wallet's
 * own check, or a bundler AA21 "didn't pay prefund" answer). `sender` is the
 * smart account that needs the funds; `title` is what describeAaError shows
 * (AA_FUNDING_TITLE unless the refusal is an amount shortfall, see
 * aaAmountShortfallTitle).
 */
export class AaFundingError extends Error {
  sender: string;
  title: string;
  // No TS parameter properties: Node's strip-only type stripping rejects them.
  constructor(sender: string, message: string, title: string = AA_FUNDING_TITLE) {
    super(message);
    this.sender = sender;
    this.title = title;
    this.name = 'AaFundingError';
  }
}

/**
 * True for the EntryPoint's AA21 failure code ("didn't pay prefund"): the
 * account's balance plus its EntryPoint deposit cannot cover the operation's
 * prefund (account-abstraction v0.7.0 EntryPoint._validateAccountPrepayment).
 */
export function isPrefundError(message: string): boolean {
  return /\bAA21\b/.test(message);
}

/**
 * The plain-language funding message. It always names the smart account's
 * full address, because that address (not the owner's) is the one to fund,
 * and a new account's address appears nowhere else until it is used. Amounts
 * are exact wei. `fee` null means the fee is not known yet (the check ran
 * before the bundler estimate).
 *
 * `deployed` decides the last sentence: only an account that is not deployed
 * yet is told that it can be funded before deployment (the rehearsal of
 * 2026-10-03 showed that sentence for a deployed account, finding 8); null
 * (unknown) omits it. `deposit` is the account's EntryPoint deposit when it
 * was read: the EntryPoint v0.7 takes the prefund from the deposit first and
 * asks the account only for the rest (_validateAccountPrepayment), so a
 * non-zero deposit is named as part of what pays the fee.
 */
export function aaFundingMessage(p: {
  sender: string;
  amount: bigint;
  fee: bigint | null;
  balance: bigint;
  sponsored: boolean;
  deployed?: boolean | null;
  deposit?: bigint | null;
  /** True for a multi-signature account: its own sentences (no owner address; see aaMultisigFundingMessage). */
  multisig?: boolean;
}): string {
  if (p.multisig === true) return aaMultisigFundingMessage(p);
  const fund =
    `Fund the smart account address ${p.sender} (not the owner address), then review again.` +
    (p.deployed === false
      ? ' A smart account can receive funds before it is deployed; the first send deploys it.'
      : '');
  if (p.sponsored) {
    return (
      `Insufficient funds: sending ${p.amount} wei exceeds the balance of ${p.balance} wei held by ` +
      `the smart account ${p.sender} (gas is sponsored, but the amount is not). ${fund}`
    );
  }
  const deposit = p.deposit ?? 0n;
  if (p.amount === 0n) {
    // An operation that sends no native currency (a set-up such as a session
    // or subscription install, a token send): saying "sending 0 wei plus its
    // network fee" (the 2026-10-09 rehearsal) names an amount nobody chose.
    const fee = p.fee === null ? 'this operation’s network fee' : `this operation’s worst-case fee of ${p.fee} wei`;
    const heldZero =
      deposit > 0n
        ? `the balance of ${p.balance} wei held by the smart account ${p.sender} plus its EntryPoint deposit ` +
          `of ${deposit} wei`
        : `the balance of ${p.balance} wei held by the smart account ${p.sender}`;
    return `Insufficient funds: the smart account pays its own gas (no paymaster), and ${fee} exceeds ${heldZero}. ${fund}`;
  }
  const feePart = p.fee === null ? 'its network fee' : `a worst-case fee of ${p.fee} wei`;
  const held =
    deposit > 0n
      ? `the balance of ${p.balance} wei held by the smart account ${p.sender} plus its EntryPoint ` +
        `deposit of ${deposit} wei (the deposit can pay only the fee, not the amount)`
      : `the balance of ${p.balance} wei held by the smart account ${p.sender}`;
  return (
    'Insufficient funds: the smart account pays its own gas (no paymaster), and sending ' +
    `${p.amount} wei plus ${feePart} exceeds ${held}. ${fund}`
  );
}

/**
 * aaFundingMessage for a multi-signature account (finding 4 of the
 * 2026-10-10 multisig emulator pass, where the smart-account text said "Fund
 * the smart account address … (not the owner address)" although a multisig
 * has no owner address). The same facts and amounts, in the multisig's own
 * words: who pays the fee, which address to fund, and that a multisig can be
 * funded before its first operation deploys it.
 */
function aaMultisigFundingMessage(p: {
  sender: string;
  amount: bigint;
  fee: bigint | null;
  balance: bigint;
  sponsored: boolean;
  deployed?: boolean | null;
  deposit?: bigint | null;
}): string {
  const fund =
    `Fund the multisig address ${p.sender}, then review again.` +
    (p.deployed === false
      ? ' A multisig can receive funds before it is deployed; its first operation deploys it.'
      : '');
  if (p.sponsored) {
    return (
      `Insufficient funds: sending ${p.amount} wei exceeds the balance of ${p.balance} wei held by ` +
      `the multisig ${p.sender} (gas is sponsored, but the amount is not). ${fund}`
    );
  }
  const deposit = p.deposit ?? 0n;
  if (p.amount === 0n) {
    const fee = p.fee === null ? 'this operation’s network fee' : `this operation’s worst-case fee of ${p.fee} wei`;
    const heldZero =
      deposit > 0n
        ? `the balance of ${p.balance} wei held by the multisig ${p.sender} plus its EntryPoint deposit of ${deposit} wei`
        : `the balance of ${p.balance} wei held by the multisig ${p.sender}`;
    return `Insufficient funds: ${MULTISIG_PAYS_FEE}, and ${fee} exceeds ${heldZero}. ${fund}`;
  }
  const feePart = p.fee === null ? 'its network fee' : `a worst-case fee of ${p.fee} wei`;
  const held =
    deposit > 0n
      ? `the balance of ${p.balance} wei held by the multisig ${p.sender} plus its EntryPoint deposit of ` +
        `${deposit} wei (the deposit can pay only the fee, not the amount)`
      : `the balance of ${p.balance} wei held by the multisig ${p.sender}`;
  return `Insufficient funds: ${MULTISIG_PAYS_FEE}, and sending ${p.amount} wei plus ${feePart} exceeds ${held}. ${fund}`;
}

/**
 * The funding message for an AA21 ("didn't pay prefund") refusal of the
 * bundler's ESTIMATE of an operation that sends no native currency (a
 * set-up: a session, subscription, recurring-payment, guardian or passkey
 * install; finding 2 of the 2026-10-09 recurring-payments rehearsal, where
 * the old text read "sending 0 wei plus its network fee exceeds the
 * balance…" and named nothing to fund). AA21 means the EntryPoint's
 * validation could not collect the operation's worst-case fee (its
 * prefund) from the account's deposit plus balance (account-abstraction
 * v0.7.0, EntryPoint._validateAccountPrepayment); the bundler computes
 * that prefund from gas limits it never returned, so no exact figure
 * exists to show. The caller appends the bundler's own text as technical
 * detail.
 */
export function aaEstimateFundingMessage(p: {
  sender: string;
  balance: bigint;
  deposit?: bigint | null;
  deployed?: boolean | null;
  /** True for a multi-signature account: the multisig's own sentences. */
  multisig?: boolean;
}): string {
  const deposit = p.deposit ?? 0n;
  const holds =
    deposit > 0n
      ? `It holds ${p.balance} wei plus an EntryPoint deposit of ${deposit} wei`
      : `It holds ${p.balance} wei`;
  if (p.multisig === true) {
    return (
      `The bundler refused to estimate this operation because the multisig ${p.sender} cannot pay the ` +
      `operation's network fee: ${MULTISIG_PAYS_FEE}. ${holds}, and the network fee must be available up ` +
      'front, before the operation runs. The exact fee is not known, because the bundler refused the ' +
      `estimate itself. Fund the multisig address ${p.sender}, then review again.` +
      (p.deployed === false
        ? ' A multisig can receive funds before it is deployed; its first operation deploys it.'
        : '')
    );
  }
  return (
    `The bundler refused to estimate this operation because the smart account ${p.sender} cannot pay ` +
    `the operation's network fee. ${holds}, and the network fee must be available up front, before ` +
    'the operation runs. The exact fee is not known, because the bundler refused the estimate itself. ' +
    `Fund the smart account address ${p.sender} (not the owner address), then review again.` +
    (p.deployed === false
      ? ' A smart account can receive funds before it is deployed; the first operation deploys it.'
      : '')
  );
}

/**
 * True when a self-paid operation is affordable: the EntryPoint v0.7 takes
 * the prefund (the worst-case fee) from the account's deposit first and the
 * account pays only the missing part from its balance during validation
 * (EntryPoint._validateAccountPrepayment); the amount itself always comes
 * from the balance. `deposit` null (not read) counts as zero.
 */
export function aaCanPaySelf(p: { amount: bigint; fee: bigint; balance: bigint; deposit: bigint | null }): boolean {
  return p.amount + aaFeeFromBalance(p.fee, p.deposit) <= p.balance;
}

/**
 * The part of a self-paid operation's worst-case fee that the account's
 * BALANCE must supply: the EntryPoint v0.7 takes the prefund from the
 * deposit first and asks the account for the rest during validation
 * (EntryPoint._validateAccountPrepayment). `deposit` null (not read) counts
 * as zero. The single rule aaCanPaySelf and the subscription review use.
 */
export function aaFeeFromBalance(fee: bigint, deposit: bigint | null | undefined): bigint {
  const d = deposit ?? 0n;
  return fee > d ? fee - d : 0n;
}

/** Row label for a smart account's EntryPoint deposit on a confirm screen. */
export const AA_DEPOSIT_ROW_LABEL = 'EntryPoint deposit (pays fees first)';

/**
 * What the deposit is, under its row. EntryPoint v0.7 (account-abstraction
 * v0.7.0, core/EntryPoint.sol): during validation the account is asked
 * only for requiredPrefund minus its deposit (_validateAccountPrepayment),
 * the prefund is then taken from the deposit, and after execution the
 * unused part of the prefund is credited back to the DEPOSIT
 * (_postExecution, `_incrementDeposit(refundAddress, refund)` with the
 * sender as refundAddress when there is no paymaster), not to the account's
 * balance. The wallet offers no withdrawal (EntryPoint.withdrawTo would
 * need an operation of its own), so the deposit is used up by later fees.
 */
export const AA_DEPOSIT_NOTE =
  'The EntryPoint holds this deposit for the smart account and takes network fees from it first. It ' +
  'cannot be sent as an amount (Max leaves it out), and this wallet does not offer a way to withdraw it; ' +
  'later operations use it for their fees.';

/** The plain sentence when the smart account has no EntryPoint deposit (or it could not be read). */
export const AA_SELF_PAID_FEE_SENTENCE = 'The smart account pays its own gas from its own balance.';

/**
 * Who pays a self-paid smart-account fee, for the confirm screen (finding 7
 * of the 2026-10-04 private-key run: "The smart account pays its own gas
 * from its own balance." was shown although the deposit paid). The rules
 * are EntryPoint v0.7's, as in AA_DEPOSIT_NOTE: a deposit at or above the
 * worst-case fee pays all of it; a smaller one pays first and the balance
 * tops it up by the rest of the worst case, whose unused part then stays in
 * the deposit. `format` renders a wei amount with its unit.
 */
export function aaSelfPaidFeeSentence(
  p: { fee: bigint; deposit?: bigint | null },
  format: (wei: bigint) => string,
): string {
  // The sentences come from the string table (phase 23 item 8, the second
  // localisation pass); in English they are exactly the earlier text
  // (scripts/check-i18n.mjs), and AA_SELF_PAID_FEE_SENTENCE is the first.
  const deposit = p.deposit ?? 0n;
  if (deposit <= 0n) return t('aa.fee.selfPaid');
  if (deposit >= p.fee) return t('aa.fee.depositCovers', { deposit: format(deposit) });
  return t('aa.fee.depositFirst', { deposit: format(deposit), rest: format(p.fee - deposit) });
}

/**
 * The self-paid smart-account confirm's sentence under the worst-case fee
 * (string 'send.aa.worstCase', phase 29 item 1 (a)): the max fee per gas
 * (`gwei`, already formatted by the screen) times the gas the fee is priced
 * at, and what that gas is: the gas total of the limits from the bundler's
 * estimate plus the margin, with the percentage taken from the quote
 * (AaSendQuote.gasMargin, which comes from AA_GAS_ESTIMATE_MARGIN_PERCENT),
 * never from a literal. A quote without gasMargin (none is made by the
 * wallet for a self-paid operation) is stated with a zero margin, which is
 * then what its fee is priced at.
 */
export function aaWorstCaseSentence(
  quote: Pick<AaSendQuote, 'callGasLimit' | 'verificationGasLimit' | 'preVerificationGas' | 'gasMargin'>,
  gwei: string,
): string {
  const estimate = quote.gasMargin?.estimateGasTotal ?? quote.callGasLimit + quote.verificationGasLimit + quote.preVerificationGas;
  const margin = quote.gasMargin?.margin ?? 0n;
  const percent = quote.gasMargin?.percent ?? 0n;
  return t('send.aa.worstCase', {
    gwei,
    gas: (estimate + margin).toString(),
    estimate: estimate.toString(),
    margin: margin.toString(),
    percent: percent.toString(),
  });
}

/**
 * Upper bound on re-pricing rounds when a smart-account Max amount is
 * lowered at quote time (the EOA path's MAX_TRIM_ROUNDS in ./send.ts, same
 * reason): the amount is part of the calldata the bundler prices
 * (preVerificationGas charges zero and non-zero calldata bytes
 * differently), so after lowering it the operation is estimated again.
 * After the bound the ordinary funding refusal applies.
 */
export const AA_MAX_TRIM_ROUNDS = 3;

/**
 * The confirm screen's sentence for a smart-account Max amount that the
 * quote lowered. `format` renders wei in the chain's display units.
 */
export function aaMaxAdjustmentSentence(
  quote: Pick<AaSendQuote, 'amount' | 'maxAdjustment'>,
  format: (value: bigint) => string,
): string | null {
  if (!quote.maxAdjustment) return null;
  // Through the string table (phase 23 item 8, fourth pass); in English
  // exactly the sentence this function built before when the fee rose (or
  // no reason is known). The other two reasons have their own sentences, so
  // the confirm never says the fee rose when it did not (the regular-account
  // rule of send.ts maxAdjustmentSentence, for the smart account).
  const values = { requested: format(quote.maxAdjustment.requested), amount: format(quote.amount) };
  const reason = quote.maxAdjustment.reason ?? 'fee';
  if (reason === 'gas') return t('aa.maxAdjustmentGas', values);
  if (reason === 'balance') return t('aa.maxAdjustmentBalance', values);
  return t('aa.maxAdjustment', values);
}

/** Neutral confirm-screen sentence for a Kernel deployment through any non-Alchemy bundler. */
export const KERNEL_DEPLOYMENT_NEUTRAL_NOTE = 'Deployment goes through the configured bundler.';

/**
 * True when the configured bundler is an Alchemy endpoint (host g.alchemy.com
 * or a subdomain of it, e.g. eth-sepolia.g.alchemy.com). The host is taken
 * from maskUrlForDisplay's output, never from the full URL, so the API key
 * in the path or query is never inspected or passed along.
 */
export function isAlchemyBundlerUrl(bundlerUrl: string | null | undefined): boolean {
  if (!bundlerUrl) return false;
  const match = /^https?:\/\/([^/?#]+)/i.exec(maskUrlForDisplay(bundlerUrl));
  if (!match) return false;
  const host = match[1]!.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  return host === 'g.alchemy.com' || host.endsWith('.g.alchemy.com');
}

/**
 * Settings sentence for a Kernel account on a chain with no bundler saved
 * yet: the neutral sentence would claim a "configured bundler" that does
 * not exist (Base Sepolia finding 5).
 */
export const KERNEL_DEPLOYMENT_NO_BUNDLER_NOTE =
  'No bundler is configured yet; once one is saved, the first smart-account send deploys the account through it.';

/**
 * The note for an operation that deploys a Kernel account (Send confirm and
 * the Settings AA section): the Alchemy limitation (KERNEL_BUNDLER_NOTE)
 * only when the configured bundler is Alchemy's, the no-bundler sentence
 * when none is saved, otherwise the neutral sentence.
 */
export function kernelDeploymentNote(bundlerUrl: string | null | undefined): string {
  if (!bundlerUrl) return KERNEL_DEPLOYMENT_NO_BUNDLER_NOTE;
  return isAlchemyBundlerUrl(bundlerUrl) ? KERNEL_BUNDLER_NOTE : KERNEL_DEPLOYMENT_NEUTRAL_NOTE;
}

/**
 * The Settings status line for a saved bundler. It names the chain id the
 * bundler reported through eth_chainId when the save ran that check
 * (verifyAaBundlerChain, which runs first), and says that the check did not
 * run for a bundler saved before it existed, instead of implying it did.
 * `checked` is the already formatted local date (config/dates.ts).
 */
export function bundlerVerifiedLine(
  config: Pick<AaChainConfig, 'bundlerChainIdVerified'>,
  chainLabel: string,
  checked: string,
): string {
  // Through the string table (phase 23 item 8, fourth pass); in English
  // exactly the lines this function built before.
  if (config.bundlerChainIdVerified) {
    return t('settings.aa.bundlerVerified', { chainId: String(config.bundlerChainIdVerified), network: chainLabel, date: checked });
  }
  return t('settings.aa.bundlerVerifiedOld', { date: checked });
}

/**
 * The biometric prompt title for a smart-account send, naming the amount
 * and asset like the regular-address path ("Approve sending 0.0001 test
 * ETH") plus where it comes from. `amountWithSymbol` is the QUOTED amount
 * (the one that will be signed) followed by the asset symbol; the Send
 * screen builds it through sendApprovalPromptTitle, never from the form.
 */
export function aaSendApprovalPrompt(
  quote: Pick<AaSendQuote, 'eip7702' | 'recovered'>,
  amountWithSymbol: string,
): string {
  const from = quote.eip7702
    ? 'your upgraded account'
    : quote.recovered
      ? 'your recovered smart account'
      : 'your smart account';
  return `Approve sending ${amountWithSymbol} from ${from}`;
}

/**
 * Full-precision display of a base-unit amount: every digit, trailing zeros
 * dropped, never rounded. The Send screen's confirm "Amount" rows and its
 * biometric prompt both use this, so the two always show the same figure.
 */
export function exactAmountText(amount: bigint, decimals: number): string {
  return formatUnits(amount, decimals, decimals);
}

/**
 * The fields of a Send quote that the biometric prompt title is built from.
 * The shapes are structural so this module needs no import of the regular,
 * token or NFT send modules; the real quote objects satisfy them.
 */
export type SendApprovalQuote =
  | Pick<AaSendQuote, 'kind' | 'amount' | 'token' | 'eip7702' | 'recovered'>
  | { kind: 'erc20'; amount: bigint; symbol: string; decimals: number }
  | { kind: 'evm' | 'sol' | 'utxo'; amount: bigint };

/**
 * The biometric prompt title for a Send of a coin or a fungible token,
 * built from the QUOTE, which is exactly what will be signed. It must never
 * come from the amount field's text: when the quote lowered a Max amount
 * (maxAdjustment on a regular-address or smart-account quote), the form
 * still holds the higher figure, and the prompt must name the lowered one.
 *
 * `symbol` and `decimals` describe the native asset (or, for the regular
 * Bitcoin, Dogecoin and Solana paths, the account's coin). A quote that
 * carries its own token fields (an ERC-20 quote, or a smart-account quote
 * with `token`) uses those, as the confirm screen does. The amount text is
 * exactAmountText, the same as the confirm's "Amount" row. For an amount
 * typed in canonical form ("0.0001", "2", "1.5") the title is the same
 * string as the earlier title built from the typed text; a typed form with
 * trailing zeros ("1.50") is now shown as the confirm shows it ("1.5").
 *
 * NFT sends keep their own title (the item's name, and a count for
 * ERC-1155), built on the Send screen from the quote.
 */
export function sendApprovalPromptTitle(
  quote: SendApprovalQuote,
  symbol: string,
  decimals: number,
): string {
  if (quote.kind === 'aa') {
    const amountWithSymbol = quote.token
      ? `${exactAmountText(quote.token.amount, quote.token.decimals)} ${quote.token.symbol}`
      : `${exactAmountText(quote.amount, decimals)} ${symbol}`;
    return aaSendApprovalPrompt(quote, amountWithSymbol);
  }
  if (quote.kind === 'erc20') {
    return `Approve sending ${exactAmountText(quote.amount, quote.decimals)} ${quote.symbol}`;
  }
  return `Approve sending ${exactAmountText(quote.amount, decimals)} ${symbol}`;
}

/**
 * How the Send form names the paymaster that takes the USDC fee. These are
 * the same phrases tokenGasConfirmLines (token-gas.ts) returns as
 * `throughPhrase` for each source, so the form and the confirm agree.
 */
export function tokenGasThroughPhrase(
  source: { kind: 'circle' } | { kind: 'erc7677'; vendor: string },
): string {
  return source.kind === 'erc7677' ? `${source.vendor}\u2019s paymaster` : 'Circle\u2019s paymaster';
}

/**
 * The fee sentence in the Send form's token box ("Sending USDC … from your
 * smart account."). It follows the fee mode the form will quote: with the
 * USDC-fee choice switched on (`feeToken` given), the fee is paid in that
 * token through the paymaster; otherwise in the native asset, as before.
 */
export function sendFormTokenFeeSentence(p: {
  nativeSymbol: string;
  tokenSymbol: string;
  feeToken: { symbol: string; throughPhrase: string } | null;
}): string {
  if (!p.feeToken) return `The network fee is paid in ${p.nativeSymbol}, not in ${p.tokenSymbol}.`;
  return (
    `The network fee is paid in ${p.feeToken.symbol} through ${p.feeToken.throughPhrase}, ` +
    `not in ${p.nativeSymbol}; Review shows the most it can cost.`
  );
}

// Exported for ./aa.ts and ./aa-display.ts alone, which call them; ./aa.ts
// does not export them again.
export { MULTISIG_PAYS_FEE, nativeSymbolFor };

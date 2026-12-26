/**
 * Sends test USDC from the dev EOA (the mnemonic in .dev-wallet) to an
 * address on Ethereum Sepolia with one ERC-20 transfer. It is the companion
 * of fund.mjs, which sends test ETH: both top up throwaway test accounts
 * during live validation (written for the live pass of the agent-mandate
 * prototype, phase 34, item 16).
 *
 * THE LIVE SWITCH: FUND_TOKEN_LIVE=1. WITHOUT IT NOTHING IS SIGNED OR SENT:
 * the script reads the dev EOA's address, nonce and balances, simulates the
 * transfer, prints what it would send and stops.
 *
 * Usage, from the repository root after `npm run build`:
 *   TO=0x... USDC=0.80 [FUND_TOKEN_LIVE=1] node scripts/testnet/fund-token.mjs
 *
 * Its bounds:
 *   - Ethereum Sepolia only. Two public nodes are asked and both must report
 *     chain id 11155111; there is no option that names another node.
 *   - One token only: Circle's test USDC on Ethereum Sepolia, the address the
 *     engine itself uses (packages/chains-evm/src/kernel-dca.ts SEPOLIA_USDC).
 *   - At most 5 test USDC a run (MAX_UNITS). A larger amount is refused.
 *   - The recipient must not be the zero address, the token or the sender.
 *   - The transfer is simulated first (eth_call from the sender) and must
 *     answer true; the sender must hold the amount and the worst-case fee.
 *
 * After inclusion it reads the receipt on the second node as well, compares
 * status and block hash, and checks that the sender's token balance fell and
 * the recipient's rose by exactly the amount between the block before and
 * the block of inclusion. It exits 0 only when all of that holds.
 *
 * It reads .dev-wallet/mnemonic.txt itself (way 2 of
 * docs/agent-rules/SECRETS_AND_LIVE_SCRIPTS.md) and prints nothing of it.
 */
import { readFileSync } from 'node:fs';
import { ChainRegistry, HdKeyring, evmKeyProvider } from '../../packages/core/dist/index.js';
import { NodeClient, decodeUint256, encodeErc20BalanceOf, encodeErc20Transfer, httpTransport, signEip1559, toHex } from '../../packages/chains-evm/dist/index.js';
import { SEPOLIA_RPC } from './config.mjs';

const SEPOLIA = 11155111n;
/** The second node, on which the receipt is read again. */
const SECOND_NODE = 'https://eth-sepolia-testnet.api.pocket.network';
/** Circle's test USDC on Ethereum Sepolia (six decimals). */
const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const DECIMALS = 6;
/** The most one run sends: 5 test USDC. */
const MAX_UNITS = 5_000_000n;

const TO = process.env.TO;
const USDC = process.env.USDC;
const LIVE = process.env.FUND_TOKEN_LIVE === '1';
if (!TO || !/^0x[0-9a-fA-F]{40}$/.test(TO) || !USDC || !/^\d{1,3}(\.\d{1,6})?$/.test(USDC)) {
  console.error('Set TO (0x + 40 hex) and USDC (a decimal amount with at most six decimals).');
  process.exit(1);
}

function parseUnits(text) {
  const [whole, frac = ''] = text.split('.');
  return BigInt(whole) * 10n ** BigInt(DECIMALS) + BigInt((frac + '0'.repeat(DECIMALS)).slice(0, DECIMALS));
}
function formatUnits(units) {
  const whole = units / 10n ** BigInt(DECIMALS);
  const frac = (units % 10n ** BigInt(DECIMALS)).toString().padStart(DECIMALS, '0');
  return `${whole}.${frac}`;
}

const amount = parseUnits(USDC);
if (amount <= 0n) throw new Error('The amount must be more than zero.');
if (amount > MAX_UNITS) throw new Error(`The amount is above this script's limit of ${formatUnits(MAX_UNITS)} test USDC a run. Nothing was sent.`);

const node = httpTransport(SEPOLIA_RPC);
const second = httpTransport(SECOND_NODE);
const nodeClient = new NodeClient(node);
for (const [name, transport] of [['the first node', node], ['the second node', second]]) {
  const id = BigInt(await transport('eth_chainId', []));
  if (id !== SEPOLIA) throw new Error(`${name} reports chain id ${id}, not Ethereum Sepolia. Nothing was sent.`);
}
const code = await node('eth_getCode', [SEPOLIA_USDC, 'latest']);
if (typeof code !== 'string' || code.length <= 2) throw new Error('The token address holds no code on this node. Nothing was sent.');

const mnemonic = readFileSync(new URL('../../.dev-wallet/mnemonic.txt', import.meta.url), 'utf8').trim();
const registry = new ChainRegistry();
registry.register(evmKeyProvider);
const payer = HdKeyring.fromMnemonic(mnemonic, registry).getAccount('eip155:1');

const same = (a, b) => a.toLowerCase() === b.toLowerCase();
if (/^0x0{40}$/.test(TO) || same(TO, SEPOLIA_USDC) || same(TO, payer.address)) {
  throw new Error('The recipient must not be the zero address, the token or the sender. Nothing was sent.');
}

const tokenBalance = async (transport, holder, block) =>
  decodeUint256(await transport('eth_call', [{ to: SEPOLIA_USDC, data: toHex(encodeErc20BalanceOf(holder)) }, block]));

const data = encodeErc20Transfer(TO, amount);
const call = { from: payer.address, to: SEPOLIA_USDC, data: toHex(data) };
const [senderHolds, recipientHolds, ethBalance] = [await tokenBalance(node, payer.address, 'latest'), await tokenBalance(node, TO, 'latest'), await nodeClient.getBalance(payer.address)];
console.log(`Sender ${payer.address} holds ${formatUnits(senderHolds)} test USDC and ${ethBalance} wei; recipient ${TO} holds ${formatUnits(recipientHolds)} test USDC.`);
if (senderHolds < amount) throw new Error(`The sender holds less than ${formatUnits(amount)} test USDC. Nothing was sent.`);

const simulated = await node('eth_call', [call, 'latest']);
if (decodeUint256(simulated) !== 1n) throw new Error(`The simulated transfer did not answer true (${simulated}). Nothing was sent.`);

const gasEstimate = BigInt(await node('eth_estimateGas', [call]));
const gasLimit = (gasEstimate * 120n) / 100n;
const fees = await nodeClient.suggestFees();
const tx = {
  chainId: SEPOLIA,
  nonce: await nodeClient.getTransactionCount(payer.address),
  maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
  maxFeePerGas: fees.maxFeePerGas,
  gasLimit,
  to: SEPOLIA_USDC,
  value: 0n,
  data,
};
const worstCase = gasLimit * fees.maxFeePerGas;
console.log(
  `Transfer of ${formatUnits(amount)} test USDC to ${TO}: simulated true; gas estimate ${gasEstimate}, limit ${gasLimit}, ` +
    `maxFeePerGas ${fees.maxFeePerGas}, maxPriorityFeePerGas ${fees.maxPriorityFeePerGas}, worst-case fee ${worstCase} wei, nonce ${tx.nonce}.`,
);
if (ethBalance < worstCase) throw new Error(`The sender cannot cover the worst-case fee (${worstCase} wei). Nothing was sent.`);
if (!LIVE) {
  console.log('NOT LIVE (FUND_TOKEN_LIVE is not 1): nothing was signed or sent.');
  process.exit(0);
}

const signed = signEip1559(tx, payer);
const hash = await nodeClient.sendRawTransaction(signed.rawHex);
console.log(`Sent ${formatUnits(amount)} test USDC from ${payer.address} to ${TO}: ${hash}`);
let receipt = null;
for (let i = 0; i < 60 && !receipt; i++) {
  receipt = await node('eth_getTransactionReceipt', [hash]);
  if (!receipt) await new Promise((r) => setTimeout(r, 4000));
}
if (!receipt) throw new Error(`No receipt for ${hash} after 4 minutes. The outcome is unknown: look the hash up before sending again.`);
console.log(`status ${receipt.status} in block ${Number(receipt.blockNumber)}; gas used ${BigInt(receipt.gasUsed)}, fee ${BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice)} wei`);

let other = null;
for (let i = 0; i < 15 && !other; i++) {
  try {
    other = await second('eth_getTransactionReceipt', [hash]);
  } catch {
    other = null;
  }
  if (!other) await new Promise((r) => setTimeout(r, 4000));
}
const secondAgrees = other !== null && other.status === receipt.status && other.blockHash === receipt.blockHash;
console.log(`second node: ${other === null ? 'NO RECEIPT' : secondAgrees ? 'the same status and block hash' : `DIFFERS (status ${other.status}, block hash ${other.blockHash})`}`);

const at = receipt.blockNumber;
const before = '0x' + (BigInt(at) - 1n).toString(16);
let deltasExact = false;
try {
  const senderDelta = (await tokenBalance(node, payer.address, before)) - (await tokenBalance(node, payer.address, at));
  const recipientDelta = (await tokenBalance(node, TO, at)) - (await tokenBalance(node, TO, before));
  deltasExact = senderDelta === amount && recipientDelta === amount;
  console.log(
    `token balances between block ${Number(at) - 1} and block ${Number(at)}: the sender fell by ${formatUnits(senderDelta)}, the recipient rose by ${formatUnits(recipientDelta)}; ` +
      (deltasExact ? 'EXACT' : 'NOT the amount sent'),
  );
} catch (error) {
  console.log(`token balances at the block of inclusion: the node did not serve them (${String(error?.message ?? error).slice(0, 120)})`);
}
process.exit(receipt.status === '0x1' && secondAgrees && deltasExact ? 0 : 1);

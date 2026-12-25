// A STAND-IN for an Ethereum Sepolia node, held in memory. It is not a
// blockchain and runs no contract code: it answers the few JSON-RPC reads
// and writes that the shop, the engine's modules and the stand-in wallet
// make, as a deployed Kernel v3.3 smart account and a USDC-like token would.
// Nothing here touches a network.
//
// It follows the ideas of the engine's own test helper
// (packages/chains-evm/test/agent-payments-helpers.ts, FakeChain), but is
// the demonstration's own code: that helper is TypeScript inside the
// engine's test folder and is not built, so plain Node cannot import it, and
// the demonstration needs more than it offers (a token that can move
// balances, transactions with receipts, blocks, and the ERC-3009
// settlement call).
//
// What it models, and how faithfully:
//  - A Kernel v3.3 account accepts an ERC-1271 signature exactly as the
//    engine's model of Kernel's root ECDSA validator describes it
//    (kernel-account.ts): 0x01, the validator address, then a 65-byte
//    signature of the owner over kernelErc1271Digest(hash, chain, account).
//    This is the engine's model, not Kernel's bytecode.
//  - The token answers name(), version(), decimals(), DOMAIN_SEPARATOR(),
//    balanceOf(address), authorizationState(address,bytes32), and executes
//    transfer(address,uint256) and the bytes-signature variant of
//    transferWithAuthorization, with the checks the x402 module cites from
//    Circle's EIP3009.sol (the window, an unused nonce, the signature,
//    the balance). It is a model of those rules, not Circle's contract.
//  - A regular account (an address the chain holds no code for) is checked
//    the way the token's ECRecover library checks a signature (phase 32,
//    slice p32-3b; the rules and their lines in circlefin/stablecoin-evm are
//    quoted in the engine's x402-exact.ts): exactly 65 bytes, s in the lower
//    half of the curve order, v of 27 or 28, a signature that recovers to
//    some key, in that order and with ECRecover's own revert texts; then the
//    recovered address must be the payer ("invalid signature", the
//    stand-in's word for the token's "FiatTokenV2: invalid signature").
//  - Every transaction is mined at once in a block of its own. Block
//    timestamps come from the clock passed in.
//  - eth_getLogs (phase 32, slice p32-7e, for Scout's search for a payment
//    whose answer was lost) answers the logs of the receipts it holds, in
//    the order they were mined, filtered by an address, a block range (hex
//    numbers, "latest" or absent) and topics (each a hex string, null for any
//    value, or a list of alternatives), the way a node's filter works; a
//    range ending before it starts answers an empty list. `mineEmptyBlock`
//    moves the chain on by one block with no transaction, as time passes on
//    a real network.

import { keccak_256 } from '@noble/hashes/sha3.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import {
  ERC1271_SELECTOR,
  ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR,
  ERC3009_TRANSFER_WITH_AUTHORIZATION_PRIMARY_TYPE,
  ERC3009_TRANSFER_WITH_AUTHORIZATION_TYPES,
  KERNEL_V3_3,
  TRANSFER_TOPIC,
  X402_SECP256K1_HALF_N,
  addressTopic,
  checksum,
  domainSeparator,
  ecrecoverMatches,
  kernelErc1271Digest,
  predictKernelAddress,
  selector,
  toBytes,
  toChecksumAddress,
  toHex,
  toWord,
  typedDataDigest,
} from '../engine.mjs';

/** Ethereum Sepolia's chain id. */
export const SEPOLIA_CHAIN_ID = 11155111n;

/** The test USDC the app tracks on Ethereum Sepolia (docs/PERSONAL_AGENT_DEMO.md, section 2). */
export const SEPOLIA_TEST_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

/** A made-up address: the last 20 bytes of keccak256 of a label. */
export function labelAddress(label) {
  return toChecksumAddress(keccak_256(utf8ToBytes(label)).slice(12));
}

const sel = (signature) => toHex(selector(signature));
const SELECTORS = {
  name: sel('name()'),
  version: sel('version()'),
  decimals: sel('decimals()'),
  domainSeparator: sel('DOMAIN_SEPARATOR()'),
  balanceOf: sel('balanceOf(address)'),
  transfer: sel('transfer(address,uint256)'),
  authorizationState: sel('authorizationState(address,bytes32)'),
  transferWithAuthorization: ERC3009_TRANSFER_WITH_AUTHORIZATION_BYTES_SELECTOR,
  isValidSignature: ERC1271_SELECTOR,
};

const MAGIC_WORD = ERC1271_SELECTOR + '00'.repeat(28);
const REJECT_WORD = '0xffffffff' + '00'.repeat(28);

/** An error shaped the way the engine recognises a revert (isExecutionRevertError reads "revert" in the message). */
export class StandInRevert extends Error {
  constructor(reason) {
    super(`execution reverted: ${reason}`);
    this.name = 'StandInRevert';
    this.reason = reason;
  }
}

function word(value) {
  return toHex(toWord(value));
}

function abiString(text) {
  const bytes = utf8ToBytes(text);
  const padded = new Uint8Array(Math.ceil(bytes.length / 32) * 32);
  padded.set(bytes);
  return '0x' + word(32n).slice(2) + word(BigInt(bytes.length)).slice(2) + toHex(padded).slice(2);
}

/** Reads the calldata of a call after its 4-byte selector, one 32-byte word at a time. */
class Calldata {
  constructor(data) {
    this.bytes = data;
  }
  word(i) {
    const start = 4 + 32 * i;
    if (this.bytes.length < start + 32) throw new StandInRevert('calldata too short');
    return this.bytes.slice(start, start + 32);
  }
  uint(i) {
    return BigInt(toHex(this.word(i)));
  }
  address(i) {
    return toChecksumAddress(this.word(i).slice(12));
  }
  hex32(i) {
    return toHex(this.word(i));
  }
  /** A dynamic `bytes` argument whose offset word is argument i. */
  dynamicBytes(i) {
    const offset = Number(this.uint(i));
    const start = 4 + offset;
    if (this.bytes.length < start + 32) throw new StandInRevert('calldata too short');
    const length = Number(BigInt(toHex(this.bytes.slice(start, start + 32))));
    const out = this.bytes.slice(start + 32, start + 32 + length);
    if (out.length !== length) throw new StandInRevert('calldata too short');
    return out;
  }
}

export class StandInChain {
  /**
   * @param {object} options
   * @param {() => number} options.clock Unix seconds; used for block timestamps and the token's time checks.
   * @param {string} [options.token] the token's address.
   * @param {string} [options.tokenName] what the token's name() answers.
   * @param {string} [options.tokenVersion] what the token's version() answers.
   * @param {string} [options.domainName] the name the token uses in its EIP-712 domain (defaults to tokenName).
   *   Different only in a check that the shop notices when name() and the domain disagree.
   * @param {number} [options.decimals]
   * @param {bigint} [options.firstBlock]
   */
  constructor({
    clock,
    token = SEPOLIA_TEST_USDC,
    tokenName = 'USDC',
    tokenVersion = '2',
    domainName,
    decimals = 6,
    firstBlock = 7_000_000n,
  }) {
    if (typeof clock !== 'function') throw new Error('The stand-in chain needs a clock.');
    this.clock = clock;
    this.chainId = SEPOLIA_CHAIN_ID;
    this.token = checksum(token);
    this.tokenName = tokenName;
    this.tokenVersion = tokenVersion;
    this.domainName = domainName ?? tokenName;
    this.decimals = decimals;
    this.blockNumber = firstBlock;
    /** Kernel accounts by lower-case address: their owner and whether they have code. */
    this.accounts = new Map();
    /** Token balances by lower-case address. */
    this.balances = new Map();
    /** Used ERC-3009 nonces, "authorizer:nonce" in lower case. */
    this.usedNonces = new Set();
    /** Receipts by lower-case transaction hash, in the shape a node returns them. */
    this.receipts = new Map();
    /** Every JSON-RPC method asked, in order (for the checks). */
    this.methods = [];
    this.transactionCount = 0;
    this.transport = this.transport.bind(this);
  }

  /** Registers the Kernel v3.3 account of an owner address; returns the account's address. */
  addKernelAccount(ownerAddress, { deployed = true, balance = 0n } = {}) {
    const account = predictKernelAddress(ownerAddress);
    this.accounts.set(account.toLowerCase(), { owner: ownerAddress, deployed });
    this.balances.set(account.toLowerCase(), balance);
    return account;
  }

  setBalance(address, amount) {
    this.balances.set(address.toLowerCase(), amount);
  }

  balanceOf(address) {
    return this.balances.get(address.toLowerCase()) ?? 0n;
  }

  hasCode(address) {
    const known = this.accounts.get(address.toLowerCase());
    if (known) return known.deployed;
    return address.toLowerCase() === this.token.toLowerCase();
  }

  tokenDomain() {
    return { name: this.domainName, version: this.tokenVersion, chainId: this.chainId, verifyingContract: this.token };
  }

  // -------------------------------------------------------------------------
  // Signature checks
  // -------------------------------------------------------------------------

  /** Kernel v3.3's ERC-1271 answer, as the engine models it. */
  kernelAccepts(account, hash, signature) {
    const known = this.accounts.get(account.toLowerCase());
    if (!known || !known.deployed) return false;
    if (signature.length !== 86 || signature[0] !== 0x01) return false;
    if (toHex(signature.slice(1, 21)) !== KERNEL_V3_3.ecdsaValidator.toLowerCase()) return false;
    const digest = kernelErc1271Digest(hash, { chainId: this.chainId, account });
    return ecrecoverMatches(known.owner, digest, signature.slice(21)).valid;
  }

  /**
   * What the token accepts as the signer's signature: ERC-1271 for a
   * contract; for an address without code, ECRecover's rules (which throw
   * StandInRevert with ECRecover's text when the signature's form is refused).
   */
  signatureAccepted(signer, hash, signature) {
    if (this.hasCode(signer)) return this.kernelAccepts(signer, hash, signature);
    return this.regularAccountSignatureMatches(signer, hash, signature);
  }

  /**
   * The token's check of a regular account's signature, as ECRecover.sol
   * makes it: throws StandInRevert with ECRecover's own text for a length
   * other than 65, an s in the upper half, a v other than 27 or 28, or a
   * signature that recovers to no key; answers whether it recovers to the
   * signer.
   */
  regularAccountSignatureMatches(signer, hash, signature) {
    if (signature.length !== 65) throw new StandInRevert('ECRecover: invalid signature length');
    const s = BigInt(toHex(signature.slice(32, 64)));
    if (s > X402_SECP256K1_HALF_N) throw new StandInRevert("ECRecover: invalid signature 's' value");
    const v = signature[64];
    if (v !== 27 && v !== 28) throw new StandInRevert("ECRecover: invalid signature 'v' value");
    const recovered = ecrecoverMatches(signer, hash, signature);
    if (!recovered.valid && !String(recovered.detail ?? '').startsWith('signature recovers to ')) throw new StandInRevert('ECRecover: invalid signature');
    return recovered.valid;
  }

  // -------------------------------------------------------------------------
  // The token's functions
  // -------------------------------------------------------------------------

  /**
   * Runs transferWithAuthorization against a copy of the state and returns
   * the changes, or throws StandInRevert with the reason. `apply` commits.
   */
  planTransferWithAuthorization(data, now) {
    const c = new Calldata(data);
    const from = c.address(0);
    const to = c.address(1);
    const value = c.uint(2);
    const validAfter = c.uint(3);
    const validBefore = c.uint(4);
    const nonce = c.hex32(5);
    const signature = c.dynamicBytes(6);
    if (!(BigInt(now) > validAfter)) throw new StandInRevert('authorization is not yet valid');
    if (!(BigInt(now) < validBefore)) throw new StandInRevert('authorization is expired');
    if (this.usedNonces.has(`${from}:${nonce}`.toLowerCase())) throw new StandInRevert('authorization is used or canceled');
    const digest = typedDataDigest(
      this.tokenDomain(),
      ERC3009_TRANSFER_WITH_AUTHORIZATION_TYPES,
      ERC3009_TRANSFER_WITH_AUTHORIZATION_PRIMARY_TYPE,
      { from, to, value, validAfter, validBefore, nonce },
    );
    if (!this.signatureAccepted(from, digest, signature)) throw new StandInRevert('invalid signature');
    if (this.balanceOf(from) < value) throw new StandInRevert('transfer amount exceeds balance');
    return {
      nonce: `${from}:${nonce}`.toLowerCase(),
      moves: [{ from, to, value }],
    };
  }

  planTransfer(sender, data) {
    const c = new Calldata(data);
    const to = c.address(0);
    const value = c.uint(1);
    return { moves: [{ from: sender, to, value }] };
  }

  /** Checks and applies balance moves to a working copy; throws StandInRevert when a balance is short. */
  applyMoves(balances, moves) {
    for (const { from, to, value } of moves) {
      const have = balances.get(from.toLowerCase()) ?? 0n;
      if (have < value) throw new StandInRevert('transfer amount exceeds balance');
      balances.set(from.toLowerCase(), have - value);
      balances.set(to.toLowerCase(), (balances.get(to.toLowerCase()) ?? 0n) + value);
    }
  }

  transferLog(move) {
    return {
      address: this.token,
      topics: [TRANSFER_TOPIC, addressTopic(move.from), addressTopic(move.to)],
      data: word(move.value),
    };
  }

  // -------------------------------------------------------------------------
  // Transactions
  // -------------------------------------------------------------------------

  /**
   * Records one transaction in a block of its own. `hash` is the
   * transaction's hash when the caller knows it (a signed transaction, whose
   * hash is that of its bytes); otherwise one is made up from a count.
   */
  mine({ from, to, status, logs, hash: knownHash = null }) {
    this.transactionCount += 1;
    this.blockNumber += 1n;
    const hash = knownHash ? knownHash.toLowerCase() : toHex(keccak_256(utf8ToBytes(`stand-in transaction ${this.transactionCount}`)));
    const blockHash = toHex(keccak_256(utf8ToBytes(`stand-in block ${this.blockNumber}`)));
    const blockNumber = '0x' + this.blockNumber.toString(16);
    this.receipts.set(hash, {
      transactionHash: hash,
      transactionIndex: '0x0',
      blockHash,
      blockNumber,
      from,
      to,
      status: status ? '0x1' : '0x0',
      gasUsed: '0x' + (60_000).toString(16),
      timestamp: this.clock(),
      logs: logs.map((log, index) => ({ ...log, blockNumber, blockHash, transactionHash: hash, logIndex: '0x' + index.toString(16) })),
    });
    return hash;
  }

  /** One block with no transaction in it (time passing on the network). */
  mineEmptyBlock() {
    this.blockNumber += 1n;
  }

  /** The logs of eth_getLogs for one filter object (see the header). */
  logsFor(filter = {}) {
    const block = (value, otherwise) => {
      if (value === undefined || value === null || value === 'latest') return otherwise;
      if (typeof value !== 'string' || !/^0x[0-9a-fA-F]+$/.test(value)) throw new Error(`The stand-in chain reads block numbers as hex quantities, not ${JSON.stringify(value)}.`);
      return BigInt(value);
    };
    const from = block(filter.fromBlock, this.blockNumber);
    const to = block(filter.toBlock, this.blockNumber);
    const topics = Array.isArray(filter.topics) ? filter.topics : [];
    const out = [];
    for (const receipt of this.receipts.values()) {
      const number = BigInt(receipt.blockNumber);
      if (number < from || number > to) continue;
      for (const log of receipt.logs) {
        if (filter.address !== undefined && String(log.address).toLowerCase() !== String(filter.address).toLowerCase()) continue;
        const matches = topics.every((wanted, i) => {
          if (wanted === null || wanted === undefined) return true;
          const have = String(log.topics[i] ?? '').toLowerCase();
          return Array.isArray(wanted) ? wanted.some((w) => String(w).toLowerCase() === have) : String(wanted).toLowerCase() === have;
        });
        if (!matches) continue;
        out.push({ ...structuredClone(log), transactionIndex: receipt.transactionIndex, removed: false });
      }
    }
    return out;
  }

  /**
   * What the stand-in wallet's smart account does for wallet_sendCalls: runs
   * the calls in order, all or nothing, and records one transaction. Only
   * transfer(address,uint256) on the token is understood; any other call
   * reverts the whole batch. `forceRevert` records a reverted transaction
   * without running anything (a check uses it).
   * Returns the transaction hash.
   */
  executeBatch(sender, calls, { forceRevert = false } = {}) {
    const working = new Map(this.balances);
    const logs = [];
    let ok = !forceRevert;
    if (ok) {
      try {
        for (const call of calls) {
          if (call.to.toLowerCase() !== this.token.toLowerCase() || call.value !== 0n) {
            throw new StandInRevert('the stand-in account only runs token transfers');
          }
          if (toHex(call.data.slice(0, 4)) !== SELECTORS.transfer) throw new StandInRevert('unknown token function');
          const plan = this.planTransfer(sender, call.data);
          this.applyMoves(working, plan.moves);
          logs.push(...plan.moves.map((m) => this.transferLog(m)));
        }
      } catch (error) {
        if (!(error instanceof StandInRevert)) throw error;
        ok = false;
      }
    }
    if (ok) this.balances = working;
    return this.mine({ from: sender, to: calls[0]?.to ?? null, status: ok, logs: ok ? logs : [] });
  }

  /**
   * A transaction sent by `sender` (the company's submitter in Path 2). Only
   * the token's transferWithAuthorization is understood. A call that would
   * revert is still mined, as a reverted transaction, as a real node would.
   * Returns the transaction hash: `hash` when given (the hash of a signed
   * transaction, see sending-node.mjs), a made-up one otherwise.
   */
  sendTransaction(sender, { to, data, value = '0x0' }, { hash = null } = {}) {
    const bytes = toBytes(data);
    let ok = true;
    let logs = [];
    try {
      if (to.toLowerCase() !== this.token.toLowerCase() || BigInt(value) !== 0n) throw new StandInRevert('unknown destination');
      if (toHex(bytes.slice(0, 4)) !== SELECTORS.transferWithAuthorization) throw new StandInRevert('unknown token function');
      const plan = this.planTransferWithAuthorization(bytes, this.clock());
      const working = new Map(this.balances);
      this.applyMoves(working, plan.moves);
      this.balances = working;
      this.usedNonces.add(plan.nonce);
      logs = plan.moves.map((m) => this.transferLog(m));
    } catch (error) {
      if (!(error instanceof StandInRevert)) throw error;
      ok = false;
    }
    return this.mine({ from: sender, to, status: ok, logs, hash });
  }

  // -------------------------------------------------------------------------
  // JSON-RPC
  // -------------------------------------------------------------------------

  call(to, dataHex) {
    const data = toBytes(dataHex);
    const s = toHex(data.slice(0, 4));
    const account = this.accounts.get(to.toLowerCase());
    if (account) {
      if (!account.deployed) return '0x';
      if (s === SELECTORS.isValidSignature) {
        const c = new Calldata(data);
        const hash = c.word(0);
        const signature = c.dynamicBytes(1);
        return this.kernelAccepts(to, hash, signature) ? MAGIC_WORD : REJECT_WORD;
      }
      throw new StandInRevert(`the stand-in account does not answer ${s}`);
    }
    if (to.toLowerCase() === this.token.toLowerCase()) {
      const c = new Calldata(data);
      switch (s) {
        case SELECTORS.name:
          return abiString(this.tokenName);
        case SELECTORS.version:
          return abiString(this.tokenVersion);
        case SELECTORS.decimals:
          return word(BigInt(this.decimals));
        case SELECTORS.domainSeparator:
          return toHex(domainSeparator(this.tokenDomain()));
        case SELECTORS.balanceOf:
          return word(this.balanceOf(c.address(0)));
        case SELECTORS.authorizationState:
          return word(this.usedNonces.has(`${c.address(0)}:${c.hex32(1)}`.toLowerCase()) ? 1n : 0n);
        case SELECTORS.transferWithAuthorization:
          this.planTransferWithAuthorization(data, this.clock());
          return '0x';
        default:
          throw new StandInRevert(`the stand-in token does not answer ${s}`);
      }
    }
    throw new StandInRevert(`nothing at ${to} on the stand-in chain`);
  }

  async transport(method, params) {
    this.methods.push(method);
    switch (method) {
      case 'eth_chainId':
        return '0x' + this.chainId.toString(16);
      case 'eth_blockNumber':
        return '0x' + this.blockNumber.toString(16);
      case 'eth_getCode': {
        const [address] = params;
        return this.hasCode(address) ? (address.toLowerCase() === this.token.toLowerCase() ? '0x6002' : '0x6001') : '0x';
      }
      case 'eth_call': {
        const [{ to, data }] = params;
        return this.call(to, data);
      }
      case 'eth_getTransactionReceipt': {
        const [hash] = params;
        const receipt = this.receipts.get(String(hash).toLowerCase());
        if (!receipt) return null;
        const { timestamp: _t, ...shape } = receipt;
        return structuredClone(shape);
      }
      case 'eth_getLogs': {
        const [filter] = params ?? [];
        return this.logsFor(filter ?? {});
      }
      default:
        throw new Error(`The stand-in chain does not answer ${method}.`);
    }
  }
}

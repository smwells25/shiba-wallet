import { describe, expect, it } from 'vitest';
import { Interface, hashMessage, recoverAddress } from 'ethers';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import {
  ChainRegistry,
  HdKeyring,
  evmKeyProvider,
  type DerivedAccount,
} from '@shiba-wallet/core';
import {
  ESTIMATE_BEFORE_SIGNING_7702_REFUSAL,
  PRE_CHECKED_ESTIMATE_MAX_AGE_MS,
  ROOT_LANE_COUNT,
  ROOT_LANE_DEPLOYMENT_REFUSAL,
  ROOT_LANE_OWN_KEY_REFUSAL,
  ROOT_LANE_RANGE_REFUSAL,
  SmartAccountClient,
  addressOnlyOwner,
  needsDepositTopUp,
  preCheckedEstimateMismatch,
  requiredPrefund,
  rootLaneNonceKey,
  signedGasLimits,
  toEthSignedMessageHash,
  withDepositTopUpHeadroom,
  withEthereumV,
  type Call,
  type GasPaddingPct,
  type PreCheckedGasEstimate,
  type SmartAccountSpec,
} from '../src/smart-account.js';
import { ENTRYPOINT_V07, getUserOpHash, type UserOperation } from '../src/userop.js';
import { toHex } from '../src/encoding.js';
import {
  BundlerClient,
  DEFAULT_ESTIMATE_RETRIES,
  ImpossibleGasEstimateError,
  gasEstimateProblems,
  gasLimitProblems,
  type GasEstimate,
  type JsonRpcTransport,
} from '../src/rpc.js';

const TEST_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

function ownerAccount(): DerivedAccount {
  const registry = new ChainRegistry();
  registry.register(evmKeyProvider);
  return HdKeyring.fromMnemonic(TEST_MNEMONIC, registry).getAccount('eip155:1');
}

const ACCOUNT_ADDRESS = '0x4444444444444444444444444444444444444444';
const FACTORY = '0x5555555555555555555555555555555555555555';

/** A minimal fake account implementation exercising every spec hook. */
const spec: SmartAccountSpec = {
  getAddress: async () => ACCOUNT_ADDRESS,
  getFactoryArgs: async () => ({ factory: FACTORY, factoryData: utf8ToBytes('init') }),
  encodeCalls: (calls: Call[]) =>
    utf8ToBytes(calls.map((c) => `${c.to}:${c.value}`).join(',')),
  signUserOpHash: (owner, userOpHash) =>
    withEthereumV(owner.sign(toEthSignedMessageHash(userOpHash))),
  stubSignature: () => new Uint8Array(65).fill(1),
};

interface RecordedCall {
  method: string;
  params: unknown[];
}

function makeTransports(options: { deployed: boolean; sponsored: boolean }) {
  const calls: RecordedCall[] = [];
  const node: JsonRpcTransport = async (method, params) => {
    calls.push({ method, params });
    if (method === 'eth_getCode') return options.deployed ? '0x6001' : '0x';
    if (method === 'eth_call') return '0x05'; // EntryPoint.getNonce -> 5
    throw new Error(`unexpected node method ${method}`);
  };
  const bundler: JsonRpcTransport = async (method, params) => {
    calls.push({ method, params });
    if (method === 'eth_estimateUserOperationGas') {
      return {
        callGasLimit: '0x111',
        verificationGasLimit: '0x222',
        preVerificationGas: '0x333',
        ...(options.sponsored ? { paymasterVerificationGasLimit: '0x444' } : {}),
      };
    }
    if (method === 'eth_sendUserOperation') return '0xuserophash';
    if (method === 'eth_getUserOperationReceipt') return { success: true };
    throw new Error(`unexpected bundler method ${method}`);
  };
  const paymaster: JsonRpcTransport = async (method, params) => {
    calls.push({ method, params });
    if (method === 'pm_getPaymasterStubData') {
      return { paymaster: '0x' + '66'.repeat(20), paymasterData: '0x00' };
    }
    if (method === 'pm_getPaymasterData') {
      return {
        paymaster: '0x' + '66'.repeat(20),
        paymasterData: '0xf1a1',
        paymasterPostOpGasLimit: '0x50',
      };
    }
    throw new Error(`unexpected paymaster method ${method}`);
  };
  return { calls, node, bundler, paymaster };
}

const FEES = { maxFeePerGas: 100n, maxPriorityFeePerGas: 2n };

describe('SmartAccountClient pipeline', () => {
  it('runs stub -> estimate -> final paymaster -> sign -> send, in order', async () => {
    const { calls, node, bundler, paymaster } = makeTransports({
      deployed: false,
      sponsored: true,
    });
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      paymaster: { transport: paymaster, context: { policy: 'p1' } },
      spec,
    });
    const owner = ownerAccount();
    const { userOpHash, userOp } = await client.sendCalls(
      owner,
      [{ to: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', value: 1n, data: new Uint8Array(0) }],
      FEES,
    );

    expect(userOpHash).toBe('0xuserophash');
    const order = calls.map((c) => c.method);
    expect(order).toEqual([
      'eth_getCode',
      'eth_call',
      'pm_getPaymasterStubData',
      'eth_estimateUserOperationGas',
      'pm_getPaymasterData',
      'eth_sendUserOperation',
    ]);
    // Undeployed account includes factory args; nonce came from EntryPoint.
    expect(userOp.factory).toBe(FACTORY);
    expect(userOp.nonce).toBe(5n);
    expect(userOp.callGasLimit).toBe(0x111n);
    expect(userOp.paymasterVerificationGasLimit).toBe(0x444n);
    expect(userOp.paymasterPostOpGasLimit).toBe(0x50n);
  });

  it('skips factory args when deployed and paymaster when unsponsored', async () => {
    const { calls, node, bundler, paymaster } = makeTransports({
      deployed: true,
      sponsored: false,
    });
    void paymaster;
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      spec,
    });
    const { userOp } = await client.sendCalls(ownerAccount(), [], FEES);
    expect(userOp.factory).toBeUndefined();
    expect(userOp.paymaster).toBeUndefined();
    expect(calls.map((c) => c.method)).toEqual([
      'eth_getCode',
      'eth_call',
      'eth_estimateUserOperationGas',
      'eth_sendUserOperation',
    ]);
  });

  it('signs the v0.7 userOpHash so the owner address recovers (EIP-191 form)', async () => {
    const { node, bundler } = makeTransports({ deployed: true, sponsored: false });
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      spec,
    });
    const owner = ownerAccount();
    const { userOp } = await client.sendCalls(owner, [], FEES);
    const digest = getUserOpHash(userOp, ENTRYPOINT_V07, 1n);
    // ethers.recoverAddress over the EIP-191 wrapped digest must yield the
    // owner EOA — proving signature bytes, v handling, and hash all line up
    // with an independent implementation.
    const recovered = recoverAddress(hashMessage(digest), toHex(userOp.signature));
    expect(recovered).toBe(owner.address);
  });
});

describe('SmartAccountClient asynchronous signing and nonce keys', () => {
  it('awaits an async signUserOpHash, after estimation, with the exact operation as context', async () => {
    const { calls, node, bundler } = makeTransports({ deployed: true, sponsored: false });
    const seen: Array<{ hash: string; context: unknown; callsSoFar: string[] }> = [];
    const asyncSpec: SmartAccountSpec = {
      ...spec,
      signUserOpHash: async (owner, userOpHash, context) => {
        seen.push({ hash: toHex(userOpHash), context, callsSoFar: calls.map((c) => c.method) });
        await new Promise((resolve) => setTimeout(resolve, 1));
        return withEthereumV(owner.sign(toEthSignedMessageHash(userOpHash)));
      },
    };
    const client = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler, node, spec: asyncSpec });
    const owner = ownerAccount();
    const { userOp } = await client.sendCalls(owner, [], FEES);
    expect(seen).toHaveLength(1);
    // Signing happened after estimation and before submission.
    expect(seen[0]!.callsSoFar).toEqual(['eth_getCode', 'eth_call', 'eth_estimateUserOperationGas']);
    const sent = calls.find((c) => c.method === 'eth_sendUserOperation')!;
    expect((sent.params[0] as { signature: string }).signature).toBe(toHex(userOp.signature));
    const digest = getUserOpHash(userOp, ENTRYPOINT_V07, 1n);
    expect(seen[0]!.hash).toBe(toHex(digest));
    const context = seen[0]!.context as { userOp: UserOperation; entryPoint: string; chainId: bigint };
    expect(context.entryPoint).toBe(ENTRYPOINT_V07);
    expect(context.chainId).toBe(1n);
    expect(toHex(getUserOpHash(context.userOp, ENTRYPOINT_V07, 1n))).toBe(toHex(digest));
    expect(recoverAddress(hashMessage(digest), toHex(userOp.signature))).toBe(owner.address);
  });

  it('a rejected async signature submits nothing', async () => {
    const { calls, node, bundler } = makeTransports({ deployed: true, sponsored: false });
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      spec: { ...spec, signUserOpHash: async () => Promise.reject(new Error('user cancelled')) },
    });
    await expect(client.sendCalls(ownerAccount(), [], FEES)).rejects.toThrow(/user cancelled/);
    expect(calls.map((c) => c.method)).not.toContain('eth_sendUserOperation');
  });

  it('beforeSign sees the final operation before the spec signs, and a throw stops the send', async () => {
    const { calls, node, bundler, paymaster } = makeTransports({ deployed: true, sponsored: true });
    const seen: UserOperation[] = [];
    let signedBeforeHook = false;
    let signed = false;
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      paymaster: { transport: paymaster },
      spec: {
        ...spec,
        signUserOpHash: (owner, hash) => {
          signed = true;
          return spec.signUserOpHash(owner, hash);
        },
      },
    });
    const { userOp } = await client.sendCalls(ownerAccount(), [], FEES, {
      beforeSign: (op) => {
        signedBeforeHook = signed;
        seen.push(op);
      },
    });
    expect(signedBeforeHook).toBe(false);
    expect(seen).toHaveLength(1);
    // The hook got the operation exactly as it was then signed (final
    // paymaster data included), apart from the signature itself.
    expect({ ...seen[0]!, signature: userOp.signature }).toEqual(userOp);
    expect(seen[0]!.paymasterPostOpGasLimit).toBe(0x50n);
    expect(requiredPrefund(seen[0]!)).toBe(requiredPrefund(userOp));

    calls.length = 0;
    signed = false;
    await expect(
      client.sendCalls(ownerAccount(), [], FEES, {
        beforeSign: () => {
          throw new Error('fee above the reviewed worst case');
        },
      }),
    ).rejects.toThrow(/fee above the reviewed worst case/);
    expect(signed).toBe(false);
    expect(calls.map((c) => c.method)).not.toContain('eth_sendUserOperation');
  });

  it('reads the nonce for getNonceKey and refuses an answer for another key', async () => {
    const key = 0x010203040506070809101112131415161718192021222324n; // 24 bytes, < 2^192
    const reads: string[] = [];
    let answerKey = key;
    const node: JsonRpcTransport = async (method, params) => {
      if (method !== 'eth_call') throw new Error(`unexpected ${method}`);
      const data = (params[0] as { data: string }).data;
      reads.push(data);
      return '0x' + ((answerKey << 64n) | 9n).toString(16).padStart(64, '0');
    };
    const bundler: JsonRpcTransport = async () => {
      throw new Error('unexpected');
    };
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      spec: { ...spec, getNonceKey: () => key },
    });
    expect(await client.getNonce(ownerAccount())).toBe((key << 64n) | 9n);
    // getNonce(address,uint192): selector, the address word, then the key word.
    const iface = new Interface(['function getNonce(address sender, uint192 key)']);
    expect(reads[0]).toBe(iface.encodeFunctionData('getNonce', [ACCOUNT_ADDRESS, key]));
    answerKey = key + 1n;
    await expect(client.getNonce(ownerAccount())).rejects.toThrow(/different key/);
    const tooBig = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      spec: { ...spec, getNonceKey: () => 1n << 192n },
    });
    await expect(tooBig.getNonce(ownerAccount())).rejects.toThrow(/uint192/);
  });

  it('without getNonceKey the read is key 0, byte-identical to before', async () => {
    const reads: string[] = [];
    const node: JsonRpcTransport = async (_method, params) => {
      reads.push((params[0] as { data: string }).data);
      return '0x05';
    };
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler: async () => null,
      node,
      spec,
    });
    expect(await client.getNonce(ownerAccount())).toBe(5n);
    const iface = new Interface(['function getNonce(address sender, uint192 key)']);
    expect(reads[0]).toBe(iface.encodeFunctionData('getNonce', [ACCOUNT_ADDRESS, 0n]));
  });
});

describe('EIP-191 helper', () => {
  it('matches ethers.hashMessage for a 32-byte digest', () => {
    const digest = keccak_256(utf8ToBytes('doge'));
    expect(toHex(toEthSignedMessageHash(digest))).toBe(hashMessage(digest));
  });

  it('withEthereumV maps recid to 27/28 and rejects junk', () => {
    const sig = new Uint8Array(65);
    sig[64] = 1;
    expect(withEthereumV(sig)[64]).toBe(28);
    sig[64] = 27;
    expect(withEthereumV(sig)[64]).toBe(27);
    sig[64] = 9;
    expect(() => withEthereumV(sig)).toThrow(/recovery byte/);
  });
});

describe('waitForReceipt', () => {
  it('polls until a receipt appears', async () => {
    let attempts = 0;
    const bundler: JsonRpcTransport = async (method) => {
      if (method === 'eth_getUserOperationReceipt') {
        attempts += 1;
        return attempts < 3 ? null : { done: true };
      }
      throw new Error('unexpected');
    };
    const node: JsonRpcTransport = async () => '0x';
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      spec,
    });
    const receipt = await client.waitForReceipt('0xhash', { timeoutMs: 5_000, pollMs: 1 });
    expect(receipt).toEqual({ done: true });
    expect(attempts).toBe(3);
  });
});

describe('EntryPoint deposit top-up headroom', () => {
  // Estimates from makeTransports: call 0x111, verification 0x222, pre 0x333.
  const ESTIMATED_TOTAL = 0x111n + 0x222n + 0x333n;
  const balanceOfSelector = toHex(keccak_256(utf8ToBytes('balanceOf(address)')).slice(0, 4));
  const getNonceSelector = toHex(keccak_256(utf8ToBytes('getNonce(address,uint192)')).slice(0, 4));

  function base(): UserOperation {
    return {
      sender: ACCOUNT_ADDRESS,
      nonce: 0n,
      callData: new Uint8Array(0),
      callGasLimit: 10n,
      verificationGasLimit: 20n,
      preVerificationGas: 30n,
      maxFeePerGas: 7n,
      maxPriorityFeePerGas: 1n,
      signature: new Uint8Array(0),
    };
  }

  it('requiredPrefund follows EntryPoint v0.7 _getRequiredPrefund', () => {
    expect(requiredPrefund(base())).toBe(60n * 7n);
    expect(
      requiredPrefund({ ...base(), paymasterVerificationGasLimit: 5n, paymasterPostOpGasLimit: 4n }),
    ).toBe(69n * 7n);
  });

  it('needsDepositTopUp mirrors `bal > requiredPrefund ? 0 : requiredPrefund - bal` and skips paymaster ops', () => {
    const op = base();
    expect(needsDepositTopUp(op, 0n)).toBe(true);
    expect(needsDepositTopUp(op, 419n)).toBe(true);
    // Equal: missingAccountFunds = 420 - 420 = 0, so no top-up call happens.
    expect(needsDepositTopUp(op, 420n)).toBe(false);
    expect(needsDepositTopUp({ ...op, paymaster: '0x' + '66'.repeat(20) }, 0n)).toBe(false);
    expect(withDepositTopUpHeadroom(op, 0n, 40_000n)).toBe(40_020n);
    expect(withDepositTopUpHeadroom(op, 420n, 40_000n)).toBe(20n);
    expect(withDepositTopUpHeadroom(op, 0n, 0n)).toBe(20n);
  });

  function transportsWithDeposit(deposit: bigint) {
    const t = makeTransports({ deployed: true, sponsored: false });
    const reads: string[] = [];
    const node: JsonRpcTransport = async (method, params) => {
      if (method === 'eth_call') {
        const data = (params[0] as { data: string }).data;
        reads.push(data.slice(0, 10));
        if (data.startsWith(balanceOfSelector)) {
          // the sender argument is the account itself
          expect(data.slice(-40)).toBe(ACCOUNT_ADDRESS.slice(2));
          return '0x' + deposit.toString(16);
        }
        if (data.startsWith(getNonceSelector)) return '0x05';
      }
      return t.node(method, params);
    };
    return { ...t, node, reads };
  }

  it('adds the headroom to the SIGNED operation when the deposit does not cover the prefund', async () => {
    const { node, bundler, calls, reads } = transportsWithDeposit(0n);
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      spec,
      depositTopUpVerificationGas: 40_000n,
    });
    const owner = ownerAccount();
    expect(client.depositTopUpVerificationGas).toBe(40_000n);
    const { userOp } = await client.sendCalls(owner, [], FEES);
    expect(userOp.verificationGasLimit).toBe(0x222n + 40_000n);
    expect(reads).toEqual([getNonceSelector, balanceOfSelector]);
    // The submitted operation is the one with the headroom, and the
    // signature covers it.
    const sent = calls.find((c) => c.method === 'eth_sendUserOperation')!.params[0] as {
      verificationGasLimit: string;
    };
    expect(BigInt(sent.verificationGasLimit)).toBe(0x222n + 40_000n);
    const recovered = recoverAddress(
      hashMessage(getUserOpHash(userOp, ENTRYPOINT_V07, 1n)),
      toHex(userOp.signature),
    );
    expect(recovered).toBe(owner.address);
  });

  it('leaves the estimate unchanged when the deposit already covers the prefund', async () => {
    const { node, bundler } = transportsWithDeposit(ESTIMATED_TOTAL * FEES.maxFeePerGas);
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      spec,
      depositTopUpVerificationGas: 40_000n,
    });
    const { userOp } = await client.sendCalls(ownerAccount(), [], FEES);
    expect(userOp.verificationGasLimit).toBe(0x222n);
  });

  it('decides on the padded limits (gasPaddingPct applies first)', async () => {
    // Deposit exactly covers the UNPADDED prefund but not the padded one.
    const { node, bundler } = transportsWithDeposit(ESTIMATED_TOTAL * FEES.maxFeePerGas);
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      spec,
      gasPaddingPct: { verification: 200 },
      depositTopUpVerificationGas: 40_000n,
    });
    const { userOp } = await client.sendCalls(ownerAccount(), [], FEES);
    expect(userOp.verificationGasLimit).toBe(0x222n * 2n + 40_000n);
  });

  it('never reads the deposit for paymaster-sponsored operations', async () => {
    const t = makeTransports({ deployed: true, sponsored: true });
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler: t.bundler,
      node: t.node,
      paymaster: { transport: t.paymaster },
      spec,
      depositTopUpVerificationGas: 40_000n,
    });
    const { userOp } = await client.sendCalls(ownerAccount(), [], FEES);
    expect(userOp.verificationGasLimit).toBe(0x222n);
    expect(t.calls.filter((c) => c.method === 'eth_call')).toHaveLength(1); // getNonce only
  });

  it('falls back to the estimate when the deposit cannot be read', async () => {
    const t = makeTransports({ deployed: true, sponsored: false });
    const node: JsonRpcTransport = async (method, params) => {
      const data = method === 'eth_call' ? (params[0] as { data: string }).data : '';
      if (data.startsWith(balanceOfSelector)) throw new Error('node refused');
      return t.node(method, params);
    };
    const client = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler: t.bundler,
      node,
      spec,
      depositTopUpVerificationGas: 40_000n,
    });
    const { userOp } = await client.sendCalls(ownerAccount(), [], FEES);
    expect(userOp.verificationGasLimit).toBe(0x222n);
  });
});

describe('impossible gas estimates (zero limits) are refused before signing', () => {
  const REAL = { callGasLimit: '0x111', verificationGasLimit: '0x222', preVerificationGas: '0x333' };
  const TO = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const NO_WAIT = { attempts: 3, delayMs: 0 };

  /** A bundler answering `answers` in turn (the last one repeats), counting estimates and sends. */
  function scriptedBundler(answers: Record<string, string>[]) {
    let estimates = 0;
    let sends = 0;
    const bundler: JsonRpcTransport = async (method) => {
      if (method === 'eth_estimateUserOperationGas') {
        const answer = answers[Math.min(estimates, answers.length - 1)]!;
        estimates++;
        return answer;
      }
      if (method === 'eth_sendUserOperation') {
        sends++;
        return '0xuserophash';
      }
      throw new Error(`unexpected bundler method ${method}`);
    };
    return { bundler, counts: () => ({ estimates, sends }) };
  }

  function countingSpec() {
    let signed = 0;
    const counted: SmartAccountSpec = {
      ...spec,
      signUserOpHash: (owner, hash) => {
        signed++;
        return spec.signUserOpHash(owner, hash);
      },
    };
    return { spec: counted, signed: () => signed };
  }

  const baseOp = (over: Partial<UserOperation> = {}): UserOperation => ({
    sender: ACCOUNT_ADDRESS,
    nonce: 0n,
    callData: new Uint8Array([1]),
    callGasLimit: 0n,
    verificationGasLimit: 0n,
    preVerificationGas: 0n,
    maxFeePerGas: 1n,
    maxPriorityFeePerGas: 1n,
    signature: new Uint8Array(0),
    ...over,
  });

  it('names each zero field, and accepts a zero paymasterPostOpGasLimit', () => {
    const ok = { callGasLimit: 1n, verificationGasLimit: 1n, preVerificationGas: 1n };
    expect(gasLimitProblems(ok, false)).toEqual([]);
    expect(gasLimitProblems({ ...ok, verificationGasLimit: 0n }, false)[0]).toMatch(/^verificationGasLimit is 0/);
    expect(gasLimitProblems({ ...ok, callGasLimit: 0n }, false)[0]).toMatch(/^callGasLimit is 0/);
    expect(gasLimitProblems({ ...ok, preVerificationGas: 0n }, false)[0]).toMatch(/^preVerificationGas is 0/);
    // A paymaster needs a non-zero verification limit; absent counts as 0.
    expect(gasLimitProblems(ok, true)[0]).toMatch(/^paymasterVerificationGasLimit is 0/);
    expect(gasLimitProblems({ ...ok, paymasterVerificationGasLimit: 0n }, true)).toHaveLength(1);
    expect(gasLimitProblems({ ...ok, paymasterVerificationGasLimit: 1n, paymasterPostOpGasLimit: 0n }, true)).toEqual([]);
    // Without a paymaster its limits are not judged.
    expect(gasLimitProblems({ ...ok, paymasterVerificationGasLimit: 0n }, false)).toEqual([]);
    // All at once: one reason per field.
    expect(gasLimitProblems({ callGasLimit: 0n, verificationGasLimit: 0n, preVerificationGas: 0n }, true)).toHaveLength(4);
  });

  it('judges an estimate that omits the paymaster limit by the limit the operation already carries', () => {
    const estimate = { callGasLimit: 1n, verificationGasLimit: 1n, preVerificationGas: 1n };
    const pm = '0x' + '66'.repeat(20);
    expect(gasEstimateProblems(estimate, baseOp({ paymaster: pm, paymasterVerificationGasLimit: 5n }))).toEqual([]);
    expect(gasEstimateProblems(estimate, baseOp({ paymaster: pm }))).toHaveLength(1);
    expect(gasEstimateProblems({ ...estimate, paymasterVerificationGasLimit: 0n }, baseOp({ paymaster: pm, paymasterVerificationGasLimit: 5n }))).toHaveLength(1);
  });

  it('the default retry policy is 4 attempts, 2 s apart', () => {
    expect(DEFAULT_ESTIMATE_RETRIES).toEqual({ attempts: 4, delayMs: 2_000 });
  });

  for (const field of ['verificationGasLimit', 'callGasLimit', 'preVerificationGas'] as const) {
    it(`refuses an estimate with ${field} 0 on every attempt: nothing signed or sent`, async () => {
      const { bundler, counts } = scriptedBundler([{ ...REAL, [field]: '0x0' }]);
      const { node } = makeTransports({ deployed: true, sponsored: false });
      const counted = countingSpec();
      const client = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler, node, spec: counted.spec, estimateRetries: NO_WAIT });
      const err = await client.sendCalls(ownerAccount(), [{ to: TO, value: 1n, data: new Uint8Array(0) }], FEES).catch((e) => e);
      expect(err).toBeInstanceOf(ImpossibleGasEstimateError);
      expect(err.name).toBe('ImpossibleGasEstimateError');
      expect(err.attempts).toBe(3);
      expect(err.source).toBe('estimate');
      expect(err.fields[field]).toBe(0n);
      expect(err.problems).toHaveLength(1);
      expect(err.problems[0]).toMatch(new RegExp(`^${field} is 0`));
      expect(err.message).toMatch(/on all 3 attempts/);
      expect(err.message).toMatch(/not signed or submitted/);
      expect(counts()).toEqual({ estimates: 3, sends: 0 });
      expect(counted.signed()).toBe(0);
    });
  }

  it('refuses a sponsored estimate whose paymasterVerificationGasLimit is 0 (the Arbitrum Sepolia answer)', async () => {
    // The shape ZeroDev's Arbitrum Sepolia endpoint answered on 2026-10-09.
    const zero = { callGasLimit: '0xcb36', verificationGasLimit: '0x0', preVerificationGas: '0xdae9', paymasterVerificationGasLimit: '0x0' };
    const { bundler, counts } = scriptedBundler([zero]);
    const { node, paymaster } = makeTransports({ deployed: true, sponsored: true });
    const counted = countingSpec();
    const client = new SmartAccountClient({
      chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler, node, spec: counted.spec,
      paymaster: { transport: paymaster }, estimateRetries: { attempts: 2, delayMs: 0 },
    });
    const err = await client.sendCalls(ownerAccount(), [{ to: TO, value: 1n, data: new Uint8Array(0) }], FEES).catch((e) => e);
    expect(err).toBeInstanceOf(ImpossibleGasEstimateError);
    expect(err.problems.map((p: string) => p.split(' ')[0])).toEqual(['verificationGasLimit', 'paymasterVerificationGasLimit']);
    expect(err.fields).toMatchObject({ callGasLimit: 0xcb36n, verificationGasLimit: 0n, paymasterVerificationGasLimit: 0n });
    expect(counts()).toEqual({ estimates: 2, sends: 0 });
    expect(counted.signed()).toBe(0);
  });

  it('asks again after an impossible answer and then sends exactly what a clean first answer would have produced', async () => {
    const owner = ownerAccount();
    const calls = [{ to: TO, value: 1n, data: new Uint8Array(0) }];
    const clean = scriptedBundler([REAL]);
    const reference = await new SmartAccountClient({
      chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: clean.bundler, node: makeTransports({ deployed: true, sponsored: false }).node, spec,
    }).sendCalls(owner, calls, FEES);
    const flaky = scriptedBundler([{ ...REAL, verificationGasLimit: '0x0' }, { ...REAL, preVerificationGas: '0x0' }, REAL]);
    const retried = await new SmartAccountClient({
      chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: flaky.bundler, node: makeTransports({ deployed: true, sponsored: false }).node, spec,
      estimateRetries: NO_WAIT,
    }).sendCalls(owner, calls, FEES);
    expect(flaky.counts()).toEqual({ estimates: 3, sends: 1 });
    expect(retried.userOp).toEqual(reference.userOp);
  });

  it('waits delayMs between attempts and not after the last', async () => {
    const { bundler } = scriptedBundler([{ ...REAL, verificationGasLimit: '0x0' }]);
    const started = Date.now();
    const err = await new BundlerClient(bundler, ENTRYPOINT_V07)
      .estimateUserOperationGasChecked(baseOp(), { attempts: 3, delayMs: 60 })
      .catch((e) => e);
    const elapsed = Date.now() - started;
    expect(err).toBeInstanceOf(ImpossibleGasEstimateError);
    expect(elapsed).toBeGreaterThanOrEqual(110); // two waits of 60 ms (timer slack allowed)
    expect(elapsed).toBeLessThan(1_000);
  });

  it('a single attempt asks once; a bundler error is thrown at once, not retried', async () => {
    const once = scriptedBundler([{ ...REAL, callGasLimit: '0x0' }]);
    const err = await new BundlerClient(once.bundler, ENTRYPOINT_V07)
      .estimateUserOperationGasChecked(baseOp(), { attempts: 1, delayMs: 0 })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ImpossibleGasEstimateError);
    expect(err.message).not.toMatch(/attempts/);
    expect(once.counts().estimates).toBe(1);
    let asked = 0;
    const failing: JsonRpcTransport = async () => {
      asked++;
      throw new Error('RPC error -32500: AA23 reverted (eth_estimateUserOperationGas)');
    };
    await expect(
      new BundlerClient(failing, ENTRYPOINT_V07).estimateUserOperationGasChecked(baseOp(), NO_WAIT),
    ).rejects.toThrow(/AA23 reverted/);
    expect(asked).toBe(1);
  });

  it('refuses the final operation when padding below 100 percent would leave a zero limit', async () => {
    const { bundler, counts } = scriptedBundler([{ ...REAL, verificationGasLimit: '0x1' }]);
    const counted = countingSpec();
    const client = new SmartAccountClient({
      chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler, node: makeTransports({ deployed: true, sponsored: false }).node, spec: counted.spec,
      gasPaddingPct: { verification: 50 },
    });
    let beforeSign = 0;
    const err = await client
      .sendCalls(ownerAccount(), [{ to: TO, value: 1n, data: new Uint8Array(0) }], FEES, { beforeSign: () => { beforeSign++; } })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ImpossibleGasEstimateError);
    expect(err.source).toBe('operation');
    expect(err.message).toMatch(/^The operation would carry an impossible gas limit/);
    expect(beforeSign).toBe(0);
    expect(counted.signed()).toBe(0);
    expect(counts().sends).toBe(0);
  });

  it('refuses final paymaster data that sets the paymaster verification limit to 0', async () => {
    // The stub gives a limit and the estimate omits one (so the estimate
    // passes on the stub's); the final data then answers 0, which would be
    // packed into the signed paymasterAndData.
    const { bundler, counts } = scriptedBundler([REAL]);
    const { node } = makeTransports({ deployed: true, sponsored: true });
    const pm = '0x' + '66'.repeat(20);
    const paymaster: JsonRpcTransport = async (method) => {
      if (method === 'pm_getPaymasterStubData') return { paymaster: pm, paymasterData: '0x00', paymasterVerificationGasLimit: '0x4444' };
      if (method === 'pm_getPaymasterData') return { paymaster: pm, paymasterData: '0xf1a1', paymasterVerificationGasLimit: '0x0', paymasterPostOpGasLimit: '0x0' };
      throw new Error(method);
    };
    const counted = countingSpec();
    const client = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler, node, spec: counted.spec, paymaster: { transport: paymaster } });
    const err = await client.sendCalls(ownerAccount(), [{ to: TO, value: 1n, data: new Uint8Array(0) }], FEES).catch((e) => e);
    expect(err).toBeInstanceOf(ImpossibleGasEstimateError);
    expect(err.source).toBe('operation');
    // Only the verification limit is named: a zero postOp limit is allowed.
    expect(err.problems).toHaveLength(1);
    expect(err.problems[0]).toMatch(/^paymasterVerificationGasLimit is 0/);
    expect(counts()).toEqual({ estimates: 1, sends: 0 });
    expect(counted.signed()).toBe(0);
  });

  it('refuses at the estimate when neither the stub nor the estimate gives a paymaster verification limit', async () => {
    const { bundler, counts } = scriptedBundler([REAL]);
    const { node, paymaster } = makeTransports({ deployed: true, sponsored: true });
    const client = new SmartAccountClient({
      chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler, node, spec, paymaster: { transport: paymaster }, estimateRetries: NO_WAIT,
    });
    const err = await client.sendCalls(ownerAccount(), [{ to: TO, value: 1n, data: new Uint8Array(0) }], FEES).catch((e) => e);
    expect(err).toBeInstanceOf(ImpossibleGasEstimateError);
    expect(err.source).toBe('estimate');
    expect(err.problems[0]).toMatch(/^paymasterVerificationGasLimit is 0/);
    expect(counts()).toEqual({ estimates: 3, sends: 0 });
  });
});

describe('beforeSend: the signed operation and its hash, right before eth_sendUserOperation (phase 23 item 8)', () => {
  it('runs once, after the signature, with the local userOpHash, before the bundler is asked', async () => {
    const { calls, node, bundler } = makeTransports({ deployed: true, sponsored: false });
    let signed = false;
    const client = new SmartAccountClient({
      chainId: 11155111n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      spec: {
        ...spec,
        signUserOpHash: (owner, hash) => {
          signed = true;
          return spec.signUserOpHash(owner, hash);
        },
      },
    });
    const seen: Array<{ op: UserOperation; hash: string; signedThen: boolean; methodsThen: string[] }> = [];
    const { userOp } = await client.sendCalls(ownerAccount(), [], FEES, {
      beforeSend: (op, hash) => {
        seen.push({ op, hash, signedThen: signed, methodsThen: calls.map((c) => c.method) });
      },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.signedThen).toBe(true);
    expect(seen[0]!.methodsThen).not.toContain('eth_sendUserOperation');
    expect(seen[0]!.op).toEqual(userOp);
    expect(seen[0]!.hash).toBe(toHex(getUserOpHash(userOp, ENTRYPOINT_V07, 11155111n)));
    expect(calls.filter((c) => c.method === 'eth_sendUserOperation')).toHaveLength(1);
  });

  it('a throwing hook stops the send before the bundler; a failed signature never reaches it', async () => {
    const { calls, node, bundler } = makeTransports({ deployed: true, sponsored: false });
    const client = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler, node, spec });
    await expect(
      client.sendCalls(ownerAccount(), [], FEES, {
        beforeSend: () => {
          throw new Error('could not record');
        },
      }),
    ).rejects.toThrow(/could not record/);
    expect(calls.map((c) => c.method)).not.toContain('eth_sendUserOperation');

    let hookCalls = 0;
    const refusing = new SmartAccountClient({
      chainId: 1n,
      entryPoint: ENTRYPOINT_V07,
      bundler,
      node,
      spec: { ...spec, signUserOpHash: () => Promise.reject(new Error('user cancelled')) },
    });
    await expect(
      refusing.sendCalls(ownerAccount(), [], FEES, { beforeSend: () => void hookCalls++ }),
    ).rejects.toThrow(/user cancelled/);
    expect(hookCalls).toBe(0);
  });

  it('without a hook the requests are exactly as before', async () => {
    const a = makeTransports({ deployed: true, sponsored: false });
    const b = makeTransports({ deployed: true, sponsored: false });
    const make = (t: ReturnType<typeof makeTransports>) =>
      new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t.bundler, node: t.node, spec });
    await make(a).sendCalls(ownerAccount(), [], FEES);
    await make(b).sendCalls(ownerAccount(), [], FEES, { beforeSend: () => undefined });
    expect(b.calls).toEqual(a.calls);
  });
});

describe('a pre-checked estimate stands in for an impossible send-time estimate (pass p27-emu2 finding 1)', () => {
  const REAL = { callGasLimit: '0x111', verificationGasLimit: '0x222', preVerificationGas: '0x333' };
  const ZERO = { callGasLimit: '0xcb36', verificationGasLimit: '0x0', preVerificationGas: '0xdae9' };
  const TO = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const CALLS: Call[] = [{ to: TO, value: 1n, data: new Uint8Array(0) }];
  const NO_WAIT = { attempts: 3, delayMs: 0 };
  const NOW = 1_800_000_000_000;

  /** Answers the first estimate with `first`, every later one with `rest`; counts estimates and sends. */
  function burstBundler(first: Record<string, string>, rest: Record<string, string> | Error) {
    let estimates = 0;
    let sends = 0;
    const seen: unknown[] = [];
    const bundler: JsonRpcTransport = async (method, params) => {
      if (method === 'eth_estimateUserOperationGas') {
        seen.push(params[0]);
        estimates++;
        if (estimates === 1) return first;
        if (rest instanceof Error) throw rest;
        return rest;
      }
      if (method === 'eth_sendUserOperation') {
        sends++;
        return '0xuserophash';
      }
      throw new Error(`unexpected bundler method ${method}`);
    };
    return { bundler, seen, counts: () => ({ estimates, sends }) };
  }

  /** The stub operation sendCalls builds for CALLS on the deployed fake account (nonce 5). */
  const stubOp = (over: Partial<UserOperation> = {}): UserOperation => ({
    sender: ACCOUNT_ADDRESS,
    nonce: 5n,
    callData: spec.encodeCalls(CALLS),
    callGasLimit: 0n,
    verificationGasLimit: 0n,
    preVerificationGas: 0n,
    maxFeePerGas: FEES.maxFeePerGas,
    maxPriorityFeePerGas: FEES.maxPriorityFeePerGas,
    signature: spec.stubSignature(),
    ...over,
  });

  /** The pre-prompt step: one checked estimate of the stub op through the same bundler. */
  async function prePrompt(bundler: JsonRpcTransport, op = stubOp(), at = NOW): Promise<PreCheckedGasEstimate> {
    const estimate = await new BundlerClient(bundler, ENTRYPOINT_V07).estimateUserOperationGasChecked(op, { attempts: 1, delayMs: 0 });
    return { op, estimate, checkedAtMs: at, chainId: 1n, entryPoint: ENTRYPOINT_V07 };
  }

  function client(bundler: JsonRpcTransport, over: Record<string, unknown> = {}) {
    let signed = 0;
    const counted: SmartAccountSpec = {
      ...spec,
      signUserOpHash: (owner, hash) => {
        signed++;
        return spec.signUserOpHash(owner, hash);
      },
    };
    const c = new SmartAccountClient({
      chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler, node: makeTransports({ deployed: true, sponsored: false }).node,
      spec: counted, estimateRetries: NO_WAIT, ...over,
    });
    return { client: c, signed: () => signed };
  }

  it('the age bound is 90 seconds', () => {
    expect(PRE_CHECKED_ESTIMATE_MAX_AGE_MS).toBe(90_000);
  });

  it('good once, zeros forever after: the send succeeds with the pre-checked limits, asking the bundler once', async () => {
    const b = burstBundler(REAL, ZERO);
    const pre = await prePrompt(b.bundler);
    const { client: c, signed } = client(b.bundler);
    const seenBySign: UserOperation[] = [];
    const { userOp, gasEstimateSource } = await c.sendCalls(ownerAccount(), CALLS, FEES, {
      preCheckedEstimate: pre,
      nowMs: () => NOW + 15_000,
      beforeSign: (op) => void seenBySign.push(op),
    });
    // Pass p28-emu2: the result says the pre-checked estimate stood in.
    expect(gasEstimateSource).toBe('pre-checked');
    // 1 pre-prompt estimate + exactly 1 send-time estimate (no retries), 1 send.
    expect(b.counts()).toEqual({ estimates: 2, sends: 1 });
    expect(signed()).toBe(1);
    expect(userOp.callGasLimit).toBe(0x111n);
    expect(userOp.verificationGasLimit).toBe(0x222n);
    expect(userOp.preVerificationGas).toBe(0x333n);
    expect(userOp.maxFeePerGas).toBe(FEES.maxFeePerGas);
    expect(userOp.maxPriorityFeePerGas).toBe(FEES.maxPriorityFeePerGas);
    expect(seenBySign[0]!.callGasLimit).toBe(0x111n);
    // The send-time request was the same operation the pre-prompt estimate saw.
    expect(b.seen[1]).toEqual(b.seen[0]);
  });

  it('beforeSign still decides: a worst case above the displayed fee is refused, nothing signed or sent', async () => {
    const b = burstBundler(REAL, ZERO);
    const pre = await prePrompt(b.bundler);
    const { client: c, signed } = client(b.bundler);
    const displayed = requiredPrefund({ ...stubOp(), callGasLimit: 0x111n, verificationGasLimit: 0x222n, preVerificationGas: 0x333n }) - 1n;
    const err = await c
      .sendCalls(ownerAccount(), CALLS, FEES, {
        preCheckedEstimate: pre,
        nowMs: () => NOW,
        beforeSign: (op) => {
          if (requiredPrefund(op) > displayed) throw new Error('above the displayed fee');
        },
      })
      .catch((e) => e);
    expect(err.message).toBe('above the displayed fee');
    expect(signed()).toBe(0);
    expect(b.counts().sends).toBe(0);
  });

  it('the final impossible-limit check still applies to the pre-checked limits', async () => {
    const b = burstBundler({ ...REAL, verificationGasLimit: '0x1' }, ZERO);
    const pre = await prePrompt(b.bundler);
    const { client: c, signed } = client(b.bundler, { gasPaddingPct: { verification: 50 } });
    const err = await c.sendCalls(ownerAccount(), CALLS, FEES, { preCheckedEstimate: pre, nowMs: () => NOW }).catch((e) => e);
    expect(err).toBeInstanceOf(ImpossibleGasEstimateError);
    expect(err.source).toBe('operation');
    expect(signed()).toBe(0);
    expect(b.counts().sends).toBe(0);
  });

  it('a usable send-time answer is preferred to the pre-checked one', async () => {
    const fresh = { callGasLimit: '0x999', verificationGasLimit: '0x888', preVerificationGas: '0x777' };
    const b = burstBundler(REAL, fresh);
    const pre = await prePrompt(b.bundler);
    const { client: c } = client(b.bundler);
    const { userOp, gasEstimateSource } = await c.sendCalls(ownerAccount(), CALLS, FEES, { preCheckedEstimate: pre, nowMs: () => NOW });
    expect(gasEstimateSource).toBe('send-time');
    expect(userOp.callGasLimit).toBe(0x999n);
    expect(userOp.verificationGasLimit).toBe(0x888n);
    expect(b.counts()).toEqual({ estimates: 2, sends: 1 });
  });

  it('a bundler error at send time is thrown, never replaced by the pre-checked estimate', async () => {
    const b = burstBundler(REAL, new Error('RPC error -32500: AA23 reverted (eth_estimateUserOperationGas)'));
    const pre = await prePrompt(b.bundler);
    const { client: c, signed } = client(b.bundler);
    await expect(c.sendCalls(ownerAccount(), CALLS, FEES, { preCheckedEstimate: pre, nowMs: () => NOW })).rejects.toThrow(/AA23 reverted/);
    expect(signed()).toBe(0);
    expect(b.counts()).toEqual({ estimates: 2, sends: 0 });
  });

  const refusedCases: Array<[string, (pre: PreCheckedGasEstimate) => PreCheckedGasEstimate, Record<string, unknown>?]> = [
    ['a changed nonce', (p) => ({ ...p, op: stubOp({ nonce: 6n }) })],
    ['changed callData', (p) => ({ ...p, op: stubOp({ callData: spec.encodeCalls([{ to: TO, value: 2n, data: new Uint8Array(0) }]) }) })],
    ['another deployment state (a factory)', (p) => ({ ...p, op: stubOp({ factory: FACTORY, factoryData: utf8ToBytes('init') }) })],
    ['other fees', (p) => ({ ...p, op: stubOp({ maxFeePerGas: FEES.maxFeePerGas + 1n }) })],
    ['another sender', (p) => ({ ...p, op: stubOp({ sender: '0x' + '77'.repeat(20) }) })],
    ['another chain', (p) => ({ ...p, chainId: 2n })],
    ['another EntryPoint', (p) => ({ ...p, entryPoint: '0x' + '88'.repeat(20) })],
    ['a stale estimate (one millisecond past the bound)', (p) => ({ ...p, checkedAtMs: NOW - PRE_CHECKED_ESTIMATE_MAX_AGE_MS - 1 })],
    ['an estimate from the future', (p) => ({ ...p, checkedAtMs: NOW + 1 })],
    ['an impossible pre-checked estimate', (p) => ({ ...p, estimate: { ...p.estimate, verificationGasLimit: 0n } })],
  ];
  for (const [what, alter] of refusedCases) {
    it(`no reuse with ${what}: the old retries run and the old refusal stands`, async () => {
      const b = burstBundler(REAL, ZERO);
      const pre = alter(await prePrompt(b.bundler));
      const { client: c, signed } = client(b.bundler);
      const err = await c.sendCalls(ownerAccount(), CALLS, FEES, { preCheckedEstimate: pre, nowMs: () => NOW }).catch((e) => e);
      expect(err).toBeInstanceOf(ImpossibleGasEstimateError);
      expect(err.attempts).toBe(NO_WAIT.attempts);
      expect(b.counts()).toEqual({ estimates: 1 + NO_WAIT.attempts, sends: 0 });
      expect(signed()).toBe(0);
    });
  }

  it('the bound itself is inclusive: exactly 90 s old is still used', async () => {
    const b = burstBundler(REAL, ZERO);
    const pre = await prePrompt(b.bundler, stubOp(), NOW - PRE_CHECKED_ESTIMATE_MAX_AGE_MS);
    const { client: c } = client(b.bundler);
    const { userOp, gasEstimateSource } = await c.sendCalls(ownerAccount(), CALLS, FEES, { preCheckedEstimate: pre, nowMs: () => NOW });
    expect(userOp.verificationGasLimit).toBe(0x222n);
    expect(gasEstimateSource).toBe('pre-checked');
  });

  it('never with a paymaster: the client with a paymaster retries and refuses as before', async () => {
    const b = burstBundler({ ...REAL, paymasterVerificationGasLimit: '0x444' }, { ...ZERO, paymasterVerificationGasLimit: '0x0' });
    const pre = await prePrompt(b.bundler);
    const { paymaster } = makeTransports({ deployed: true, sponsored: true });
    const { client: c, signed } = client(b.bundler, { paymaster: { transport: paymaster } });
    const err = await c.sendCalls(ownerAccount(), CALLS, FEES, { preCheckedEstimate: pre, nowMs: () => NOW }).catch((e) => e);
    expect(err).toBeInstanceOf(ImpossibleGasEstimateError);
    expect(err.attempts).toBe(NO_WAIT.attempts);
    expect(signed()).toBe(0);
    expect(preCheckedEstimateMismatch(pre, stubOp(), { chainId: 1n, entryPoint: ENTRYPOINT_V07, nowMs: NOW, clientHasPaymaster: true })).toMatch(/paymaster/);
    expect(preCheckedEstimateMismatch({ ...pre, op: stubOp({ paymaster: '0x' + '66'.repeat(20) }) }, stubOp(), { chainId: 1n, entryPoint: ENTRYPOINT_V07, nowMs: NOW, clientHasPaymaster: false })).toMatch(/paymaster/);
  });

  it('never with an EIP-7702 authorization', () => {
    const auth: NonNullable<UserOperation['eip7702Auth']> = { chainId: 1n, address: '0x' + '99'.repeat(20), nonce: 0n, yParity: 0, r: new Uint8Array(32).fill(1), s: new Uint8Array(32).fill(1) };
    const op = stubOp({ eip7702Auth: auth });
    const pre: PreCheckedGasEstimate = { op, estimate: { callGasLimit: 1n, verificationGasLimit: 1n, preVerificationGas: 1n }, checkedAtMs: NOW, chainId: 1n, entryPoint: ENTRYPOINT_V07 };
    expect(preCheckedEstimateMismatch(pre, op, { chainId: 1n, entryPoint: ENTRYPOINT_V07, nowMs: NOW, clientHasPaymaster: false })).toMatch(/EIP-7702/);
  });

  it('a matching estimate gives null; the EntryPoint is compared without regard to case', () => {
    const pre: PreCheckedGasEstimate = { op: stubOp(), estimate: { callGasLimit: 1n, verificationGasLimit: 1n, preVerificationGas: 1n }, checkedAtMs: NOW, chainId: 1n, entryPoint: ENTRYPOINT_V07.toUpperCase().replace('0X', '0x') };
    expect(preCheckedEstimateMismatch(pre, stubOp(), { chainId: 1n, entryPoint: ENTRYPOINT_V07, nowMs: NOW, clientHasPaymaster: false })).toBeNull();
  });

  it('without the option: the same requests and the same refusal as before', async () => {
    const a = burstBundler(ZERO, ZERO);
    const errA = await client(a.bundler).client.sendCalls(ownerAccount(), CALLS, FEES).catch((e) => e);
    const b = burstBundler(ZERO, ZERO);
    const errB = await client(b.bundler).client.sendCalls(ownerAccount(), CALLS, FEES, { nowMs: () => NOW }).catch((e) => e);
    expect(errA).toBeInstanceOf(ImpossibleGasEstimateError);
    expect(errA.message).toBe(errB.message);
    expect(a.counts()).toEqual({ estimates: NO_WAIT.attempts, sends: 0 });
    expect(b.counts()).toEqual(a.counts());
    expect(b.seen).toEqual(a.seen);
    // And a clean answer gives the same signed operation with or without an unused option.
    const c1 = burstBundler(REAL, REAL);
    const c2 = burstBundler(REAL, REAL);
    const r1 = await client(c1.bundler).client.sendCalls(ownerAccount(), CALLS, FEES);
    const r2 = await client(c2.bundler).client.sendCalls(ownerAccount(), CALLS, FEES, {
      preCheckedEstimate: { op: stubOp({ nonce: 99n }), estimate: { callGasLimit: 7n, verificationGasLimit: 7n, preVerificationGas: 7n }, checkedAtMs: NOW, chainId: 1n, entryPoint: ENTRYPOINT_V07 },
      nowMs: () => NOW,
    });
    expect(r2.userOp).toEqual(r1.userOp);
    // Neither used a pre-checked estimate (pass p28-emu2).
    expect(r1.gasEstimateSource).toBe('send-time');
    expect(r2.gasEstimateSource).toBe('send-time');
  });

  it('pass p28-emu2: the reported source changes nothing sent — the stand-in and a fresh answer with the same numbers give the same signed operation and requests', async () => {
    // The stand-in: good once, zeros after. A fresh send-time answer equal to
    // the pre-checked one: good twice. The operations, the signatures and
    // every request must be identical; only gasEstimateSource differs.
    const standIn = burstBundler(REAL, ZERO);
    const fresh = burstBundler(REAL, REAL);
    const preA = await prePrompt(standIn.bundler);
    const preB = await prePrompt(fresh.bundler);
    const a = await client(standIn.bundler).client.sendCalls(ownerAccount(), CALLS, FEES, { preCheckedEstimate: preA, nowMs: () => NOW });
    const b = await client(fresh.bundler).client.sendCalls(ownerAccount(), CALLS, FEES, { preCheckedEstimate: preB, nowMs: () => NOW });
    expect(a.gasEstimateSource).toBe('pre-checked');
    expect(b.gasEstimateSource).toBe('send-time');
    expect(a.userOp).toEqual(b.userOp);
    expect(a.userOpHash).toBe(b.userOpHash);
    expect(standIn.seen).toEqual(fresh.seen);
    expect(standIn.counts()).toEqual(fresh.counts());
    // Exactly the two values, nothing else.
    expect(['send-time', 'pre-checked']).toContain(a.gasEstimateSource);
  });
});

describe('estimateBeforeSigning: the estimate sendCalls would ask for, signing nothing (phase 28 item 1)', () => {
  const REAL = { callGasLimit: '0x111', verificationGasLimit: '0x222', preVerificationGas: '0x333' };
  const ZERO = { callGasLimit: '0xcb36', verificationGasLimit: '0x0', preVerificationGas: '0xdae9' };
  const TO = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const CALLS: Call[] = [{ to: TO, value: 1n, data: new Uint8Array(0) }];
  const NO_WAIT = { attempts: 3, delayMs: 0 };
  const NOW = 1_800_000_000_000;

  function recording(answers: Array<Record<string, string>>, deployed = true) {
    const { node, paymaster, calls } = makeTransports({ deployed, sponsored: false });
    const seen: unknown[] = [];
    let sends = 0;
    const bundler: JsonRpcTransport = async (method, params) => {
      calls.push({ method, params });
      if (method === 'eth_estimateUserOperationGas') {
        seen.push(params[0]);
        return answers[Math.min(seen.length - 1, answers.length - 1)];
      }
      if (method === 'eth_sendUserOperation') {
        sends++;
        return '0xuserophash';
      }
      throw new Error(`unexpected bundler method ${method}`);
    };
    return { node, paymaster, bundler, calls, seen, sends: () => sends };
  }

  function signCounting() {
    let signed = 0;
    const counted: SmartAccountSpec = {
      ...spec,
      signUserOpHash: (owner, hash) => {
        signed++;
        return spec.signUserOpHash(owner, hash);
      },
    };
    return { spec: counted, signed: () => signed };
  }

  it('asks the bundler for exactly the stub operation sendCalls asks for, with an address-only owner, and signs and sends nothing', async () => {
    const a = recording([REAL]);
    const sa = signCounting();
    const c = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: a.bundler, node: a.node, spec: sa.spec, estimateRetries: NO_WAIT });
    const pre = await c.estimateBeforeSigning(addressOnlyOwner(ownerAccount().address, 1n), CALLS, FEES, { nowMs: () => NOW });
    expect(sa.signed()).toBe(0);
    expect(a.sends()).toBe(0);
    expect(pre.checkedAtMs).toBe(NOW);
    expect(pre.chainId).toBe(1n);
    expect(pre.entryPoint).toBe(ENTRYPOINT_V07);
    expect(pre.estimate.verificationGasLimit).toBe(0x222n);
    const b = recording([REAL]);
    const sb = signCounting();
    const c2 = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: b.bundler, node: b.node, spec: sb.spec, estimateRetries: NO_WAIT });
    await c2.sendCalls(ownerAccount(), CALLS, FEES);
    // The same estimate request, and the same node requests in the same order before it.
    expect(a.seen).toEqual([b.seen[0]]);
    const until = (cs: RecordedCall[]) => cs.slice(0, cs.findIndex((x) => x.method === 'eth_estimateUserOperationGas') + 1);
    expect(until(a.calls)).toEqual(until(b.calls));
    expect(preCheckedEstimateMismatch(pre, pre.op, { chainId: 1n, entryPoint: ENTRYPOINT_V07, nowMs: NOW, clientHasPaymaster: false })).toBeNull();
  });

  it('an undeployed account: the factory arguments are in the estimated operation, as in sendCalls', async () => {
    const a = recording([REAL], false);
    const c = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: a.bundler, node: a.node, spec, estimateRetries: NO_WAIT });
    const pre = await c.estimateBeforeSigning(addressOnlyOwner(ownerAccount().address, 1n), CALLS, FEES);
    expect(pre.op.factory).toBe(FACTORY);
    expect(toHex(pre.op.factoryData!)).toBe(toHex(utf8ToBytes('init')));
  });

  it('an impossible answer is asked for again under the client\'s policy and then thrown, before anything is signed', async () => {
    const a = recording([ZERO]);
    const sa = signCounting();
    const c = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: a.bundler, node: a.node, spec: sa.spec, estimateRetries: NO_WAIT });
    const err = await c.estimateBeforeSigning(addressOnlyOwner(ownerAccount().address, 1n), CALLS, FEES).catch((e) => e);
    expect(err).toBeInstanceOf(ImpossibleGasEstimateError);
    expect(err.attempts).toBe(NO_WAIT.attempts);
    expect(a.seen.length).toBe(NO_WAIT.attempts);
    expect(sa.signed()).toBe(0);
    expect(a.sends()).toBe(0);
  });

  it('with a paymaster: the stub data is asked for and carried, the final data is not', async () => {
    const a = recording([{ ...REAL, paymasterVerificationGasLimit: '0x444' }]);
    const c = new SmartAccountClient({
      chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: a.bundler, node: a.node, spec, estimateRetries: NO_WAIT,
      paymaster: { transport: a.paymaster },
    });
    const pre = await c.estimateBeforeSigning(addressOnlyOwner(ownerAccount().address, 1n), CALLS, FEES);
    expect(a.calls.map((x) => x.method)).toContain('pm_getPaymasterStubData');
    expect(a.calls.map((x) => x.method)).not.toContain('pm_getPaymasterData');
    expect(pre.op.paymaster).toBe('0x' + '66'.repeat(20));
    // …and such an estimate never stands in at send time.
    expect(preCheckedEstimateMismatch(pre, pre.op, { chainId: 1n, entryPoint: ENTRYPOINT_V07, nowMs: pre.checkedAtMs, clientHasPaymaster: true })).toMatch(/paymaster/);
  });

  it('refuses an EIP-7702 spec before any request', async () => {
    const a = recording([REAL]);
    let authorizations = 0;
    const s7702: SmartAccountSpec = {
      ...spec,
      getEip7702Authorization: async () => {
        authorizations++;
        return undefined;
      },
    };
    const c = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: a.bundler, node: a.node, spec: s7702, estimateRetries: NO_WAIT });
    const err = await c.estimateBeforeSigning(addressOnlyOwner(ownerAccount().address, 1n), CALLS, FEES).catch((e) => e);
    expect(err?.message).toBe(ESTIMATE_BEFORE_SIGNING_7702_REFUSAL);
    expect(authorizations).toBe(0);
    expect(a.calls).toEqual([]);
  });

  it('its estimate stands in at send time for a zero burst that starts after it (good once, zeros after)', async () => {
    const a = recording([REAL, ZERO]);
    const sa = signCounting();
    const c = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: a.bundler, node: a.node, spec: sa.spec, estimateRetries: NO_WAIT });
    const pre = await c.estimateBeforeSigning(addressOnlyOwner(ownerAccount().address, 1n), CALLS, FEES, { nowMs: () => NOW });
    const { userOp, gasEstimateSource } = await c.sendCalls(ownerAccount(), CALLS, FEES, { preCheckedEstimate: pre, nowMs: () => NOW + 10_000 });
    expect(gasEstimateSource).toBe('pre-checked');
    expect(a.seen.length).toBe(2);
    expect(a.sends()).toBe(1);
    expect(sa.signed()).toBe(1);
    expect(userOp.verificationGasLimit).toBe(0x222n);
  });
});

describe('signedGasLimits and gasLimitsForEstimate: the one place an estimate becomes signed limits (phase 29 item 1 (a))', () => {
  const balanceOfSelector = toHex(keccak_256(utf8ToBytes('balanceOf(address)')).slice(0, 4));
  const getNonceSelector = toHex(keccak_256(utf8ToBytes('getNonce(address,uint192)')).slice(0, 4));
  const PAYMASTER = '0x' + '66'.repeat(20);

  /**
   * The arithmetic buildUnsignedOperation ran inline before phase 29 item 1
   * (a), copied verbatim from the previous revision (pad each limit, then the
   * top-up headroom on the padded limits when there is no paymaster client, a
   * non-zero headroom and a readable deposit). The extraction must give the
   * same operation for every input.
   */
  function legacyLimits(
    stub: UserOperation,
    gas: GasEstimate,
    config: { gasPaddingPct?: GasPaddingPct; depositTopUpVerificationGas?: bigint },
    hasPaymasterClient: boolean,
    deposit: bigint | null,
  ): UserOperation {
    const pad = (value: bigint, pct: number | undefined): bigint =>
      pct === undefined || pct === 100 ? value : (value * BigInt(pct)) / 100n;
    const padding = config.gasPaddingPct;
    let op: UserOperation = {
      ...stub,
      callGasLimit: pad(gas.callGasLimit, padding?.call),
      verificationGasLimit: pad(gas.verificationGasLimit, padding?.verification),
      preVerificationGas: pad(gas.preVerificationGas, padding?.preVerification),
      ...(gas.paymasterVerificationGasLimit !== undefined
        ? { paymasterVerificationGasLimit: pad(gas.paymasterVerificationGasLimit, padding?.verification) }
        : {}),
    };
    const topUpHeadroom = config.depositTopUpVerificationGas ?? 0n;
    if (!hasPaymasterClient && topUpHeadroom > 0n && deposit !== null) {
      op = { ...op, verificationGasLimit: withDepositTopUpHeadroom(op, deposit, topUpHeadroom) };
    }
    return op;
  }

  /** Transports with a chosen estimate and deposit (null = the balanceOf read fails). */
  function transports(estimate: Record<string, string>, deposit: bigint | null, sponsored = false) {
    const t = makeTransports({ deployed: true, sponsored });
    const reads: string[] = [];
    const node: JsonRpcTransport = async (method, params) => {
      if (method === 'eth_call') {
        const data = (params[0] as { data: string }).data;
        reads.push(data.slice(0, 10));
        if (data.startsWith(balanceOfSelector)) {
          if (deposit === null) throw new Error('node refused');
          return '0x' + deposit.toString(16);
        }
        if (data.startsWith(getNonceSelector)) return '0x05';
      }
      return t.node(method, params);
    };
    const bundler: JsonRpcTransport = async (method, params) => {
      if (method === 'eth_estimateUserOperationGas') return estimate;
      return t.bundler(method, params);
    };
    return { ...t, node, bundler, reads };
  }

  const ESTIMATE = { callGasLimit: '0x186a0', verificationGasLimit: '0x1d4c0', preVerificationGas: '0xc351' };
  const GAS: GasEstimate = { callGasLimit: 0x186a0n, verificationGasLimit: 0x1d4c0n, preVerificationGas: 0xc351n };
  const PADDINGS: (GasPaddingPct | undefined)[] = [
    undefined,
    { verification: 110, preVerification: 115 },
    { call: 120, verification: 100, preVerification: 133 },
    { verification: 200 },
  ];
  // With FEES (max fee 100 wei per gas) the unpadded prefund is (100,000 + 120,000 + 50,001) × 100.
  const DEPOSITS: (bigint | null)[] = [null, 0n, 27_000_099n, 27_000_100n, 10n ** 18n];

  it('buildUnsignedOperation signs, byte for byte, what the previous inline arithmetic produced (padding × deposit × headroom)', async () => {
    let cases = 0;
    for (const gasPaddingPct of PADDINGS) {
      for (const deposit of DEPOSITS) {
        for (const headroom of [0n, 40_000n]) {
          const t = transports(ESTIMATE, deposit);
          const seen: { op?: UserOperation } = {};
          const client = new SmartAccountClient({
            chainId: 1n,
            entryPoint: ENTRYPOINT_V07,
            bundler: t.bundler,
            node: t.node,
            spec,
            ...(gasPaddingPct ? { gasPaddingPct } : {}),
            ...(headroom > 0n ? { depositTopUpVerificationGas: headroom } : {}),
          });
          const { userOp } = await client.sendCalls(ownerAccount(), [], FEES, {
            beforeSign: (op) => {
              seen.op = op;
            },
          });
          const stub: UserOperation = { ...seen.op!, callGasLimit: 0n, verificationGasLimit: 0n, preVerificationGas: 0n };
          const legacy = legacyLimits(stub, GAS, { ...(gasPaddingPct ? { gasPaddingPct } : {}), depositTopUpVerificationGas: headroom }, false, deposit);
          expect(seen.op).toEqual(legacy);
          expect(getUserOpHash(userOp, ENTRYPOINT_V07, 1n)).toEqual(getUserOpHash(legacy, ENTRYPOINT_V07, 1n));
          // The deposit is read only with a non-zero headroom, after the nonce, exactly as before.
          expect(t.reads).toEqual(headroom > 0n ? [getNonceSelector, balanceOfSelector] : [getNonceSelector]);
          cases++;
        }
      }
    }
    expect(cases).toBe(PADDINGS.length * DEPOSITS.length * 2);
  });

  it('with a paymaster client: the same limits as before, and the deposit is never read', async () => {
    for (const gasPaddingPct of PADDINGS) {
      const t = transports({ ...ESTIMATE, paymasterVerificationGasLimit: '0x7531' }, 0n, true);
      const seen: { op?: UserOperation } = {};
      const client = new SmartAccountClient({
        chainId: 1n,
        entryPoint: ENTRYPOINT_V07,
        bundler: t.bundler,
        node: t.node,
        paymaster: { transport: t.paymaster },
        spec,
        ...(gasPaddingPct ? { gasPaddingPct } : {}),
        depositTopUpVerificationGas: 40_000n,
      });
      await client.sendCalls(ownerAccount(), [], FEES, {
        beforeSign: (op) => {
          seen.op = op;
        },
      });
      const padded = legacyLimits(
        { ...seen.op!, callGasLimit: 0n, verificationGasLimit: 0n, preVerificationGas: 0n },
        { ...GAS, paymasterVerificationGasLimit: 0x7531n },
        { ...(gasPaddingPct ? { gasPaddingPct } : {}), depositTopUpVerificationGas: 40_000n },
        true,
        0n,
      );
      expect(seen.op!.callGasLimit).toBe(padded.callGasLimit);
      expect(seen.op!.verificationGasLimit).toBe(padded.verificationGasLimit);
      expect(seen.op!.preVerificationGas).toBe(padded.preVerificationGas);
      expect(seen.op!.paymasterVerificationGasLimit).toBe(padded.paymasterVerificationGasLimit);
      expect(t.reads).toEqual([getNonceSelector]);
    }
  });

  function stub(overrides: Partial<UserOperation> = {}): UserOperation {
    return {
      sender: ACCOUNT_ADDRESS,
      nonce: 5n,
      callData: new Uint8Array([1, 2]),
      callGasLimit: 0n,
      verificationGasLimit: 0n,
      preVerificationGas: 0n,
      maxFeePerGas: 100n,
      maxPriorityFeePerGas: 2n,
      signature: new Uint8Array(65).fill(1),
      ...overrides,
    };
  }

  it('pads each limit by its own percentage, rounding down, and keeps every other field', () => {
    const op = signedGasLimits(stub(), { callGasLimit: 1_001n, verificationGasLimit: 1_001n, preVerificationGas: 1_001n }, {
      gasPaddingPct: { call: 150, verification: 110, preVerification: 115 },
      deposit: null,
    });
    // 1,001 × 150 / 100 = 1,501.5 → 1,501; × 110 / 100 = 1,101.1 → 1,101; × 115 / 100 = 1,151.15 → 1,151.
    expect([op.callGasLimit, op.verificationGasLimit, op.preVerificationGas]).toEqual([1_501n, 1_101n, 1_151n]);
    expect(op.nonce).toBe(5n);
    expect(op.callData).toEqual(new Uint8Array([1, 2]));
    expect(op.paymasterVerificationGasLimit).toBeUndefined();
    // 100 (or no entry) leaves the estimate as it is.
    const plain = signedGasLimits(stub(), GAS, { gasPaddingPct: { call: 100 }, deposit: null });
    expect([plain.callGasLimit, plain.verificationGasLimit, plain.preVerificationGas]).toEqual([GAS.callGasLimit, GAS.verificationGasLimit, GAS.preVerificationGas]);
  });

  it('pads paymasterVerificationGasLimit by the verification percentage only when the estimate has one', () => {
    const op = signedGasLimits(stub({ paymaster: PAYMASTER }), { ...GAS, paymasterVerificationGasLimit: 30_001n }, {
      gasPaddingPct: { verification: 110 },
      deposit: null,
    });
    expect(op.paymasterVerificationGasLimit).toBe(33_001n);
  });

  it('adds the headroom only when the deposit is read, below the PADDED prefund, with no paymaster and a non-zero headroom', () => {
    const padding: GasPaddingPct = { verification: 110, preVerification: 115 };
    // Padded: call 100,000, verification 132,000, pre 57,501 → 289,501 gas × 100 = 28,950,100 wei.
    const paddedPrefund = 28_950_100n;
    const unpaddedPrefund = 27_000_100n;
    const at = (deposit: bigint | null, headroom: bigint, extra: Partial<UserOperation> = {}) =>
      signedGasLimits(stub(extra), GAS, { gasPaddingPct: padding, depositTopUpVerificationGas: headroom, deposit }).verificationGasLimit;
    expect(at(0n, 40_000n)).toBe(132_000n + 40_000n);
    // Between the unpadded and the padded prefund: decided on the padded one, so the headroom is added.
    expect(at(unpaddedPrefund, 40_000n)).toBe(172_000n);
    expect(at(paddedPrefund - 1n, 40_000n)).toBe(172_000n);
    // Equal to the padded prefund: missingAccountFunds would be 0, no top-up.
    expect(at(paddedPrefund, 40_000n)).toBe(132_000n);
    expect(at(null, 40_000n)).toBe(132_000n);
    expect(at(0n, 0n)).toBe(132_000n);
    expect(at(0n, 40_000n, { paymaster: PAYMASTER })).toBe(132_000n);
    expect(requiredPrefund(signedGasLimits(stub(), GAS, { gasPaddingPct: padding, deposit: null }))).toBe(paddedPrefund);
  });

  it('gasLimitsForEstimate gives exactly the operation beforeSign receives for the same estimate, reading the deposit as the client does', async () => {
    for (const deposit of [0n, 28_950_100n, null]) {
      const t = transports(ESTIMATE, deposit);
      const client = new SmartAccountClient({
        chainId: 1n,
        entryPoint: ENTRYPOINT_V07,
        bundler: t.bundler,
        node: t.node,
        spec,
        gasPaddingPct: { verification: 110, preVerification: 115 },
        depositTopUpVerificationGas: 40_000n,
      });
      expect(client.gasPaddingPct).toEqual({ verification: 110, preVerification: 115 });
      const seen: { op?: UserOperation } = {};
      await client.sendCalls(ownerAccount(), [], FEES, {
        beforeSign: (op) => {
          seen.op = op;
        },
      });
      const stubOp: UserOperation = { ...seen.op!, callGasLimit: 0n, verificationGasLimit: 0n, preVerificationGas: 0n };
      t.reads.length = 0;
      const predicted = await client.gasLimitsForEstimate(stubOp, GAS);
      expect(predicted).toEqual(seen.op);
      expect(t.reads).toEqual([balanceOfSelector]);
    }
    // No headroom configured: no deposit read at all, padding only.
    const t = transports(ESTIMATE, 0n);
    const plain = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t.bundler, node: t.node, spec });
    expect(plain.gasPaddingPct).toBeUndefined();
    const op = await plain.gasLimitsForEstimate(stub(), GAS);
    expect(op.verificationGasLimit).toBe(GAS.verificationGasLimit);
    expect(t.reads).toEqual([]);
  });
});

describe('root lanes: a nonce-key option for an owner operation (phase 29 item 2, slice p29-H)', () => {
  const balanceOfSelector = toHex(keccak_256(utf8ToBytes('balanceOf(address)')).slice(0, 4));
  const getNonceSelector = toHex(keccak_256(utf8ToBytes('getNonce(address,uint192)')).slice(0, 4));
  const iface = new Interface(['function getNonce(address sender, uint192 key)']);
  const TO = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const CALLS: Call[] = [{ to: TO, value: 1n, data: new Uint8Array(0) }];
  // The estimate makeTransports answers: call 0x111, verification 0x222, pre 0x333.
  const ESTIMATED_TOTAL = 0x111n + 0x222n + 0x333n;

  /**
   * A node that answers EntryPoint.getNonce(sender, key) for the key asked
   * (`key << 64 | sequence`, sequence 9 + key), the deposit from `deposit`
   * and eth_getCode from `code`; every request is recorded.
   */
  function laneTransports(options: { code?: string; deposit?: bigint } = {}) {
    const t = makeTransports({ deployed: true, sponsored: false });
    const reads: string[] = [];
    const node: JsonRpcTransport = async (method, params) => {
      t.calls.push({ method, params });
      if (method === 'eth_getCode') return options.code ?? '0x6001';
      if (method === 'eth_call') {
        const data = (params[0] as { data: string }).data;
        reads.push(data);
        if (data.startsWith(balanceOfSelector)) return '0x' + (options.deposit ?? 0n).toString(16);
        if (data.startsWith(getNonceSelector)) {
          const key = BigInt('0x' + data.slice(-64));
          return '0x' + ((key << 64n) | (9n + key)).toString(16).padStart(64, '0');
        }
      }
      throw new Error(`unexpected node request ${method}`);
    };
    return { ...t, node, reads };
  }

  function signCounting(base: SmartAccountSpec = spec) {
    let signed = 0;
    const counted: SmartAccountSpec = {
      ...base,
      signUserOpHash: (owner, hash, context) => {
        signed++;
        return base.signUserOpHash(owner, hash, context);
      },
    };
    return { spec: counted, signed: () => signed };
  }

  it('rootLaneNonceKey: the keys 0 to 3 only, as a number or a bigint', () => {
    expect(ROOT_LANE_COUNT).toBe(4);
    expect([0, 1, 2, 3].map((n) => rootLaneNonceKey(n))).toEqual([0n, 1n, 2n, 3n]);
    expect(rootLaneNonceKey(3n)).toBe(3n);
    for (const bad of [-1, 4, 1.5, Number.NaN, Number.POSITIVE_INFINITY, -1n, 4n, 1n << 64n]) {
      expect(() => rootLaneNonceKey(bad as number | bigint)).toThrow(ROOT_LANE_RANGE_REFUSAL);
    }
    expect(() => rootLaneNonceKey('1' as unknown as number)).toThrow(ROOT_LANE_RANGE_REFUSAL);
  });

  it('signs on the lane\'s own nonce: getNonce is asked for that key, and the signed and sent operation carries key << 64 | sequence', async () => {
    const t = laneTransports();
    const sa = signCounting();
    const client = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t.bundler, node: t.node, spec: sa.spec });
    const owner = ownerAccount();
    const { userOp } = await client.sendCalls(owner, CALLS, FEES, { rootLane: { nonceKey: 2n } });
    expect(userOp.nonce).toBe((2n << 64n) | 11n);
    expect(t.reads.filter((d) => d.startsWith(getNonceSelector))).toEqual([iface.encodeFunctionData('getNonce', [ACCOUNT_ADDRESS, 2n])]);
    const estimated = t.calls.find((c) => c.method === 'eth_estimateUserOperationGas')!.params[0] as { nonce: string };
    const sent = t.calls.find((c) => c.method === 'eth_sendUserOperation')!.params[0] as { nonce: string };
    // The bundler estimates the operation with the lane's nonce, not lane 0's.
    expect(BigInt(estimated.nonce)).toBe((2n << 64n) | 11n);
    expect(BigInt(sent.nonce)).toBe((2n << 64n) | 11n);
    expect(sa.signed()).toBe(1);
    expect(recoverAddress(hashMessage(getUserOpHash(userOp, ENTRYPOINT_V07, 1n)), toHex(userOp.signature))).toBe(owner.address);
    expect(await client.getNonce(owner, { rootLane: 3n })).toBe((3n << 64n) | 12n);
  });

  it('lane 0 given explicitly: the same requests in the same order and the same operation as without the option', async () => {
    const a = laneTransports({ deposit: 10n ** 18n });
    const b = laneTransports({ deposit: 10n ** 18n });
    const withLane = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: a.bundler, node: a.node, spec, depositTopUpVerificationGas: 40_000n });
    const without = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: b.bundler, node: b.node, spec, depositTopUpVerificationGas: 40_000n });
    const seenA: UserOperation[] = [];
    const seenB: UserOperation[] = [];
    await withLane.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey: 0n }, beforeSign: (op) => void seenA.push(op) });
    await without.sendCalls(ownerAccount(), CALLS, FEES, { beforeSign: (op) => void seenB.push(op) });
    expect(seenA).toEqual(seenB);
    expect(a.calls.map((c) => c.method)).toEqual(b.calls.map((c) => c.method));
    expect(a.reads).toEqual(b.reads);
    // The deposit covers the prefund: no headroom on lane 0.
    expect(seenA[0]!.verificationGasLimit).toBe(0x222n);
  });

  it('is refused, before any request and with nothing signed, for a spec with its own nonce key (a passkey, a session)', async () => {
    const t = laneTransports();
    const sa = signCounting({ ...spec, getNonceKey: () => 0x1234n << 160n });
    const client = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t.bundler, node: t.node, spec: sa.spec });
    for (const nonceKey of [0n, 1n]) {
      await expect(client.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey } })).rejects.toThrow(ROOT_LANE_OWN_KEY_REFUSAL);
      await expect(client.estimateBeforeSigning(addressOnlyOwner(ownerAccount().address, 1n), CALLS, FEES, { rootLane: { nonceKey } })).rejects.toThrow(ROOT_LANE_OWN_KEY_REFUSAL);
      await expect(client.getNonce(ownerAccount(), { rootLane: nonceKey })).rejects.toThrow(ROOT_LANE_OWN_KEY_REFUSAL);
    }
    expect(t.calls).toEqual([]);
    expect(sa.signed()).toBe(0);
  });

  it('is refused, before any request, for a key outside 0 to 3', async () => {
    const t = laneTransports();
    const sa = signCounting();
    const client = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t.bundler, node: t.node, spec: sa.spec });
    for (const nonceKey of [4n, -1n, 1n << 160n]) {
      await expect(client.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey } })).rejects.toThrow(ROOT_LANE_RANGE_REFUSAL);
      await expect(client.estimateBeforeSigning(addressOnlyOwner(ownerAccount().address, 1n), CALLS, FEES, { rootLane: { nonceKey } })).rejects.toThrow(ROOT_LANE_RANGE_REFUSAL);
      await expect(client.getNonce(ownerAccount(), { rootLane: nonceKey })).rejects.toThrow(ROOT_LANE_RANGE_REFUSAL);
    }
    expect(t.calls).toEqual([]);
    expect(sa.signed()).toBe(0);
  });

  it('above lane 0, an account without code is refused before its factory arguments are built, estimated or signed; lane 0 still deploys it', async () => {
    const t = laneTransports({ code: '0x' });
    let factoryAsked = 0;
    const sa = signCounting({ ...spec, getFactoryArgs: async (owner) => { factoryAsked++; return spec.getFactoryArgs(owner); } });
    const client = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t.bundler, node: t.node, spec: sa.spec });
    await expect(client.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey: 1n } })).rejects.toThrow(ROOT_LANE_DEPLOYMENT_REFUSAL);
    expect(t.calls.map((c) => c.method)).toEqual(['eth_getCode']);
    expect(factoryAsked).toBe(0);
    expect(sa.signed()).toBe(0);
    const { userOp } = await client.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey: 0n } });
    expect(userOp.factory).toBe(FACTORY);
  });

  it('above lane 0, an EIP-7702 EOA that is not delegated yet is refused before the spec is asked for (and would sign) an authorization', async () => {
    const t = laneTransports({ code: '0x' });
    let asked = 0;
    const s7702: SmartAccountSpec = { ...spec, getEip7702Authorization: async () => { asked++; return undefined; } };
    const client = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t.bundler, node: t.node, spec: s7702 });
    await expect(client.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey: 1n } })).rejects.toThrow(ROOT_LANE_DEPLOYMENT_REFUSAL);
    expect(asked).toBe(0);
    // An already delegated EOA (its code is the delegation indicator) is sent on the lane.
    const d = laneTransports({ code: '0xef0100' + '12'.repeat(20) });
    const delegated = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: d.bundler, node: d.node, spec: s7702 });
    const { userOp } = await delegated.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey: 1n } });
    expect(userOp.nonce).toBe((1n << 64n) | 10n);
    expect(userOp.eip7702Auth).toBeUndefined();
    // A spec that would still attach an authorization above lane 0 is refused after it answered, before anything is estimated.
    const e = laneTransports({ code: '0xef0100' + '12'.repeat(20) });
    const stillAuth: SmartAccountSpec = {
      ...spec,
      getEip7702Authorization: async () => ({ chainId: 1n, address: '0x' + '12'.repeat(20), nonce: 0n, yParity: 1, r: new Uint8Array(32), s: new Uint8Array(32) }),
    };
    const c3 = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: e.bundler, node: e.node, spec: stillAuth });
    await expect(c3.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey: 2n } })).rejects.toThrow(ROOT_LANE_DEPLOYMENT_REFUSAL);
    expect(e.calls.map((c) => c.method)).not.toContain('eth_estimateUserOperationGas');
  });

  it('above lane 0 the deposit counts as zero: the top-up headroom is added although the deposit covers the prefund, and the deposit is not read', async () => {
    const covering = ESTIMATED_TOTAL * FEES.maxFeePerGas * 10n;
    const t = laneTransports({ deposit: covering });
    const client = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t.bundler, node: t.node, spec, depositTopUpVerificationGas: 40_000n });
    const { userOp } = await client.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey: 1n } });
    expect(userOp.verificationGasLimit).toBe(0x222n + 40_000n);
    expect(t.reads.some((d) => d.startsWith(balanceOfSelector))).toBe(false);
    // depositAsZero: false cannot turn it off above lane 0.
    const t2 = laneTransports({ deposit: covering });
    const c2 = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t2.bundler, node: t2.node, spec, depositTopUpVerificationGas: 40_000n });
    expect((await c2.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey: 3n, depositAsZero: false } })).userOp.verificationGasLimit).toBe(0x222n + 40_000n);
    // On lane 0 it is the caller's choice: asked for, the headroom is added without reading the deposit.
    const t3 = laneTransports({ deposit: covering });
    const c3 = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t3.bundler, node: t3.node, spec, depositTopUpVerificationGas: 40_000n });
    expect((await c3.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey: 0n, depositAsZero: true } })).userOp.verificationGasLimit).toBe(0x222n + 40_000n);
    expect(t3.reads.some((d) => d.startsWith(balanceOfSelector))).toBe(false);
    // No headroom configured: nothing is added on any lane.
    const t4 = laneTransports({ deposit: 0n });
    const c4 = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t4.bundler, node: t4.node, spec });
    expect((await c4.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey: 2n } })).userOp.verificationGasLimit).toBe(0x222n);
  });

  it('gasLimitsForEstimate with depositAsZero gives exactly what sendCalls signs on a lane above 0', async () => {
    const t = laneTransports({ deposit: 10n ** 18n });
    const client = new SmartAccountClient({
      chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t.bundler, node: t.node, spec,
      gasPaddingPct: { verification: 110, preVerification: 115 }, depositTopUpVerificationGas: 40_000n,
    });
    const seen: UserOperation[] = [];
    await client.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey: 1n }, beforeSign: (op) => void seen.push(op) });
    const stubOp: UserOperation = { ...seen[0]!, callGasLimit: 0n, verificationGasLimit: 0n, preVerificationGas: 0n };
    const gas: GasEstimate = { callGasLimit: 0x111n, verificationGasLimit: 0x222n, preVerificationGas: 0x333n };
    t.reads.length = 0;
    expect(await client.gasLimitsForEstimate(stubOp, gas, { depositAsZero: true })).toEqual(seen[0]);
    expect(t.reads).toEqual([]);
    // Without the option the covering deposit is read and no headroom is added.
    expect((await client.gasLimitsForEstimate(stubOp, gas)).verificationGasLimit).toBe((0x222n * 110n) / 100n);
    expect(t.reads.map((d) => d.slice(0, 10))).toEqual([balanceOfSelector]);
  });

  it('estimateBeforeSigning with a lane estimates the operation sendCalls signs on that lane, and it stands in only for that lane', async () => {
    const NOW = 1_800_000_000_000;
    const t = laneTransports();
    const client = new SmartAccountClient({ chainId: 1n, entryPoint: ENTRYPOINT_V07, bundler: t.bundler, node: t.node, spec });
    const pre = await client.estimateBeforeSigning(addressOnlyOwner(ownerAccount().address, 1n), CALLS, FEES, { rootLane: { nonceKey: 2n }, nowMs: () => NOW });
    expect(pre.op.nonce).toBe((2n << 64n) | 11n);
    const seen: UserOperation[] = [];
    await client.sendCalls(ownerAccount(), CALLS, FEES, { rootLane: { nonceKey: 2n }, beforeSign: (op) => void seen.push(op) });
    const stubOp: UserOperation = { ...seen[0]!, callGasLimit: 0n, verificationGasLimit: 0n, preVerificationGas: 0n, signature: spec.stubSignature() };
    const ctx = { chainId: 1n, entryPoint: ENTRYPOINT_V07, nowMs: NOW, clientHasPaymaster: false };
    expect(preCheckedEstimateMismatch(pre, stubOp, ctx)).toBeNull();
    const lane0 = await client.estimateBeforeSigning(addressOnlyOwner(ownerAccount().address, 1n), CALLS, FEES, { nowMs: () => NOW });
    expect(lane0.op.nonce).toBe(9n);
    expect(preCheckedEstimateMismatch(lane0, stubOp, ctx)).toMatch(/another operation/);
  });
});

import { describe, expect, it } from 'vitest';
import { getAddress, id } from 'ethers';
import { toBytes } from '../src/encoding.js';
import {
  ETH_CALL_NO_RESULT,
  MAX_UINT256,
  addressAt,
  checksum,
  ethCall,
  ethCallBytes,
  eventTopic,
  hasCode,
  isAddress,
  requireAddress,
  sameAddress,
  wordAt,
} from '../src/eth-read.js';
import type { JsonRpcTransport } from '../src/rpc.js';

// Two addresses and two calldatas that cannot be confused with each other,
// so that a helper which sends the wrong one fails.
const TO = '0x1111111111111111111111111111111111111111';
const DATA = Uint8Array.from([0xde, 0xad, 0xbe, 0xef]);
const ADDRESS_LOWER = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
// EIP-55's own example (eips.ethereum.org/EIPS/eip-55, "Test Cases").
const ADDRESS_EIP55 = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

/** A transport that records every request and answers with `answer`. */
function recorder(answer: unknown): { node: JsonRpcTransport; requests: { method: string; params: unknown[] }[] } {
  const requests: { method: string; params: unknown[] }[] = [];
  return {
    requests,
    node: async (method, params) => {
      requests.push({ method, params });
      return answer;
    },
  };
}

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
}

/** 32-byte words with distinct, recognisable values. */
function words(...values: bigint[]): Uint8Array {
  const out = new Uint8Array(values.length * 32);
  values.forEach((v, i) => {
    for (let b = 31, x = v; b >= 0; b--, x >>= 8n) out[i * 32 + b] = Number(x & 0xffn);
  });
  return out;
}

describe('MAX_UINT256', () => {
  it('rule: MAX_UINT256 is exactly 2^256 - 1', () => {
    expect(MAX_UINT256).toBe(2n ** 256n - 1n);
    expect(MAX_UINT256.toString(16)).toBe('f'.repeat(64));
    expect(MAX_UINT256 + 1n).toBe(1n << 256n);
  });
});

describe('sameAddress', () => {
  it('rule: sameAddress ignores letter case on both sides', () => {
    expect(sameAddress(ADDRESS_EIP55, ADDRESS_LOWER)).toBe(true);
    expect(sameAddress(ADDRESS_LOWER, ADDRESS_EIP55)).toBe(true);
    expect(sameAddress(ADDRESS_EIP55.toUpperCase().replace('0X', '0x'), ADDRESS_LOWER)).toBe(true);
  });

  it('rule: sameAddress tells different addresses apart', () => {
    expect(sameAddress(TO, ADDRESS_LOWER)).toBe(false);
    expect(sameAddress(ADDRESS_LOWER.slice(0, -1) + 'c', ADDRESS_LOWER)).toBe(false);
  });

  it('rule: sameAddress compares whole strings (no trimming, no prefix rules)', () => {
    expect(sameAddress('', '')).toBe(true);
    expect(sameAddress(ADDRESS_LOWER + ' ', ADDRESS_LOWER)).toBe(false);
    expect(sameAddress('0X' + ADDRESS_LOWER.slice(2), ADDRESS_LOWER)).toBe(true);
  });

  it('rule: sameAddress throws a TypeError for a value that is not a string', () => {
    expect(() => sameAddress(null as unknown as string, TO)).toThrow(TypeError);
    expect(() => sameAddress(TO, undefined as unknown as string)).toThrow(TypeError);
  });
});

describe('isAddress and requireAddress', () => {
  const good = [ADDRESS_LOWER, ADDRESS_EIP55, '0x' + 'A'.repeat(40), '0x' + '0'.repeat(40)];
  const bad: unknown[] = ['0X' + 'a'.repeat(40), '0x' + 'a'.repeat(39), '0x' + 'a'.repeat(41), 'a'.repeat(42), '0x' + 'g'.repeat(40), ' ' + ADDRESS_LOWER, null, undefined, 1, {}, Object('0x' + 'a'.repeat(40))];

  it('rule: isAddress accepts exactly 0x plus 40 hex digits in any case', () => {
    for (const v of good) expect(isAddress(v)).toBe(true);
    for (const v of bad) expect(isAddress(v)).toBe(false);
  });

  it('rule: requireAddress throws "<what> must be a 20-byte hex address" for anything else', () => {
    for (const v of good) expect(() => requireAddress(v, 'hook')).not.toThrow();
    for (const v of bad) expect(() => requireAddress(v, 'hook')).toThrow(new Error('hook must be a 20-byte hex address'));
  });
});

describe('checksum', () => {
  it('rule: checksum gives the EIP-55 form, from any letter case', () => {
    expect(checksum(ADDRESS_LOWER)).toBe(ADDRESS_EIP55);
    expect(checksum(ADDRESS_LOWER.toUpperCase().replace('0X', '0x'))).toBe(ADDRESS_EIP55);
    for (const a of [TO, '0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359', '0xdbf03b407c01e7cd3cbea99509d93f8dddc8c6fb']) {
      expect(checksum(a)).toBe(getAddress(a));
    }
  });

  it('rule: checksum throws as toBytes does for a missing prefix or bad hex, and for a length other than 20 bytes', () => {
    expect(() => checksum(ADDRESS_LOWER.slice(2))).toThrow(new Error(`Expected 0x-prefixed hex, got: ${ADDRESS_LOWER.slice(2)}`));
    expect(() => checksum('0X' + ADDRESS_LOWER.slice(2))).toThrow('Expected 0x-prefixed hex');
    const odd = '0x' + 'a'.repeat(39);
    expect(() => checksum(odd)).toThrow((thrown(() => toBytes(odd)) as Error).message);
    expect(() => checksum('0x' + 'a'.repeat(38))).toThrow(new Error('EVM address must be 20 bytes'));
  });
});

describe('eventTopic', () => {
  it('rule: eventTopic is keccak-256 of the signature, as 0x-hex', () => {
    expect(eventTopic('Transfer(address,address,uint256)')).toBe('0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef');
    expect(eventTopic('Approval(address,address,uint256)')).toBe(id('Approval(address,address,uint256)'));
  });
});

describe('ethCall', () => {
  it('rule: ethCall sends eth_call with [{ to, data }, block], block "latest" when the property is absent', async () => {
    const r = recorder('0x01');
    await ethCall(r.node, TO, DATA, { nonString: 'refuse' });
    await ethCall(r.node, TO, DATA, { nonString: 'cast', block: '0x10' });
    expect(r.requests).toEqual([
      { method: 'eth_call', params: [{ to: TO, data: '0xdeadbeef' }, 'latest'] },
      { method: 'eth_call', params: [{ to: TO, data: '0xdeadbeef' }, '0x10'] },
    ]);
    expect(Object.keys(r.requests[0]!.params[0] as object)).toEqual(['to', 'data']);
  });

  it('rule: ethCall sends a present block exactly as given, undefined and null included', async () => {
    const r = recorder('0x');
    await ethCall(r.node, TO, DATA, { nonString: 'cast', block: undefined as unknown as string });
    await ethCall(r.node, TO, DATA, { nonString: 'refuse', block: null as unknown as string });
    expect(r.requests[0]!.params).toHaveLength(2);
    expect(r.requests[0]!.params[1]).toBeUndefined();
    expect(r.requests[1]!.params[1]).toBeNull();
  });

  it('rule: ethCall returns any string answer unchanged, without checking the hex', async () => {
    for (const answer of ['0x', '0x00', '0xABCdef', 'not hex', '']) {
      for (const nonString of ['refuse', 'cast'] as const) {
        await expect(ethCall(recorder(answer).node, TO, DATA, { nonString })).resolves.toBe(answer);
      }
    }
  });

  it('rule: ethCall with nonString "refuse" throws ETH_CALL_NO_RESULT for an answer that is not a string', async () => {
    expect(ETH_CALL_NO_RESULT).toBe('The node returned no eth_call result.');
    for (const answer of [null, undefined, 0, 1n, {}, ['0x'], true]) {
      await expect(ethCall(recorder(answer).node, TO, DATA, { nonString: 'refuse' })).rejects.toThrow(new Error(ETH_CALL_NO_RESULT));
    }
  });

  it('rule: ethCall with nonString "cast" hands a non-string answer on unchanged', async () => {
    const object = { result: '0x' };
    for (const answer of [null, undefined, 0, object]) {
      await expect(ethCall(recorder(answer).node, TO, DATA, { nonString: 'cast' })).resolves.toBe(answer);
    }
  });

  it('rule: ethCall passes on a transport error unchanged', async () => {
    const failure = new Error('RPC error -32000: execution reverted (eth_call)');
    const node: JsonRpcTransport = async () => {
      throw failure;
    };
    await expect(ethCall(node, TO, DATA, { nonString: 'refuse' })).rejects.toBe(failure);
    await expect(ethCallBytes(node, TO, DATA)).rejects.toBe(failure);
  });
});

describe('ethCallBytes', () => {
  it('rule: ethCallBytes sends the same request as ethCall, block "latest" only when the property is absent', async () => {
    const r = recorder('0x');
    await ethCallBytes(r.node, TO, DATA);
    await ethCallBytes(r.node, TO, DATA, {});
    await ethCallBytes(r.node, TO, DATA, { block: '0x2a' });
    await ethCallBytes(r.node, TO, DATA, { block: undefined as unknown as string });
    expect(r.requests).toEqual([
      { method: 'eth_call', params: [{ to: TO, data: '0xdeadbeef' }, 'latest'] },
      { method: 'eth_call', params: [{ to: TO, data: '0xdeadbeef' }, 'latest'] },
      { method: 'eth_call', params: [{ to: TO, data: '0xdeadbeef' }, '0x2a'] },
      { method: 'eth_call', params: [{ to: TO, data: '0xdeadbeef' }, undefined] },
    ]);
  });

  it('rule: ethCallBytes decodes the hex answer to bytes, "0x" to no bytes', async () => {
    expect(await ethCallBytes(recorder('0x').node, TO, DATA)).toEqual(new Uint8Array());
    expect(await ethCallBytes(recorder('0x00Ff10').node, TO, DATA)).toEqual(Uint8Array.from([0x00, 0xff, 0x10]));
  });

  it('rule: ethCallBytes throws as toBytes does for an answer without 0x, of odd length or not hex', async () => {
    for (const answer of ['abcd', '0x123', '0xzz', '']) {
      const expected = thrown(() => toBytes(answer)) as Error;
      await expect(ethCallBytes(recorder(answer).node, TO, DATA)).rejects.toThrow(expected.message);
    }
  });

  it('rule: ethCallBytes throws a TypeError for an answer that is not a string', async () => {
    for (const answer of [null, undefined, 5]) {
      await expect(ethCallBytes(recorder(answer).node, TO, DATA)).rejects.toThrow(TypeError);
    }
  });
});

describe('hasCode', () => {
  it('rule: hasCode sends eth_getCode with [address, block], block "latest" only when the property is absent', async () => {
    const r = recorder('0x60');
    await hasCode(r.node, TO);
    await hasCode(r.node, ADDRESS_LOWER, { block: '0x5' });
    await hasCode(r.node, TO, {});
    await hasCode(r.node, TO, { block: undefined as unknown as string });
    expect(r.requests).toEqual([
      { method: 'eth_getCode', params: [TO, 'latest'] },
      { method: 'eth_getCode', params: [ADDRESS_LOWER, '0x5'] },
      { method: 'eth_getCode', params: [TO, 'latest'] },
      { method: 'eth_getCode', params: [TO, undefined] },
    ]);
  });

  it('rule: hasCode is true only for a string other than 0x followed by zeros', async () => {
    const answers: [unknown, boolean][] = [
      ['0x60806040', true],
      ['0x00010', true],
      ['60', true],
      ['0x', false],
      ['0x0', false],
      ['0x0000', false],
      ['0X00', false],
      [null, false],
      [undefined, false],
      [0, false],
    ];
    for (const [answer, expected] of answers) expect([answer, await hasCode(recorder(answer).node, TO)]).toEqual([answer, expected]);
  });
});

describe('wordAt and addressAt', () => {
  const data = words(0x0an, 0x0bn, MAX_UINT256);

  it('rule: wordAt reads word number index at byte offset 32 * index', () => {
    expect(wordAt(data, 0)).toBe(0x0an);
    expect(wordAt(data, 1)).toBe(0x0bn);
    expect(wordAt(data, 2)).toBe(MAX_UINT256);
    const ramp = Uint8Array.from({ length: 64 }, (_, i) => i);
    expect(wordAt(ramp, 0)).toBe(BigInt('0x' + [...ramp.slice(0, 32)].map((b) => b.toString(16).padStart(2, '0')).join('')));
    expect(wordAt(ramp, 1)).toBe(BigInt('0x' + [...ramp.slice(32, 64)].map((b) => b.toString(16).padStart(2, '0')).join('')));
  });

  it('rule: wordAt refuses data shorter than the whole word with "Return data too short"', () => {
    expect(() => wordAt(data, 3)).toThrow(new Error('Return data too short'));
    expect(() => wordAt(new Uint8Array(31), 0)).toThrow(new Error('Return data too short'));
    expect(() => wordAt(new Uint8Array(63), 1)).toThrow(new Error('Return data too short'));
    expect(() => wordAt(new Uint8Array(0), 0)).toThrow(new Error('Return data too short'));
    expect(wordAt(new Uint8Array(64), 1)).toBe(0n);
  });

  it('rule: addressAt reads the low 20 bytes of word number index, checksummed', () => {
    const two = new Uint8Array(64);
    two.set(toBytes(ADDRESS_LOWER), 12);
    two.set(toBytes(TO), 44);
    expect(addressAt(two, 0)).toBe(ADDRESS_EIP55);
    expect(addressAt(two, 1)).toBe(TO);
  });

  it('rule: addressAt does not check the upper twelve bytes of the word', () => {
    const dirty = new Uint8Array(32).fill(0xee);
    dirty.set(toBytes(ADDRESS_LOWER), 12);
    expect(addressAt(dirty, 0)).toBe(ADDRESS_EIP55);
  });

  it('rule: addressAt refuses data shorter than the whole word with "Return data too short"', () => {
    expect(() => addressAt(new Uint8Array(31), 0)).toThrow(new Error('Return data too short'));
    expect(() => addressAt(new Uint8Array(32), 1)).toThrow(new Error('Return data too short'));
  });
});

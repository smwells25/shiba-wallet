import { keccak_256 } from '@noble/hashes/sha3.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import {
  ChainRegistry,
  HdKeyring,
  evmKeyProvider,
  toChecksumAddress,
  type DerivedAccount,
} from '@shiba-wallet/core';
import { signHashForSmartAccount } from '../src/account-signatures.js';
import { toBytes, toHex, toWord } from '../src/encoding.js';
import { ERC1271_SELECTOR } from '../src/erc1271.js';
import { ecrecoverMatches } from '../src/erc6492.js';
import {
  KERNEL_V3_3,
  createKernelAccountSpec,
  kernelErc1271Digest,
  predictKernelAddress,
} from '../src/kernel-account.js';
import type { JsonRpcTransport } from '../src/rpc.js';
import { selector } from '../src/abi.js';

/**
 * Shared offline stand-ins for the agent-payment tests: the Kernel v3.3
 * account of the public BIP-39 test phrase, and a fake Ethereum Sepolia node
 * that answers the few reads the modules make as a deployed account and the
 * test USDC would.
 */

/**
 * The public BIP-39 test phrase: the phrase of all-zero 128-bit entropy (the
 * first BIP-39 English test vector), which the package's other tests also
 * use. It is assembled from its words here rather than written out.
 */
export const PUBLIC_TEST_PHRASE = [...Array<string>(11).fill('abandon'), 'about'].join(' ');

/** Owner and Kernel v3.3 account of that phrase, as pinned in smart-account-signatures.test.ts. */
export const STANDARD_OWNER = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94';
export const KERNEL_ACCOUNT = '0xB67b8b7cCA718EAC64d2b59ba568585A9FC69a42';

export const SEPOLIA = 11155111n;
/** The test USDC the app tracks on Ethereum Sepolia (docs/PERSONAL_AGENT_DEMO.md section 2). */
export const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
/** Made-up addresses for the tests: the last 20 bytes of keccak256 of a label. */
export function labelAddress(label: string): string {
  return toChecksumAddress(keccak_256(utf8ToBytes(label)).slice(12));
}
export const PAYEE = labelAddress('agent-payments test payee');
export const OTHER_TOKEN = labelAddress('agent-payments test other token');

/** The owner key of account `index` of the public test phrase (index 0 is the standard owner). */
export function testOwner(index = 0): DerivedAccount {
  const registry = new ChainRegistry();
  registry.register(evmKeyProvider);
  return HdKeyring.fromMnemonic(PUBLIC_TEST_PHRASE, registry).getAccount('eip155:1', index);
}

/** A Kernel v3.3 spec whose factory read answers with the local CREATE2 prediction for `owner`. */
export function kernelSpecFor(owner: DerivedAccount) {
  const account = predictKernelAddress(owner.address);
  return createKernelAccountSpec({
    node: async (method) => {
      if (method === 'eth_call') return toHex(toWord(toBytes(account)));
      throw new Error(`unexpected ${method}`);
    },
  });
}

function word(value: bigint): string {
  return toHex(toWord(value));
}

const MAGIC_WORD = ERC1271_SELECTOR + '00'.repeat(28);
const REJECT_WORD = '0xffffffff' + '00'.repeat(28);
const BALANCE_OF = toHex(selector('balanceOf(address)'));
const AUTHORIZATION_STATE = toHex(selector('authorizationState(address,bytes32)'));

/**
 * A fake Ethereum Sepolia node. Each registered Kernel account answers
 * isValidSignature as Kernel v3.3 does for its root ECDSA validator: the
 * signature must be 0x01 || validator || a 65-byte owner signature over
 * kernelErc1271Digest(hash, chain, account), and then the magic value is
 * returned; anything else gets 0xffffffff. This reproduces the engine's own
 * model of Kernel's check (kernel-account.ts), not Kernel's bytecode.
 * The token answers balanceOf and authorizationState from local state.
 * eth_simulateV1 runs [factory call, isValidSignature] for an account that
 * is registered but not yet deployed, as ERC-6492 verification asks.
 */
export class FakeChain {
  /** Kernel accounts by lower-case address: their owner and whether they have code. */
  readonly accounts = new Map<string, { owner: string; deployed: boolean }>();
  readonly balances = new Map<string, bigint>();
  /** "authorizer:nonce", lower case. */
  readonly usedNonces = new Set<string>();
  readonly methods: string[] = [];
  /**
   * Other addresses with code, by lower-case address: the code eth_getCode
   * returns (for example an EIP-7702 delegation indicator) and whether the
   * code's isValidSignature accepts every signature or refuses every one.
   */
  readonly codeOverrides = new Map<string, { code: string; accepts: boolean }>();

  constructor(readonly token: string = USDC) {}

  addKernel(owner: DerivedAccount, deployed: boolean, balance = 0n): string {
    const account = predictKernelAddress(owner.address);
    this.accounts.set(account.toLowerCase(), { owner: owner.address, deployed });
    this.balances.set(account.toLowerCase(), balance);
    return account;
  }

  private kernelAnswer(account: string, data: Uint8Array): string {
    const known = this.accounts.get(account.toLowerCase());
    if (!known) return REJECT_WORD;
    const hash = data.slice(4, 36);
    const offset = Number(BigInt(toHex(data.slice(36, 68))));
    const length = Number(BigInt(toHex(data.slice(4 + offset, 4 + offset + 32))));
    const signature = data.slice(4 + offset + 32, 4 + offset + 32 + length);
    if (signature.length !== 86 || signature[0] !== 0x01) return REJECT_WORD;
    if (toHex(signature.slice(1, 21)) !== KERNEL_V3_3.ecdsaValidator.toLowerCase()) return REJECT_WORD;
    const digest = kernelErc1271Digest(hash, { chainId: SEPOLIA, account });
    return ecrecoverMatches(known.owner, digest, signature.slice(21)).valid ? MAGIC_WORD : REJECT_WORD;
  }

  private call(to: string, dataHex: string): string {
    const data = toBytes(dataHex);
    const sel = toHex(data.slice(0, 4));
    const override = this.codeOverrides.get(to.toLowerCase());
    if (override) {
      if (sel === ERC1271_SELECTOR) return override.accepts ? MAGIC_WORD : REJECT_WORD;
      throw new Error(`execution reverted: unknown call ${sel}`);
    }
    const account = this.accounts.get(to.toLowerCase());
    if (account) {
      if (!account.deployed) return '0x';
      if (sel === ERC1271_SELECTOR) return this.kernelAnswer(to, data);
      throw new Error(`execution reverted: unknown account call ${sel}`);
    }
    if (to.toLowerCase() === this.token.toLowerCase()) {
      if (sel === BALANCE_OF) {
        const who = '0x' + toHex(data.slice(16, 36)).slice(2);
        return word(this.balances.get(who.toLowerCase()) ?? 0n);
      }
      if (sel === AUTHORIZATION_STATE) {
        const who = '0x' + toHex(data.slice(16, 36)).slice(2);
        const nonce = toHex(data.slice(36, 68));
        return word(this.usedNonces.has(`${who}:${nonce}`.toLowerCase()) ? 1n : 0n);
      }
    }
    throw new Error(`execution reverted: unexpected call to ${to}`);
  }

  readonly transport: JsonRpcTransport = async (method, params) => {
    this.methods.push(method);
    if (method === 'eth_getCode') {
      const [address] = params as [string];
      const override = this.codeOverrides.get(address.toLowerCase());
      if (override) return override.code;
      const known = this.accounts.get(address.toLowerCase());
      if (known) return known.deployed ? '0x6001' : '0x';
      return address.toLowerCase() === this.token.toLowerCase() ? '0x6002' : '0x';
    }
    if (method === 'eth_call') {
      const [{ to, data }] = params as [{ to: string; data: string }];
      return this.call(to, data);
    }
    if (method === 'eth_simulateV1') {
      const [payload] = params as [{ blockStateCalls: { calls: { to: string; input: string }[] }[] }];
      const [factoryCall, verifyCall] = payload.blockStateCalls[0]!.calls;
      const known = this.accounts.get(verifyCall!.to.toLowerCase());
      const deployable = known !== undefined && factoryCall!.to.toLowerCase() === KERNEL_V3_3.metaFactory.toLowerCase();
      return [
        {
          calls: [
            { status: deployable ? '0x1' : '0x0', returnData: '0x' },
            {
              status: '0x1',
              returnData: deployable ? this.kernelAnswer(verifyCall!.to, toBytes(verifyCall!.input)) : '0x',
            },
          ],
        },
      ];
    }
    throw new Error(`unexpected ${method}`);
  };
}

/** Signs a 32-byte hash as the Kernel account of `owner` with the engine's own signHashForSmartAccount. */
export async function signAsKernel(chain: FakeChain, owner: DerivedAccount, hash: Uint8Array) {
  return signHashForSmartAccount(kernelSpecFor(owner), owner, hash, { chainId: SEPOLIA, node: chain.transport });
}

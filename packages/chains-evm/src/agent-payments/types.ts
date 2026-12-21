import type { TypedDataDomain, TypedDataTypes } from '../eip712.js';
import type { JsonRpcTransport } from '../rpc.js';
import type { Call } from '../smart-account.js';

/**
 * The agent-payment protocol seam (phase 31 step 6a; the design is section 7
 * of the demonstration design written at phase 31 step 5). It lets a wallet,
 * a buying agent and a selling merchant speak any number of agent-payment
 * protocols through one interface, in the manner of the bridge providers
 * (bridge/types.ts, bridge/registry.ts): each protocol is one module, a
 * plain object registered under a stable id, and the registry is what every
 * side asks. The same module serves all three sides, so the three cannot
 * drift apart, and each module's tests can run the sides against one
 * another with no phone and no network.
 *
 * Nothing in this seam signs, sends or opens a connection. Chain reads go
 * through a JSON-RPC transport that the caller passes in (ADR D2: the
 * engine stays pure). Amounts are exact bigints in base units. Addresses are
 * EIP-55 checksummed strings. Times are Unix seconds.
 *
 * The seam names no protocol: a protocol is known here only by its id.
 */

/** A module id: lower-case letters, digits and hyphens, 2 to 40 characters (the bridge id rule). */
export type AgentPaymentProtocolId = string;

/**
 * An EIP-712 typed-data request as a wallet receives it for
 * eth_signTypedData_v4: the same four members as the app's TypedDataInput
 * (app/src/wallet/typed-data-summary.ts) and the engine's typedDataDigest
 * inputs (eip712.ts). `types` may include an EIP712Domain declaration.
 */
export interface AgentTypedData {
  domain: TypedDataDomain;
  types: TypedDataTypes;
  primaryType: string;
  message: Record<string, unknown>;
}

/**
 * What a purchase costs and who is paid, in one shape for every protocol.
 * A field a protocol does not carry is absent or null; a module never
 * invents one.
 */
export interface PurchaseTerms {
  /** The id of the module that read these terms. */
  protocol: AgentPaymentProtocolId;
  /** CAIP-2 chain id, for example "eip155:11155111". */
  chain: string;
  /** CAIP-19 asset id of the token paid, for example "eip155:11155111/erc20:0x…" (EIP-55 reference). */
  asset: string;
  /** The amount paid, in the token's base units. */
  amount: bigint;
  /** The account that receives the payment. */
  payee: string;
  /** The account that pays (the signer of the request). */
  payer: string;
  /** The time after which the signed message is valid, when the message carries one. */
  validAfter: number | null;
  /** The last moment the signed message is meant to be used, when it carries one. */
  expiresAt: number | null;
  /** The merchant as the request names it. Unverified: anyone can write any name. */
  merchant?: { company: string; shop?: string };
  /** What is bought, as the request names it. */
  item?: { description: string; quantity: bigint };
  /** The merchant's own id for the order, when the signed message carries one; null otherwise. */
  reference: { id: string; revision?: string } | null;
}

/** What the wallet knows when it reads a signing request. */
export interface SigningRequestContext {
  /** The account the wallet would sign as (for a smart-account session, the smart account). */
  signer: string;
}

/** What the wallet knows when it compares a batch of calls with approved terms. */
export interface PaymentMatchContext {
  /** The account that would send the calls. */
  sender: string;
  /** The current time, Unix seconds. */
  now: number;
}

/** An HTTP answer from a merchant, reduced to what a protocol module reads. */
export interface MerchantAnswer {
  status: number;
  /** Header names are compared without regard to case. */
  headers: Readonly<Record<string, string>>;
  /** The parsed JSON body, when there is one. */
  body?: unknown;
}

/** What the agent knows when it builds the requests to put to the wallet. */
export interface WalletRequestContext {
  /** The account that will sign and pay. */
  payer: string;
  /** The current time, Unix seconds. */
  now: number;
  /**
   * Thirty-two bytes the caller drew at random, for a protocol whose signed
   * message carries a one-time nonce. Supplied by the caller so that tests
   * are deterministic; a module that needs it refuses to build without it.
   */
  nonce?: Uint8Array;
  /** A validity window, for a protocol whose signed message carries one. */
  window?: { validAfter: number; validBefore: number };
}

/** Why the agent puts a request to the wallet. */
export type WalletRequestPurpose = 'approve' | 'pay';

/** One request the agent puts to the wallet, with its JSON-RPC params ready to send. */
export type AgentWalletRequest =
  | {
      purpose: WalletRequestPurpose;
      method: 'eth_signTypedData_v4';
      typedData: AgentTypedData;
      /** [address, typed data as a JSON string]. */
      params: [string, string];
    }
  | {
      purpose: WalletRequestPurpose;
      method: 'wallet_sendCalls';
      calls: Call[];
      /** [ERC-5792 SendCallsParams] in the shape app/src/wallet/walletconnect.ts parseSendCalls accepts. */
      params: [Record<string, unknown>];
    };

/** What the agent gives back to the merchant after a wallet request. */
export interface AgentHandBack {
  /** Headers to add to the repeated request. */
  headers: Readonly<Record<string, string>>;
  /** A JSON body member set, when the hand-back is not a header. */
  json?: Readonly<Record<string, unknown>>;
}

/** One event log of a transaction receipt (hex strings, as a node returns them). */
export interface AgentPaymentLog {
  address: string;
  topics: readonly string[];
  data: string;
}

/** A transaction receipt, read by the caller from a node it chose. */
export interface AgentPaymentReceipt {
  transactionHash: string;
  status: 'success' | 'reverted';
  logs: readonly AgentPaymentLog[];
}

/** What came back to the merchant. */
export type AgentPaymentEvidence =
  /** Headers of the agent's repeated request (a signed approval or a signed payment). */
  | { kind: 'headers'; headers: Readonly<Record<string, string>> }
  /** A payment the payer sent itself, with the receipt the merchant read. */
  | { kind: 'receipt'; payer: string; receipt: AgentPaymentReceipt };

/** What the merchant needs to check evidence. */
export interface MerchantVerifyContext {
  /** A node of the chain the terms name; only read methods are called. */
  transport: JsonRpcTransport;
  /** The current time, Unix seconds. */
  now: number;
  /** Block tag for the reads; 'latest' by default. */
  blockTag?: string;
  /** When set, the payer must be this account. */
  expectedPayer?: string;
}

/** A read call the merchant makes before it settles. */
export interface AgentReadCall {
  to: string;
  data: Uint8Array;
  /** What the call answers, in one sentence. */
  description: string;
}

/** A transaction the merchant submits to settle a signed payment. */
export interface AgentSettlement {
  call: Call;
  /** Read calls to make just before submitting (for example whether a nonce was used). */
  checks: AgentReadCall[];
  description: string;
}

/**
 * The kind of account whose signature a module verified: a regular account
 * (no code at the address; its signature is checked by recovering the
 * signer's key) or a smart account (code at the address, including an
 * externally owned account with an EIP-7702 delegation; its signature is
 * checked by the account's own ERC-1271 isValidSignature).
 */
export type AgentPayerKind = 'regular-account' | 'smart-account';

export type AgentPaymentVerification =
  | {
      valid: true;
      /** What was verified. */
      what: 'approval' | 'payment' | 'authorization';
      payer: string;
      /**
       * The kind of payer whose signature was verified, for a caller or a log
       * to show. Set by a module that verifies a signature of either kind
       * (x402-exact always sets it); absent when a module does not say.
       */
      payerKind?: AgentPayerKind;
      terms: PurchaseTerms;
      detail: string;
      /** Present when the merchant must still submit a transaction to be paid. */
      settlement?: AgentSettlement;
    }
  | { valid: false; reason: string };

/** The interface every agent-payment protocol module implements. */
export interface AgentPaymentProtocol {
  readonly id: AgentPaymentProtocolId;
  /** Name shown to people. */
  readonly label: string;

  /**
   * Wallet side: recognise a typed-data request of this protocol and read
   * its terms. Null when the request is not one, when its type definition
   * differs in any way from the protocol's, or when a value cannot be read.
   * A summary for display only: it never changes what is signed.
   */
  readSigningRequest(request: AgentTypedData, context: SigningRequestContext): PurchaseTerms | null;

  /**
   * Wallet side: true only when `calls` pay exactly `terms`. A statement for
   * the confirm card, not a block.
   */
  matchesPayment(terms: PurchaseTerms, calls: readonly Call[], context: PaymentMatchContext): boolean;

  /**
   * Agent side: the requests to put to the wallet for a merchant's answer,
   * in order. Throws, with a message that says why, on an answer this
   * module does not accept.
   */
  buildWalletRequests(answer: MerchantAnswer, context: WalletRequestContext): AgentWalletRequest[];

  /**
   * Agent side: what to give the merchant after the wallet answered
   * `request` with `walletResult` (a 0x-hex signature, or a transaction
   * hash for a payment the wallet sent).
   */
  handBack(
    answer: MerchantAnswer,
    request: AgentWalletRequest,
    walletResult: string,
    context: WalletRequestContext,
  ): AgentHandBack;

  /**
   * Merchant side: check evidence against the merchant's OWN offer (what it
   * sent, from its own records), never against anything the agent sent
   * back. Reads the chain through the given transport.
   */
  verify(offer: MerchantAnswer, evidence: AgentPaymentEvidence, context: MerchantVerifyContext): Promise<AgentPaymentVerification>;
}

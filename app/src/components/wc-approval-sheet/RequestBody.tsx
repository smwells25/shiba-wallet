// A request of a connected app (not a connection request) on the approval
// sheet: which body draws it, by the kind of request and the connection.

import type { SessionKeyGrant } from '@shiba-wallet/chains-evm';
import type { EvmChainProfile } from '../../config/evm-chain';
import type { Theme } from '../../theme';
import { connectionRefOf } from '../../wallet/wc-extensions';
import type { ParsedWcRequest, WcRequestEvent, WcSmartBinding, WcDappIdentity } from '../../wallet/walletconnect';
import type { ApprovalFrameSlots } from './frame';
import { PersonalSignBody } from './PersonalSignBody';
import { TypedDataBody } from './TypedDataBody';
import { TransactionBody } from './TransactionBody';
import { SmartAccountTxBody } from './SmartAccountTxBody';
import { PermissionRequestBody } from './PermissionRequestBody';
import type { TxQuoteState, MessageSigner } from '../../wallet/wc-approval';

export function RequestBody({
  frame,
  item,
  smart,
  dappName,
  accountLabel,
  theme,
  busy,
  evmChain,
  txQuote,
  overrideSimulation,
  setOverrideSimulation,
  permissionGrant,
  setPermissionGrant,
  messageSigner,
  setMessageSigner,
  approveLocked,
  onApprove,
  onReject,
}: {
  frame: ApprovalFrameSlots;
  item: {
    event: WcRequestEvent;
    parsed: ParsedWcRequest;
    address: string;
    /** CAIP-2 id of the active chain the request was validated against. */
    chain: string;
    /** WalletConnect Verify result for this request (SIWE domain binding). */
    identity?: WcDappIdentity;
  };
  /** Set for a smart-account session. */
  smart: WcSmartBinding | null;
  dappName: string;
  /** The account that would sign ("Account 2 (0x6Fac…b9C0)"). */
  accountLabel: string | null;
  theme: Theme;
  busy: boolean;
  /** Active EVM chain profile (badge, amount labels, testnet state). */
  evmChain: EvmChainProfile;
  txQuote: TxQuoteState | null;
  overrideSimulation: boolean;
  setOverrideSimulation: (v: boolean) => void;
  /** ERC-7715 only: the grant under review and its (narrowing-only) setter. */
  permissionGrant: SessionKeyGrant | null;
  setPermissionGrant: (grant: SessionKeyGrant) => void;
  /** Message requests on Kernel smart-account sessions: owner key (default) or passkey. */
  messageSigner: MessageSigner;
  setMessageSigner: (signer: MessageSigner) => void;
  /**
   * True while the WalletConnect Verify risk switch is required and off, or while the whole request has
   * not been on screen since it opened or last changed (slice p32-1k, wallet/approval-reach.ts).
   */
  approveLocked: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { parsed } = item;

  if (parsed.kind === 'permissions') {
    return (
      <PermissionRequestBody
        frame={frame}
        parsed={parsed}
        smart={smart}
        dappName={dappName}
        accountLabel={accountLabel}
        theme={theme}
        busy={busy}
        evmChain={evmChain}
        txQuote={txQuote}
        grant={permissionGrant ?? parsed.grant}
        setGrant={setPermissionGrant}
        approveLocked={approveLocked}
        onApprove={onApprove}
        onReject={onReject}
      />
    );
  }

  if (parsed.kind === 'personal_sign') {
    return (
      <PersonalSignBody
        frame={frame}
        item={item}
        parsed={parsed}
        smart={smart}
        dappName={dappName}
        accountLabel={accountLabel}
        theme={theme}
        busy={busy}
        messageSigner={messageSigner}
        setMessageSigner={setMessageSigner}
        approveLocked={approveLocked}
        onApprove={onApprove}
        onReject={onReject}
      />
    );
  }

  if (parsed.kind === 'typed_data') {
    return (
      <TypedDataBody
        frame={frame}
        item={item}
        parsed={parsed}
        smart={smart}
        dappName={dappName}
        accountLabel={accountLabel}
        theme={theme}
        busy={busy}
        evmChain={evmChain}
        messageSigner={messageSigner}
        setMessageSigner={setMessageSigner}
        approveLocked={approveLocked}
        onApprove={onApprove}
        onReject={onReject}
      />
    );
  }

  if (smart || parsed.kind === 'calls') {
    return (
      <SmartAccountTxBody
        frame={frame}
        parsed={parsed}
        smart={smart}
        connection={connectionRefOf({ event: item.event, chain: item.chain, address: item.address, smart })}
        dappName={dappName}
        accountLabel={accountLabel}
        theme={theme}
        busy={busy}
        evmChain={evmChain}
        txQuote={txQuote}
        approveLocked={approveLocked}
        onApprove={onApprove}
        onReject={onReject}
      />
    );
  }

  return (
    <TransactionBody
      frame={frame}
      parsed={parsed}
      dappName={dappName}
      accountLabel={accountLabel}
      theme={theme}
      busy={busy}
      evmChain={evmChain}
      txQuote={txQuote}
      overrideSimulation={overrideSimulation}
      setOverrideSimulation={setOverrideSimulation}
      approveLocked={approveLocked}
      onApprove={onApprove}
      onReject={onReject}
    />
  );
}

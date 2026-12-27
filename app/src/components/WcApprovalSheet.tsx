import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  BackHandler,
  Keyboard,
  Platform,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScrollView } from './ScrollView';
import {
  classifyRecipient,
  type KernelPermissionInstall,
  type RecipientClass,
  type SessionKeyGrant,
} from '@shiba-wallet/chains-evm';
import { Button, ImportedKeyNotice, WarningBox, WarningSpeechContext, switchColors } from '../components';
import { BalanceChangePreview } from './BalanceChangePreview';
import { AaDepositNote } from './AaDepositNote';
import { NOTE_VIEW_SCROLL_PROPS, TransactionNoteField, dismissKeyboardThenClose } from './TransactionNoteField';
import { GrantReview } from './SessionGrantViews';
import { RiskWarnings } from './RiskWarnings';
import { SpendingPolicyNotice } from './SpendingPolicyViews';
import { getEndpoint } from '../config/networks';
import type { EvmChainProfile } from '../config/evm-chain';
import { useTheme, type Theme } from '../theme';
import {
  approveButtonSpokenLabel,
  createAvailabilityAnnouncer,
  createOpeningFocus,
  maskedSpokenProps,
  sheetOpeningSpokenLabel,
  spokenRowLabel,
  spokenWarningText,
  type AvailabilityAnnouncer,
  type OpeningFocus,
} from '../a11y';
import { formatUnits } from '../wallet/balances';
import { usePrefs } from '../wallet/PrefsContext';
import { listTokens } from '../wallet/tokens';
import { listContacts, matchRecipient, type Contact } from '../wallet/contacts';
import { startApprovalClock } from '../wallet/approval-clock';
import {
  observeReach,
  reachStatus,
  sameReachStatus,
  startReach,
  type ReachObservation,
  type ReachState,
  type ReachStatus,
} from '../wallet/approval-reach';
import {
  spenderRiskWarnings,
  summarizeTypedData,
  type TrackedTokenRef,
  type TypedDataSummary,
} from '../wallet/typed-data-summary';
import { RecipientContactNotice } from './Contacts';
import {
  annotateSendCalls,
  connectionRefOf,
  hasSendCallsAnnotators,
  type SendCallsAnnotation,
  type WcConnectionRef,
} from '../wallet/wc-extensions';
import { EVM_CHAIN_ID, describeSendError, type EvmSendQuote } from '../wallet/send';
import {
  KERNEL_BUNDLER_NOTE,
  PREVIEW_AA_BATCH_NOTE,
  aaAccountTypeLabel,
  describeAaError,
  prepareAaCalls,
  type AaAccountType,
  type AaClientBundle,
  type AaSendQuote,
} from '../wallet/aa';
import { PREVIEW_AA_NOTE, simulationTransport } from '../wallet/simulation';
import { dappCallRiskTarget } from '../wallet/risk';
import {
  ERC7715_LIMITATION_NOTE,
  SESSIONS_AUDIT_NOTE,
  SESSIONS_INSTALL_MODE_NOTE,
  SESSION_EXPIRY_PRESETS,
  erc7715ReviewWarnings,
  narrowGrant,
  prepareSessionInstall,
} from '../wallet/sessions';
import {
  IDENTITY_RISK_SWITCH_LABEL,
  WC_REQUOTED_NOTE,
  WC_SUPPORTED_METHODS,
  decideProposal,
  identityApprovalAllowed,
  wcOpStackFeeLines,
  quoteWcTransaction,
  requoteWcTransactionIfMoved,
  smartAccountMethodsFor,
  describeChain,
  siweSheetState,
  type SiweSheetState,
  type ParsedWcRequest,
  type WcProposalSummary,
  type WcRequestEvent,
  type WcSmartBinding,
  type WcDappIdentity,
  type WcTxParams,
  type WcTypedData,
} from '../wallet/walletconnect';
import type { WcQueueItem } from '../wallet/wc-controller';
import {
  WC_SENT_PENDING_LINE,
  WC_SENT_REVERTED_LINE,
  WC_SENT_TIMEOUT_LINE,
  WC_UNKNOWN_DAPP_NAME,
  type WcSentResult,
} from '../wallet/wc-sent';
import { passkeyRecordForAccount } from '../wallet/passkeys';
import type { PrePromptStep } from '../wallet/pre-prompt-guard';
import { GasStandInNote, PrePromptCheckNote, usePrePromptGuard } from './PrePromptCheckNote';
import { passkeyGateNow } from '../wallet/passkey-native';
import { localize, t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { typeScale } from '../theme-tokens';

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

export type TxQuoteState =
  | { status: 'loading' }
  /**
   * Regular-account transaction: `url` is the endpoint that produced the
   * quote (after any failover); the preview, the risk checks and the send
   * all use it. `note` is set after an automatic re-quote at approval time
   * (WC_REQUOTED_NOTE).
   */
  | { status: 'ready'; quote: EvmSendQuote; url: string; from: string; note?: string }
  /**
   * Smart-account session (phase 7): the transaction or ERC-5792 batch
   * quoted as ONE UserOperation. Reaching this state means the bundler's
   * gas estimate (its simulation of the whole operation) passed — the AA
   * path's pre-flight gate.
   */
  | { status: 'ready-aa'; quote: AaSendQuote; bundle: AaClientBundle; url: string; owner: string }
  /**
   * ERC-7715 permission request (phase 8 item 2): the explicit, root-signed
   * session install for `grant` (possibly narrowed by the user), quoted as
   * ONE UserOperation — the bundler estimate passed.
   */
  | {
      status: 'ready-permission';
      quote: AaSendQuote;
      bundle: AaClientBundle;
      url: string;
      owner: string;
      install: KernelPermissionInstall;
      grant: SessionKeyGrant;
    }
  | { status: 'error'; message: string };

/**
 * The quote state a request starts in, decided synchronously from the
 * request and the current account: null when the item needs no quote, an
 * error for the refusals that need no network call, otherwise loading (the
 * quote effect then fills in the result). The branches mirror the quote
 * effect in WcApprovalSheet one for one; keep the two in step.
 */
function initialTxQuote(
  item: WcQueueItem,
  address: string | null,
  permissionGrant: SessionKeyGrant | null,
): TxQuoteState | null {
  if (item.type === 'request' && item.parsed.kind === 'permissions') {
    if (!item.smart || !permissionGrant) {
      return { status: 'error', message: tx('Permission requests are served only on Kernel smart-account connections.') };
    }
    return { status: 'loading' };
  }
  if (
    item.type !== 'request' ||
    (item.parsed.kind !== 'transaction' && item.parsed.kind !== 'calls')
  ) {
    return null;
  }
  if (!address) return { status: 'error', message: tx('Wallet account unavailable.') };
  if (!item.smart && item.parsed.kind !== 'transaction') {
    return { status: 'error', message: tx('Batches are only served on smart-account connections.') };
  }
  return { status: 'loading' };
}

/** What the proposal sheet offers when a verified smart account exists. */
export interface SmartAccountOption {
  address: string;
  accountType: AaAccountType;
  signsMessages: boolean;
}

/** How the user chose to connect a proposal. */
export type ConnectAs = 'eoa' | 'smart';

/**
 * Who signs a message request on a Kernel smart-account session (phase 8
 * item 3): the owner key (default) or this device's passkey installed on
 * that smart account.
 */
export type MessageSigner = 'owner' | 'passkey';

/** Loads the ACTIVE chain's verified smart-account bundle for an account index. */
export type AaBundleLoader = (
  accountIndex: number,
) => Promise<{ bundle: AaClientBundle; url: string } | null>;

/**
 * The app-level WalletConnect approval sheet (phase 6, item 5): the
 * connection-request, sign-message, sign-typed-data and transaction
 * approval UIs, moved unchanged from the Connections screen so requests
 * surface on ANY screen. Rendered by WalletConnectContext as an in-tree,
 * absolutely positioned overlay rather than an RN Modal: a Modal is a
 * separate native window that would draw ABOVE LockGate's lock overlay,
 * while this view sits inside LockGate's children and is covered by it.
 * The provider additionally renders nothing while locked (useAppLock), so
 * the sheet is neither visible nor actionable behind the lock.
 *
 * The Android hardware back button is consumed while the sheet is up: a
 * request must be answered with an explicit button, never dismissed by
 * navigating the screen underneath.
 */
export function WcApprovalSheet({
  item,
  dappName,
  busy,
  earlierAnswerRunning = false,
  evmChain,
  address,
  accountLabel,
  importedKey = false,
  smartOption,
  loadAaBundle,
  onApprove,
  onReject,
}: {
  item: WcQueueItem;
  dappName: string;
  busy: boolean;
  /**
   * True while the wallet is still carrying out the user's answer to an
   * earlier request that has left the queue (wc-controller.ts
   * detachedKeys): this request cannot be approved until that ends, and the
   * footer says so. Reject is not held back.
   */
  earlierAnswerRunning?: boolean;
  /** Active EVM chain profile (badge, amount labels, namespace decision). */
  evmChain: EvmChainProfile;
  /**
   * The EVM address involved: for a proposal, the ACTIVE account's (the
   * one the connection would be bound to); for a request, the session's
   * bound account (equal to the active one, or the request is declined).
   * Null when unavailable.
   */
  address: string | null;
  /** "Account 2 (0x6Fac…b9C0)" for `address`, shown on every approval. */
  accountLabel: string | null;
  /**
   * True when the account that would connect or sign is an imported private
   * key (feature 12): the sheet then says the recovery phrase does not back
   * it up (ADR D9).
   */
  importedKey?: boolean;
  /**
   * Proposals only: resolves the active account's smart account when a
   * verified AA configuration exists for the active chain (else null).
   */
  smartOption: () => Promise<SmartAccountOption | null>;
  /** Smart-account requests: builds the bundle the quote runs through. */
  loadAaBundle: AaBundleLoader;
  /**
   * txQuote/override are null/false for everything but transactions;
   * connectAs is set for proposals only.
   */
  onApprove: (
    txQuote: TxQuoteState | null,
    overrideSimulation: boolean,
    connectAs?: ConnectAs,
    signer?: MessageSigner,
    /** The WalletConnect Verify risk switch (required for scam / mismatch). */
    identityAcknowledged?: boolean,
    /** Smart-account requests: the sheet's pre-prompt guard step (phase 27 item 2). */
    prePromptStep?: PrePromptStep,
  ) => void | Promise<void>;
  onReject: () => void;
}) {
  useI18n();
  const theme = useTheme();
  // WalletConnect Verify (N-06): scam-flagged or origin-mismatched items
  // need this switch before any approve button works. Cleared per item.
  const [identityAck, setIdentityAck] = useState(false);
  const [identityKey, setIdentityKey] = useState(item.key);
  if (identityKey !== item.key) {
    setIdentityKey(item.key);
    setIdentityAck(false);
  }
  const identityLocked = !identityApprovalAllowed(item.identity, identityAck);
  // Slice p32-1k: the request's buttons sit in a footer below the scrolling
  // content (ApprovalFrame), so the approving button may be pressed only once
  // the whole content has been on screen during this request, and again after
  // the content changed (wallet/approval-reach.ts). The full record lives in a
  // ref, because every scroll event updates it; the status that the footer
  // draws is state, and changes only when it differs. Both start unread for
  // each new request. Reject is never held back by it.
  const reachRecord = useRef<ReachState>(startReach(item.key));
  const [reach, setReach] = useState<ReachStatus>(() => reachStatus(startReach(item.key), item.key));
  const [reachKey, setReachKey] = useState(item.key);
  if (reachKey !== item.key) {
    setReachKey(item.key);
    setReach(reachStatus(startReach(item.key), item.key));
  }
  const observeContent = useCallback(
    (observation: ReachObservation) => {
      const next = observeReach(reachRecord.current, item.key, observation);
      reachRecord.current = next;
      const status = reachStatus(next, item.key);
      setReach((shown) => (sameReachStatus(shown, status) ? shown : status));
    },
    [item.key],
  );
  // A tap that arrives after the content changed but before the render that
  // disables the button is refused here as well.
  const endReachedNow = () => reachStatus(reachRecord.current, item.key).allowed;
  const reachLine =
    reach.missing === 'end' || reach.missing === 'top' || reach.missing === 'both' ? t(REACH_LINE_IDS[reach.missing]) : null;
  // When the content changes after the approving button became available, a
  // screen reader is told once why it is not available any more (the line in
  // the footer says the same and stays reachable).
  const wasAllowed = useRef(false);
  useEffect(() => {
    if (wasAllowed.current && !reach.allowed && reachLine !== null) AccessibilityInfo.announceForAccessibility(reachLine);
    wasAllowed.current = reach.allowed;
  }, [reach, reachLine]);
  // Slice p32-7i: while an earlier answer is still being carried out, the
  // approving button is held back too, and the footer says why. A screen
  // reader is told when the line appears.
  const waitLine = earlierAnswerRunning ? t('wc.wait.earlier') : null;
  useEffect(() => {
    if (waitLine !== null) AccessibilityInfo.announceForAccessibility(waitLine);
  }, [waitLine]);
  const approveLocked = identityLocked || !reach.allowed || earlierAnswerRunning;
  const [messageSigner, setMessageSigner] = useState<MessageSigner>('owner');
  const [txQuote, setTxQuote] = useState<TxQuoteState | null>(null);
  const [overrideSimulation, setOverrideSimulation] = useState(false);
  // ERC-7715: the grant being reviewed — the dApp's, or a narrowed copy
  // when the dApp allowed adjustment. Re-quoted whenever it changes.
  const requestedGrant =
    item.type === 'request' && item.parsed.kind === 'permissions' ? item.parsed.grant : null;
  const [permissionGrant, setPermissionGrant] = useState<SessionKeyGrant | null>(requestedGrant);
  const permissionGrantKey = permissionGrant
    ? `${permissionGrant.validUntil}:${permissionGrant.calls.map((c) => `${c.target}/${c.selector}`).join(',')}`
    : '';

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, []);

  // A request can arrive while a text field behind the sheet still has the
  // keyboard open, for example the pairing link just typed on Connected apps
  // (slice p31-9a). The sheet's scroll view keeps React Native's default
  // keyboardShouldPersistTaps ('never'), under which the first tap while a
  // field has focus only closes the keyboard and does not reach the option or
  // button under it (react-native 0.86.3, ScrollView.js
  // _handleStartShouldSetResponderCapture), so on the emulator the first tap
  // on "Smart account" selected nothing. The sheet has no text field of its
  // own, so the keyboard is closed as each request is shown: Keyboard.dismiss
  // blurs the focused field at once (TextInputState.blurTextInput), and the
  // first tap then acts. It also stops typing from going into a field the
  // sheet hides. Nothing is answered by this; a request is still answered
  // only with the sheet's buttons. The sent view is unaffected: it is never
  // shown together with this sheet, and its note field keeps the keyboard.
  useEffect(() => {
    Keyboard.dismiss();
  }, [item.key]);

  // Transaction requests need a fee quote (the same machinery as the Send
  // screen: chain-id verification, estimateGas with the dApp's calldata,
  // eth_call simulation) before the user can see what they would approve.
  // On a smart-account session, transactions and ERC-5792 batches are
  // quoted as one UserOperation through the bundler estimate instead.
  //
  // Whenever the inputs of the quote change (another item, account, chain
  // or a narrowed grant), the simulation override switch is cleared and the
  // quote restarts from initialTxQuote. That happens while rendering
  // (React's "adjust state when a prop changes" pattern, which also covers
  // the first render); the effect below only runs the asynchronous quote.
  // A smart-account quote goes out at most once (aa.ts
  // claimQuoteForSubmission): when an approval attempt returns with the
  // request still on the sheet (the bundler refused it, the fee rose, the
  // prompt was cancelled), this counter moves and the request is quoted
  // again, so the next Approve never re-sends the old figures.
  const [aaQuoteGeneration, setAaQuoteGeneration] = useState(0);
  const [quotedInputs, setQuotedInputs] = useState<{
    itemKey: string;
    address: string | null;
    caip2: string;
    grantKey: string;
    generation: number;
  } | null>(null);
  if (
    quotedInputs === null ||
    quotedInputs.itemKey !== item.key ||
    quotedInputs.address !== address ||
    quotedInputs.caip2 !== evmChain.caip2 ||
    quotedInputs.grantKey !== permissionGrantKey ||
    quotedInputs.generation !== aaQuoteGeneration
  ) {
    setQuotedInputs({
      itemKey: item.key,
      address,
      caip2: evmChain.caip2,
      grantKey: permissionGrantKey,
      generation: aaQuoteGeneration,
    });
    setOverrideSimulation(false);
    setTxQuote(initialTxQuote(item, address, permissionGrant));
  }

  useEffect(() => {
    if (item.type === 'request' && item.parsed.kind === 'permissions') {
      const smart = item.smart;
      const grant = permissionGrant;
      // initialTxQuote already showed the refusal.
      if (!smart || !grant) return;
      let cancelled = false;
      (async (): Promise<TxQuoteState> => {
        const loaded = await loadAaBundle(smart.accountIndex);
        if (!loaded) {
          throw new Error(
            'No verified smart-account configuration exists for the active chain any more ' +
              '(Settings → Account Abstraction).',
          );
        }
        if (
          loaded.bundle.accountType !== 'kernel-v3.3' ||
          loaded.bundle.accountType !== smart.accountType ||
          loaded.bundle.factory.toLowerCase() !== smart.factory.toLowerCase()
        ) {
          throw new Error(
            'The smart-account settings changed since this connection was made, so no session can be ' +
              'installed into the connected account. Reconnect the dApp.',
          );
        }
        const { install, quote } = await prepareSessionInstall(loaded.bundle, smart.owner, smart.address, grant);
        return {
          status: 'ready-permission',
          quote,
          bundle: loaded.bundle,
          url: loaded.url,
          owner: smart.owner,
          install,
          grant,
        };
      })().then(
        (r) => {
          if (!cancelled) setTxQuote(r);
        },
        (e) => {
          if (!cancelled) setTxQuote({ status: 'error', message: e instanceof Error ? e.message : String(e) });
        },
      );
      return () => {
        cancelled = true;
      };
    }
    // No quote needed, or a refusal initialTxQuote already showed.
    if (
      item.type !== 'request' ||
      (item.parsed.kind !== 'transaction' && item.parsed.kind !== 'calls')
    ) {
      return;
    }
    if (!address) return;
    let cancelled = false;
    if (item.smart) {
      const smart = item.smart;
      const txs: WcTxParams[] =
        item.parsed.kind === 'calls' ? item.parsed.batch.calls : [item.parsed.tx];
      (async (): Promise<TxQuoteState> => {
        const loaded = await loadAaBundle(smart.accountIndex);
        if (!loaded) {
          throw new Error(
            'No verified smart-account configuration exists for the active chain any more ' +
              '(Settings → Account Abstraction).',
          );
        }
        if (
          loaded.bundle.accountType !== smart.accountType ||
          loaded.bundle.factory.toLowerCase() !== smart.factory.toLowerCase()
        ) {
          throw new Error(
            'The smart-account settings changed since this connection was made, so this ' +
              'request cannot be sent from the connected smart account. Reconnect the dApp.',
          );
        }
        const quote = await prepareAaCalls(
          loaded.bundle,
          smart.owner,
          txs.map((t) => ({ to: t.to, value: t.valueWei, data: t.data })),
        );
        if (quote.sender.toLowerCase() !== smart.address.toLowerCase()) {
          throw new Error(
            `The configured smart account is ${quote.sender}, not the connected ${smart.address}. ` +
              'Reconnect the dApp.',
          );
        }
        return { status: 'ready-aa', quote, bundle: loaded.bundle, url: loaded.url, owner: smart.owner };
      })().then(
        (r) => {
          if (!cancelled) setTxQuote(r);
        },
        (e) => {
          if (!cancelled) {
            const { title, detail } =
              describeAaError(e, { accountType: smart.accountType as AaAccountType, deployed: null }) ?? {
                title: t('wc.error.bundlerEstimate'),
                detail: e instanceof Error ? e.message : String(e),
              };
            setTxQuote({ status: 'error', message: `${title}\n${detail}` });
          }
        },
      );
      return () => {
        cancelled = true;
      };
    }
    // Batches outside smart-account sessions: initialTxQuote showed the refusal.
    if (item.parsed.kind !== 'transaction') return;
    const { tx } = item.parsed;
    // The EVM slot resolves to the active network (Sepolia in test mode);
    // the quote verifies the endpoint's eth_chainId against the same active
    // profile, fails over once on a transport failure of a default
    // endpoint, and names the endpoint that answered.
    quoteWcTransaction(tx, address, evmChain.caip2).then(
      (r) => {
        if (!cancelled) setTxQuote({ status: 'ready', quote: r.quote, url: r.url, from: r.from });
      },
      (e) => {
        if (!cancelled) {
          const { title, detail } = describeSendError(e, evmChain.displaySymbol, evmChain.displaySymbol);
          setTxQuote({ status: 'error', message: `${title}\n${detail}` });
        }
      },
    );
    return () => {
      cancelled = true;
    };
    // Everything the quote reads. `item` is the queue's object for one
    // request: the controller pushes it once and never replaces it
    // (wc-controller.ts), so its identity changes exactly when the request
    // does. `permissionGrant` changes when the user narrows an ERC-7715
    // grant, which must re-quote the install. `loadAaBundle` is a
    // useCallback in WalletConnectContext that changes only with the active
    // chain. `aaQuoteGeneration` moves after an approval attempt that left
    // the request on the sheet, so a used-up smart-account quote is replaced.
    // The in-render reset above (quotedInputs) clears the override and the
    // old quote on the same changes.
  }, [item, address, evmChain.caip2, evmChain.displaySymbol, permissionGrant, loadAaBundle, aaQuoteGeneration]);

  // Approval-time quote pinning for regular-account transactions: the
  // quote is one endpoint's answer, and the wallet may have moved to
  // another endpoint (a failover elsewhere, or a Settings change) while the
  // sheet was open. The dApp's request is still pending, so instead of
  // refusing, the sheet re-quotes on the endpoint now in use, shows the
  // refreshed numbers with WC_REQUOTED_NOTE and clears the simulation
  // override (it was given for the old simulation); the user then approves
  // the new quote, whose eth_call gate, balance-change preview and risk
  // checks all ran against its own endpoint. Nothing is signed in between.
  // The provider re-checks once more after the biometric gate.
  const [requoting, setRequoting] = useState(false);
  // Phase 27 item 2: smart-account requests' busy state while the checks before the device prompt run.
  const prePrompt = usePrePromptGuard();
  // The item on screen, for dropping a re-quote that finishes after the
  // sheet moved on to another request.
  const currentItemKey = useRef(item.key);
  useEffect(() => {
    currentItemKey.current = item.key;
  }, [item.key]);
  /**
   * Approve on a request. A smart-account request (one the provider runs
   * checkAaQuoteBeforeApproval for) runs under the pre-prompt guard, as on
   * the Lend screen: from the tap until the attempt returns the request's
   * buttons give way to the busy indicator, a second tap starts nothing,
   * and the line says what runs before the device prompt (the provider
   * moves the stage). Other requests run as before, with no guard or line.
   */
  const approveRequestTap = () => {
    if (!endReachedNow() || earlierAnswerRunning) return;
    if (item.type !== 'proposal' && item.smart && (txQuote?.status === 'ready-aa' || txQuote?.status === 'ready-permission')) {
      void prePrompt.guard.run((step) => approveRequest(step));
    } else {
      void approveRequest();
    }
  };
  const approveRequest = async (prePromptStep?: PrePromptStep) => {
    if (
      txQuote?.status === 'ready' &&
      item.type === 'request' &&
      item.parsed.kind === 'transaction' &&
      !item.smart
    ) {
      const key = item.key;
      const { tx } = item.parsed;
      setRequoting(true);
      try {
        const result = await requoteWcTransactionIfMoved(txQuote, tx, evmChain.caip2);
        if (currentItemKey.current !== key) return;
        if (result.moved) {
          setOverrideSimulation(false);
          setTxQuote({ status: 'ready', ...result.next, note: WC_REQUOTED_NOTE });
          return;
        }
      } catch (e) {
        if (currentItemKey.current !== key) return;
        const { title, detail } = describeSendError(e, evmChain.displaySymbol, evmChain.displaySymbol);
        setOverrideSimulation(false);
        setTxQuote({
          status: 'error',
          message: t('wc.requote.failed', { title, detail }),
        });
        return;
      } finally {
        setRequoting(false);
      }
    }
    const key = item.key;
    const smartQuote = txQuote?.status === 'ready-aa' || txQuote?.status === 'ready-permission';
    await onApprove(txQuote, overrideSimulation, undefined, messageSigner, identityAck, prePromptStep);
    // Still the same request on the sheet: the attempt did not complete it.
    if (smartQuote && currentItemKey.current === key) setAaQuoteGeneration((g) => g + 1);
  };

  // What every request body puts around its own content and buttons
  // (ApprovalFrame): the identity banner and the imported-key notice at the
  // top of the scrolling content, and the busy line under the buttons in the
  // footer, so that it is on screen whenever it appears.
  const frame: ApprovalFrameSlots = {
    itemKey: item.key,
    top: (
      <>
        <IdentityBanner identity={item.identity} acknowledged={identityAck} setAcknowledged={setIdentityAck} theme={theme} />
        <ImportedKeyNotice show={importedKey} />
      </>
    ),
    // Once the device prompt has approved, the line says so while the signing key is prepared ('approved',
    // pre-prompt-guard.ts afterDeviceApproval); once the provider holds the request (busy) it is gone.
    after: <PrePromptCheckNote stage={busy ? 'idle' : prePrompt.stage} />,
    waitLine,
    reachLine,
    observe: observeContent,
  };

  // For a screen reader (pass p33-25a findings 1 and 2): the screen behind is
  // hidden while the sheet is shown (WalletConnectContext.tsx, a11y.ts
  // behindSheetA11yProps), and on iOS the backdrop is also a modal view, so
  // VoiceOver ignores the views beside it (accessibilityViewIsModal; react-native
  // 0.86.3 RCTViewComponentView.mm sets the native property; Android has no
  // such property and relies on the hiding alone). Nothing is drawn differently.
  return (
    <View style={styles.backdrop} accessibilityViewIsModal>
      <View style={[styles.card, { backgroundColor: theme.background, borderColor: theme.border }]}>
        {item.type === 'proposal' ? (
          <ProposalBody
            frame={frame}
            event={item.event}
            summary={item.summary}
            address={address}
            accountLabel={accountLabel}
            theme={theme}
            busy={busy}
            activeChain={evmChain.caip2}
            smartOption={smartOption}
            approveLocked={approveLocked}
            onApprove={(connectAs) => {
              if (endReachedNow() && !earlierAnswerRunning) void onApprove(null, false, connectAs, undefined, identityAck);
            }}
            onReject={onReject}
          />
        ) : (
          <RequestBody
            frame={frame}
            item={item}
            smart={item.smart}
            dappName={dappName}
            accountLabel={accountLabel}
            theme={theme}
            busy={busy || requoting || prePrompt.stage !== 'idle'}
            evmChain={evmChain}
            txQuote={txQuote}
            overrideSimulation={overrideSimulation}
            setOverrideSimulation={setOverrideSimulation}
            permissionGrant={permissionGrant}
            setPermissionGrant={setPermissionGrant}
            messageSigner={messageSigner}
            setMessageSigner={setMessageSigner}
            approveLocked={approveLocked}
            onApprove={approveRequestTap}
            onReject={onReject}
          />
        )}
      </View>
    </View>
  );
}

/** The ids of the footer line that says why the approving button cannot be pressed yet. */
const REACH_LINE_IDS = {
  end: 'wc.reach.end',
  top: 'wc.reach.top',
  both: 'wc.reach.both',
} as const;

/** What the sheet hands every request body for its frame (see ApprovalFrame). */
interface ApprovalFrameSlots {
  /** The request's key. The scroll view is keyed by it, so every request opens at its top. */
  itemKey: string;
  /** Shown first in the scrolling content. */
  top: React.ReactNode;
  /** Shown last in the footer, under the buttons. */
  after: React.ReactNode;
  /** That an earlier answer is still being carried out, so nothing can be approved yet; shown first in the footer; null otherwise. */
  waitLine: string | null;
  /** Why the approving button cannot be pressed yet, shown above the buttons; null when it can or while measuring. */
  reachLine: string | null;
  /** Hands each measurement of the scroll view to the sheet (wallet/approval-reach.ts). */
  observe: (observation: ReachObservation) => void;
}

/**
 * Marks the part of a request body that belongs in the footer: its buttons,
 * or the busy indicator that replaces them. It must be a direct child of
 * ApprovalFrame, which takes its children out and draws them in the footer;
 * rendered anywhere else it draws nothing.
 */
const ApprovalFooter: React.FC<{ children: React.ReactNode }> = () => null;

function isApprovalFooter(node: React.ReactNode): node is React.ReactElement<{ children: React.ReactNode }> {
  return React.isValidElement(node) && node.type === ApprovalFooter;
}

/**
 * The layout of every request on the sheet (slice p32-1k): the request's
 * content scrolls, and below it, inside the card and outside the scroll view,
 * a footer holds the line that says why the approving button cannot be
 * pressed yet, the request's buttons (its ApprovalFooter child) and the busy
 * line. The footer is not laid over the content: the card is a column with a
 * maximum height, the scroll view shrinks to the room the footer leaves
 * (React Native's ScrollView has flexShrink 1, react-native 0.86.3
 * Libraries/Components/ScrollView/ScrollView.js styles.baseVertical), so the
 * content's last line can always be scrolled into view above the footer. The
 * footer's bottom padding adds the bottom safe-area inset
 * (react-native-safe-area-context 5.7.0 useSafeAreaInsets), because the app
 * draws edge to edge under Android's navigation bar and iOS's home indicator.
 *
 * The frame draws the request's title, as a heading, first in the content
 * after the frame's top (the origin line and the imported-key notice), and
 * provides it to that first line, which says it when the sheet opens
 * (IdentityBanner; pass p33-25a finding 1).
 *
 * The scroll view reports its own height (onLayout), its content's height
 * (onContentSizeChange, which React Native measures with an onLayout on the
 * content container, ScrollView.js _handleContentOnLayout) and every scroll
 * offset (onScroll with scrollEventThrottle 16, which the type file says
 * disables throttling, ScrollView.d.ts scrollEventThrottle) to the sheet,
 * which decides from them whether the approving button may be pressed.
 */
function ApprovalFrame({ frame, title, children }: { frame: ApprovalFrameSlots; title: string; children: React.ReactNode }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const parts = React.Children.toArray(children);
  const footer = parts.filter(isApprovalFooter);
  const content = parts.filter((part) => !isApprovalFooter(part));
  const { observe } = frame;
  return (
    <SheetContexts title={title}>
      <ScrollView
        key={frame.itemKey}
        contentContainerStyle={styles.content}
        scrollEventThrottle={16}
        onLayout={(e) => observe({ kind: 'viewport', height: e.nativeEvent.layout.height })}
        onContentSizeChange={(_width, height) => observe({ kind: 'content', height })}
        onScroll={(e) => observe({ kind: 'scroll', offset: e.nativeEvent.contentOffset.y })}
      >
        {frame.top}
        <Text accessibilityRole="header" style={[styles.modalTitle, { color: theme.text }]}>{title}</Text>
        {content}
      </ScrollView>
      <View style={[styles.footer, { borderColor: theme.border, paddingBottom: FOOTER_PADDING + insets.bottom }]}>
        {frame.waitLine !== null ? (
          <Text style={[styles.hint, { color: theme.text }]}>{frame.waitLine}</Text>
        ) : null}
        {frame.reachLine !== null ? (
          <Text style={[styles.hint, { color: theme.text }]}>{frame.reachLine}</Text>
        ) : null}
        {footer.map((part) => (
          <React.Fragment key={part.key}>{part.props.children}</React.Fragment>
        ))}
        {frame.after}
      </View>
    </SheetContexts>
  );
}

/**
 * The request's title, as ApprovalFrame draws it, for the sheet's first line
 * (IdentityBanner), which says it when the sheet opens. Null outside a frame.
 */
const SheetTitleContext = createContext<string | null>(null);

/**
 * What a request's frame provides to everything drawn in it: its title
 * (SheetTitleContext) and that every warning box in it is spoken "Warning: "
 * and its sentence (components.tsx WarningSpeechContext; pass p33-25a
 * finding 4). Neither changes what is drawn.
 */
function SheetContexts({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <SheetTitleContext.Provider value={title}>
      <WarningSpeechContext.Provider value={true}>{children}</WarningSpeechContext.Provider>
    </SheetTitleContext.Provider>
  );
}

/**
 * The approving button of every request on the sheet (Approve connection,
 * Sign, Approve & send, Approve & send batch, Grant & install), drawn in the
 * footer by its body exactly as before: the same title, the same handler and
 * the same `disabled`, which this component passes on untouched. Whether the
 * button may be pressed is decided by the sheet alone (approveLocked, the
 * rule of slice p32-1k, and each body's own conditions), for every user alike.
 *
 * What it adds is for a screen reader (pass p33-25a finding 3). While the
 * button is held back and the footer shows why (the frame's waitLine and
 * reachLine), its spoken label is its title followed by those lines
 * (a11y.ts approveButtonSpokenLabel), and otherwise its title alone, always
 * handed to Button as an explicit label so that a label of an ended hold is
 * replaced and never left on the view (slice p33-25d: pass p33-25c heard a
 * released button still spoken with the reason); its held-back state itself is spoken
 * from accessibilityState disabled, which Button already sets. When it
 * becomes available after such a hold, that is said once
 * (createAvailabilityAnnouncer), queued behind any speech on iOS (the queue
 * option, react-native 0.86.3 RCTAccessibilityManager.mm); Android has no
 * such option (AccessibilityInfo.js announceForAccessibilityWithOptions
 * ignores it there), so whether TalkBack lets the sentence interrupt the
 * item being read is not established offline.
 */
function ApproveButton({
  frame,
  title,
  onPress,
  disabled,
}: {
  frame: ApprovalFrameSlots;
  title: string;
  onPress: () => void;
  disabled: boolean;
}) {
  const { localize } = useI18n();
  const shownTitle = localize(title);
  const reasons = [frame.waitLine, frame.reachLine];
  const reasonShown = disabled && reasons.some((reason) => reason !== null);
  const spokenLabel = approveButtonSpokenLabel(shownTitle, disabled, reasons);
  const available = t('wc.approve.available', { button: shownTitle });
  const announcer = useRef<AvailabilityAnnouncer | null>(null);
  useEffect(() => {
    const created = createAvailabilityAnnouncer({
      announce: (message) => AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true }),
    });
    announcer.current = created;
    return () => {
      created.dispose();
      if (announcer.current === created) announcer.current = null;
    };
  }, []);
  useEffect(() => {
    announcer.current?.update({ disabled, reasonShown, message: available });
  }, [disabled, reasonShown, available]);
  return (
    <Button
      title={title}
      onPress={onPress}
      disabled={disabled}
      accessibilityLabel={spokenLabel}
    />
  );
}

/** The footer's top padding, and its bottom padding above the bottom safe-area inset. */
const FOOTER_PADDING = 16;

// The sent view's content (WcSentResult) and its sentences live in
// wallet/wc-sent.ts, which the check scripts load directly.
export type { WcSentResult } from '../wallet/wc-sent';

/**
 * The WalletConnect sent view: the hashes of what was sent and the private
 * note field (TransactionNoteField, the same one as on Send, Swap and
 * Sessions). A note for an operation whose bundle transaction is not yet
 * known is kept under the UserOperation hash; Activity finds it through the
 * decoded row (notes.ts findNote). The hardware back button closes the view
 * like Done, which saves a typed note.
 */
export function WcSentView({ result, onDone }: { result: WcSentResult; onDone: () => void }) {
  useI18n();
  const theme = useTheme();
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onDone();
      return true;
    });
    return () => sub.remove();
  }, [onDone]);
  // As the request sheet: a modal view for VoiceOver; the screen behind is hidden by WalletConnectContext.tsx.
  return (
    <View style={styles.backdrop} accessibilityViewIsModal>
      <View style={[styles.card, { backgroundColor: theme.background, borderColor: theme.border }]}>
        <ScrollView key={result.key} contentContainerStyle={styles.content} {...NOTE_VIEW_SCROLL_PROPS}>
          <Text accessibilityRole="header" style={[styles.modalTitle, { color: result.outcomeUnknown ? theme.warningText : theme.success }]}>{result.title}</Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{result.dappName === WC_UNKNOWN_DAPP_NAME ? t('wc.sent.forUnknown') : t('wc.sent.for', { name: result.dappName })}</Text>
          {result.detail ? <Text style={[styles.hint, { color: theme.text }]}>{result.detail}</Text> : null}
          {result.txid ? (
            <>
              <Text accessibilityLabel={tx('Transaction')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Transaction</T></Text>
              <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <Text selectable style={[styles.monoText, { color: theme.text }]}>
                  {result.txid}
                </Text>
              </View>
            </>
          ) : null}
          {result.userOpHash ? (
            <>
              <Text accessibilityLabel={tx('UserOperation hash')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>UserOperation hash</T></Text>
              <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <Text selectable style={[styles.monoText, { color: theme.text }]}>
                  {result.userOpHash}
                </Text>
              </View>
              {/* Pass p28-emu2: one sentence, only when the gas limits came from the estimate checked before approval. */}
              <GasStandInNote userOpHash={result.userOpHash} />
            </>
          ) : null}
          {result.receiptState === 'pending' ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>{WC_SENT_PENDING_LINE}</T></Text>
          ) : null}
          {result.receiptState === 'timeout' ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>{WC_SENT_TIMEOUT_LINE}</T></Text>
          ) : null}
          {result.receiptState === 'found' ? (
            result.success === false ? (
              <WarningBox>{WC_SENT_REVERTED_LINE}</WarningBox>
            ) : (
              <Text style={[styles.simulationOk, { color: theme.success }]}>
                {result.success === true ? t('send.aa.included.succeeded') : t('send.aa.included')}
              </Text>
            )
          ) : null}
          <TransactionNoteField
            key={result.key}
            network={result.network}
            txid={result.txid}
            userOpHash={result.userOpHash}
          />
          <Button title="Done" onPress={() => dismissKeyboardThenClose(onDone)} />
        </ScrollView>
      </View>
    </View>
  );
}

function ProposalBody({
  frame,
  event,
  summary,
  address,
  accountLabel,
  theme,
  busy,
  activeChain,
  smartOption,
  approveLocked,
  onApprove,
  onReject,
}: {
  frame: ApprovalFrameSlots;
  event: { id: number; params: unknown };
  summary: WcProposalSummary;
  address: string | null;
  accountLabel: string | null;
  theme: Theme;
  busy: boolean;
  /** CAIP-2 id of the active EVM chain (mainnet or Sepolia test mode). */
  activeChain: string;
  smartOption: () => Promise<SmartAccountOption | null>;
  /**
   * True while the WalletConnect Verify risk switch is required and off, or while the whole request has
   * not been on screen since it opened or last changed (slice p32-1k, wallet/approval-reach.ts).
   */
  approveLocked: boolean;
  onApprove: (connectAs: ConnectAs) => void;
  onReject: () => void;
}) {
  // Smart-account choice (phase 7 item 3): offered only when a verified AA
  // configuration exists for the active chain. undefined = still resolving.
  const [smart, setSmart] = useState<SmartAccountOption | null | undefined>(undefined);
  const [smartError, setSmartError] = useState<string | null>(null);
  const [connectAs, setConnectAs] = useState<ConnectAs>('eoa');
  useEffect(() => {
    let cancelled = false;
    smartOption().then(
      (option) => {
        if (!cancelled) setSmart(option);
      },
      (e) => {
        if (!cancelled) {
          setSmart(null);
          setSmartError(e instanceof Error ? e.message : String(e));
        }
      },
    );
    return () => {
      cancelled = true;
    };
    // smartOption is a useCallback in WalletConnectContext over the active
    // account and chain, so it changes exactly when the smart-account answer
    // can change; event.id, activeChain and address re-resolve it for a new
    // proposal or a switch while the sheet is open.
  }, [event.id, activeChain, address, smartOption]);
  const asSmart = connectAs === 'smart' && smart;
  // Recomputed against the CURRENT active chain, so the sheet always shows
  // what approving would actually do right now.
  const decision = useMemo(
    () =>
      asSmart
        ? decideProposal(event.params, smart.address, activeChain, smartAccountMethodsFor(smart.accountType))
        : decideProposal(event.params, address ?? '', activeChain, WC_SUPPORTED_METHODS),
    [event, address, activeChain, asSmart, smart],
  );
  return (
    <ApprovalFrame frame={frame} title={tx('Connection request')}>
      <Field label="dApp" value={summary.name} theme={theme} />
      {summary.url ? <Field label="URL" value={summary.url} theme={theme} /> : null}
      {summary.description ? (
        <Field label="Description" value={summary.description} theme={theme} />
      ) : null}
      <Field
        label="Requested chains"
        value={
          [...summary.requiredChains, ...summary.optionalChains].join(', ') || tx('none specified')
        }
        theme={theme}
      />
      <Field
        label="Requested methods"
        value={summary.methods.join(', ') || tx('none specified')}
        theme={theme}
      />
      {smart === undefined ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>Checking for a smart account…</T></Text>
      ) : smart ? (
        <>
          <Text accessibilityLabel={tx('Connect as')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Connect as</T></Text>
          <Button
            title={connectAs === 'eoa' ? '✓ Regular account (EOA)' : 'Regular account (EOA)'}
            variant={connectAs === 'eoa' ? 'primary' : 'secondary'}
            onPress={() => setConnectAs('eoa')}
            disabled={busy}
          />
          <Button
            title={
              connectAs === 'smart'
                ? `✓ ${t('wc.proposal.smartChoice', { type: aaAccountTypeLabel(smart.accountType) })}`
                : t('wc.proposal.smartChoice', { type: aaAccountTypeLabel(smart.accountType) })
            }
            variant={connectAs === 'smart' ? 'primary' : 'secondary'}
            onPress={() => setConnectAs('smart')}
            disabled={busy}
          />
          {connectAs === 'smart' ? (
            <>
              <Field label="Smart account address" value={smart.address} monoValue theme={theme} />
              <Text style={[styles.hint, { color: theme.textMuted }]}>
                <T>The dApp sees the smart account (it may not be deployed yet — that is fine; it deploys with its first transaction). Transactions and batches (ERC-5792) run as UserOperations paid from the smart account.</T>{' '}
                {smart.signsMessages
                  ? tx('Messages and logins are signed with ERC-1271 by the smart account (ERC-6492-wrapped while it is not deployed); dApps that only accept plain account signatures will reject them.')
                  : ''}
              </Text>
              {!smart.signsMessages ? (
                <WarningBox>
                  This smart account type (SimpleAccount) cannot sign messages: it has no
                  ERC-1271 support. Logins (sign-in with Ethereum) and every message or
                  typed-data signature request from this dApp will be refused. Connect with
                  the regular account if the dApp needs signatures.
                </WarningBox>
              ) : null}
            </>
          ) : null}
        </>
      ) : smartError ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t('wc.proposal.smartUnavailable', { error: smartError })}
        </Text>
      ) : null}
      {decision.ok ? (
        <>
          <Field label="Will connect on" value={describeChain(activeChain)} theme={theme} />
          {asSmart ? (
            <Field
              label="Will connect"
              value={accountLabel ? t('wc.proposal.willConnectSmartOwner', { address: smart.address, owner: accountLabel }) : t('wc.proposal.willConnectSmart', { address: smart.address })}
              theme={theme}
            />
          ) : accountLabel ? (
            <Field label="Will connect account" value={accountLabel} theme={theme} />
          ) : null}
          {decision.droppedChains.length > 0 ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              {t('wc.proposal.alsoOffered', { chains: decision.droppedChains.map(describeChain).join(', ') })}
            </Text>
          ) : null}
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Approving shares this account&apos;s Ethereum address with this dApp and
            lets it send signature and transaction requests. The connection
            stays bound to this account: while another account is active, its
            requests are declined. Every request still needs your explicit
            approval here — nothing is ever signed automatically.</T>
          </Text>
        </>
      ) : (
        <WarningBox>{decision.reason}</WarningBox>
      )}
      <ApprovalFooter>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : decision.ok ? (
          <>
            <ApproveButton
              frame={frame}
              title="Approve connection"
              onPress={() => onApprove(asSmart ? 'smart' : 'eoa')}
              disabled={smart === undefined || approveLocked}
            />
            <Button title="Reject" variant="secondary" onPress={onReject} />
          </>
        ) : (
          <Button title="Decline" variant="secondary" onPress={onReject} />
        )}
      </ApprovalFooter>
    </ApprovalFrame>
  );
}

function RequestBody({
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
    const { typedData } = parsed;
    return (
      <ApprovalFrame frame={frame} title={tx('Sign typed data')}>
        <Field label="From dApp" value={dappName} theme={theme} />
        <SigningAccountRows smart={smart} accountLabel={accountLabel} messageSigner={messageSigner} theme={theme} />
        <TypedDataSummaryCard typedData={typedData} signer={item.address} evmChain={evmChain} theme={theme} />
        <Text accessibilityRole="header" accessibilityLabel={tx('Exactly what is signed')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Exactly what is signed</T></Text>
        {typedData.domain.name ? (
          <Field label="Signing domain" value={typedData.domain.name} theme={theme} />
        ) : null}
        {typedData.domain.verifyingContract ? (
          <Field
            label="Verifying contract"
            value={typedData.domain.verifyingContract}
            monoValue
            theme={theme}
          />
        ) : null}
        <Field label="Type" value={typedData.primaryType} theme={theme} />
        <Text accessibilityLabel={tx('Message')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Message</T></Text>
        <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text selectable style={[styles.monoText, { color: theme.text }]}>
            {JSON.stringify(typedData.message, null, 2)}
          </Text>
        </View>
        {smart ? <SmartSigningNote smart={smart} theme={theme} /> : null}
        {smart ? (
          <PasskeySignerChoice smart={smart} theme={theme} signer={messageSigner} setSigner={setMessageSigner} />
        ) : null}
        <WarningBox>
          Typed-data signatures can authorize on-chain actions later (token
          permits, orders). Only approve if you understand what this dApp
          does with it.
        </WarningBox>
        <ApprovalFooter>
          {busy ? (
            <ActivityIndicator color={theme.accent} />
          ) : (
            <>
              <ApproveButton frame={frame} title="Sign" onPress={onApprove} disabled={approveLocked} />
              <Button title="Reject" variant="secondary" onPress={onReject} />
            </>
          )}
        </ApprovalFooter>
      </ApprovalFrame>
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

  // Transaction request (EOA session) — the same confirm presentation as the Send screen.
  const quoteReady = txQuote?.status === 'ready';
  const simulationFailed = quoteReady && !txQuote.quote.simulation.ok;
  const approveBlocked = !quoteReady || (simulationFailed && !overrideSimulation);
  // OP-stack networks: the layer 1 data fee reserve inside fee/total, shown
  // as its own line like the Send screen does.
  const opStackLines = quoteReady
    ? wcOpStackFeeLines(txQuote.quote.opStack, (wei) => `${formatUnits(wei, 18, 18)} ${evmChain.displaySymbol}`)
    : null;
  return (
    <ApprovalFrame frame={frame} title={tx('Transaction request')}>
      {evmChain.testnet ? (
        <View style={[styles.mainnetBadge, { backgroundColor: theme.testnetFill, borderColor: theme.testnetFill }]}>
          <Text style={[styles.mainnetBadgeText, { color: theme.onTestnetFill }]}>
            {t('send.badge.testnet', { label: evmChain.label })}
          </Text>
        </View>
      ) : (
        <View
          style={[
            styles.mainnetBadge,
            { backgroundColor: theme.dangerSurface, borderColor: theme.danger },
          ]}
        >
          <Text style={[styles.mainnetBadgeText, { color: theme.danger }]}>
            {t('send.badge.mainnet', { label: 'Ethereum' })}
          </Text>
        </View>
      )}
      <Field label="From dApp" value={dappName} theme={theme} />
      {accountLabel ? <Field label="Sending account" value={accountLabel} theme={theme} /> : null}
      {parsed.kind === 'transaction' ? (
        <TxFields tx={parsed.tx} evmChain={evmChain} theme={theme} />
      ) : null}
      {txQuote?.status === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Fetching fee quote and simulating…</T>
          </Text>
        </View>
      ) : null}
      {txQuote?.status === 'error' ? <WarningBox>{txQuote.message}</WarningBox> : null}
      {quoteReady ? (
        <>
          {txQuote.note ? (
            <Text accessibilityLiveRegion="polite" style={[styles.hint, { color: theme.textMuted }]}>
              {txQuote.note}
            </Text>
          ) : null}
          <Field
            label="Max network fee"
            value={`${formatUnits(txQuote.quote.fee, 18, 18)} ${evmChain.displaySymbol}`}
            theme={theme}
          />
          {opStackLines ? (
            <>
              {opStackLines.rows.map((row) => (
                <Field key={row.label} label={row.label} value={row.value} theme={theme} />
              ))}
              <Text style={[styles.hint, { color: theme.textMuted }]}>{opStackLines.note}</Text>
            </>
          ) : null}
          <Field
            label="Total (worst case)"
            value={`${formatUnits(txQuote.quote.total, 18, 18)} ${evmChain.displaySymbol}`}
            theme={theme}
          />
          <BalanceChangePreview
            url={txQuote.url}
            request={{
              from: txQuote.from,
              to: txQuote.quote.to,
              value: txQuote.quote.amount,
              ...(txQuote.quote.data ? { data: txQuote.quote.data } : {}),
            }}
          />
          {/* Slice p32-1j: for a plain transfer(recipient, amount) call, the recipient too (dappCallRiskTarget). */}
          <RiskWarnings
            url={txQuote.url}
            wallet={txQuote.from}
            {...dappCallRiskTarget({ to: txQuote.quote.to, value: txQuote.quote.amount, data: txQuote.quote.data })}
            transfersSubmittedByOthers={false}
          />
          <SpendingPolicyNotice owner={txQuote.from} quote={txQuote.quote} from={txQuote.from} />
          {txQuote.quote.simulation.ok ? (
            <Text style={[styles.simulationOk, { color: theme.success }]}>
              <T>Pre-flight simulation passed (eth_call).</T>
            </Text>
          ) : (
            <>
              <WarningBox>
                {t('wc.tx.simFailed', { reason: txQuote.quote.simulation.ok === false ? txQuote.quote.simulation.reason : '' })}
              </WarningBox>
              <View style={styles.overrideRow}>
                <Switch {...switchColors(theme)} value={overrideSimulation} onValueChange={setOverrideSimulation} accessibilityLabel={t('send.anyway')} />
                <Text style={[styles.overrideLabel, { color: theme.text }]}>
                  <T>Send anyway (I understand it will probably fail)</T>
                </Text>
              </View>
            </>
          )}
        </>
      ) : null}
      <ApprovalFooter>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <>
            <ApproveButton frame={frame} title="Approve & send" onPress={onApprove} disabled={approveBlocked || approveLocked} />
            <Button title="Reject" variant="secondary" onPress={onReject} />
          </>
        )}
      </ApprovalFooter>
    </ApprovalFrame>
  );
}

/**
 * Approve-gate for a transaction request, shared by the sheet's button
 * state and the provider's approve handler (defense in depth: the handler
 * refuses even if a stale render let the press through).
 */
export function txApprovalAllowed(txQuote: TxQuoteState | null, overrideSimulation: boolean): boolean {
  // Smart-account path: a ready quote means the bundler's estimate (its
  // simulation of the whole operation) passed; there is no override.
  if (txQuote?.status === 'ready-aa' || txQuote?.status === 'ready-permission') return true;
  if (txQuote?.status !== 'ready') return false;
  return txQuote.quote.simulation.ok || overrideSimulation;
}

/** To / amount / calldata rows for one call. */
function TxFields({
  tx,
  evmChain,
  theme,
  index,
}: {
  tx: WcTxParams;
  evmChain: EvmChainProfile;
  theme: Theme;
  /** "Call 2 of 3" prefix for batches. */
  index?: { n: number; of: number };
}) {
  const prefix = index ? `${t('staking.aa.call', { n: index.n, count: index.of })} · ` : '';
  return (
    <>
      <Field label={`${prefix}${t('send.row.to')}`} value={tx.to} monoValue theme={theme} />
      <Field
        label={`${prefix}${t('send.row.amount')}`}
        value={`${formatUnits(tx.valueWei, 18, 18)} ${evmChain.displaySymbol}`}
        theme={theme}
      />
      {tx.data.length > 0 ? (
        <Field
          label={`${prefix}${t('wc.tx.calldata', { bytes: tx.data.length })}`}
          value={truncateHex(tx.data)}
          monoValue
          theme={theme}
        />
      ) : null}
    </>
  );
}

/**
 * The note on message/typed-data requests of a smart-account session: the
 * ORIGINAL request is shown above, because Kernel's ERC-1271 wrapper means
 * the owner key itself signs only a hash.
 */
/**
 * Signer choice for a message request on a Kernel smart-account session:
 * shown only when this device installed a passkey on exactly the session's
 * smart account (on its chain) and the passkey gate is open. The account
 * key stays the default.
 */
function PasskeySignerChoice({
  smart,
  theme,
  signer,
  setSigner,
}: {
  smart: WcSmartBinding;
  theme: Theme;
  signer: MessageSigner;
  setSigner: (s: MessageSigner) => void;
}) {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let cancelled = false;
    if (smart.accountType !== 'kernel-v3.3' || !passkeyGateNow().ok) return;
    passkeyRecordForAccount(smart.chain, smart.address).then(
      (r) => {
        if (!cancelled) setAvailable(r !== null && r.localStatus === 'installed');
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [smart.accountType, smart.chain, smart.address]);
  if (!available) return null;
  return (
    <View style={{ gap: 6 }}>
      <Text accessibilityLabel={tx('Sign with')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Sign with</T></Text>
      <Button
        title={signer === 'owner' ? '✓ Account key (default)' : 'Account key (default)'}
        variant={signer === 'owner' ? 'primary' : 'secondary'}
        onPress={() => setSigner('owner')}
      />
      <Button
        title={signer === 'passkey' ? '✓ This phone’s passkey' : 'This phone’s passkey'}
        variant={signer === 'passkey' ? 'primary' : 'secondary'}
        onPress={() => setSigner('passkey')}
      />
      {signer === 'passkey' ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>The passkey signs as the smart account (ERC-1271 through the WebAuthn validator). A passkey
          prompt follows the approval.</T>
        </Text>
      ) : null}
    </View>
  );
}

/**
 * personal_sign approval (EIP-191). When the message is a Sign-In with
 * Ethereum (EIP-4361) request, a summary card with the site, account,
 * chain, statement, URI, nonce, times and resources comes first, with
 * warnings for a domain that does not match the requesting origin, a
 * different account or chain, an expired or not-yet-valid sign-in, and a
 * message that only imitates the format (logic in wallet/siwe.ts and
 * walletconnect.ts siweSheetState). Informational only: the exact message
 * stays below, the digest and the signing path are unchanged, and the Sign
 * button is never disabled by the card.
 */
function PersonalSignBody({
  frame,
  item,
  parsed,
  smart,
  dappName,
  accountLabel,
  theme,
  busy,
  messageSigner,
  setMessageSigner,
  approveLocked,
  onApprove,
  onReject,
}: {
  frame: ApprovalFrameSlots;
  item: { address: string; chain: string; identity?: WcDappIdentity };
  parsed: Extract<ParsedWcRequest, { kind: 'personal_sign' }>;
  smart: WcSmartBinding | null;
  dappName: string;
  accountLabel: string | null;
  theme: Theme;
  busy: boolean;
  messageSigner: MessageSigner;
  setMessageSigner: (signer: MessageSigner) => void;
  approveLocked: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  // The time is read again while the request is shown (wallet/approval-clock.ts),
  // so the relative times and the expired and not-yet-valid warnings stay true.
  // It changes only what the card shows: the identity gate that can lock the
  // Sign button comes from item.identity, computed when the request was queued.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => startApprovalClock(setNowMs), []);
  const siwe: SiweSheetState = useMemo(
    () => siweSheetState({ parsed, identity: item.identity, address: item.address, chain: item.chain, smart }, nowMs),
    [parsed, item.identity, item.address, item.chain, smart, nowMs],
  );
  return (
    <ApprovalFrame frame={frame} title={siwe.kind === 'siwe' ? siwe.summary.title : tx('Sign message')}>
      <Field label="From dApp" value={dappName} theme={theme} />
      <SigningAccountRows smart={smart} accountLabel={accountLabel} messageSigner={messageSigner} theme={theme} />
      {siwe.kind === 'siwe' ? <SiweSummaryCard state={siwe} theme={theme} /> : null}
      {siwe.kind === 'malformed' ? siwe.warnings.map((w) => <WarningBox key={w}>{w}</WarningBox>) : null}
      <Text accessibilityRole="header" accessibilityLabel={parsed.messageText !== null ? tx('Message (exactly what is signed)') : tx('Message (hex — not printable text)')} style={[styles.fieldLabel, { color: theme.textMuted }]}>
        {parsed.messageText !== null ? tx('Message (exactly what is signed)') : tx('Message (hex — not printable text)')}
      </Text>
      <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text selectable style={[styles.monoText, { color: theme.text }]}>
          {parsed.messageText ?? parsed.messageHex}
        </Text>
      </View>
      {smart ? <SmartSigningNote smart={smart} theme={theme} /> : null}
      {smart ? (
        <PasskeySignerChoice smart={smart} theme={theme} signer={messageSigner} setSigner={setMessageSigner} />
      ) : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        <T>Signing proves account ownership to the dApp (EIP-191). It costs
        nothing and moves no funds, but only sign messages from dApps you
        trust.</T>
      </Text>
      <ApprovalFooter>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <>
            <ApproveButton frame={frame} title="Sign" onPress={onApprove} disabled={approveLocked} />
            <Button title="Reject" variant="secondary" onPress={onReject} />
          </>
        )}
      </ApprovalFooter>
    </ApprovalFrame>
  );
}

/** The Sign-In with Ethereum card (EIP-4361): every field, then warnings and notes. */
function SiweSummaryCard({
  state,
  theme,
}: {
  state: Extract<SiweSheetState, { kind: 'siwe' }>;
  theme: Theme;
}) {
  const { summary } = state;
  return (
    <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
      <Text accessibilityRole="header" style={[styles.summaryTitle, { color: theme.text }]}><T>Sign-In with Ethereum (EIP-4361)</T></Text>
      {summary.rows.map((row) => (
        // One stop, the label and the whole value (as Field).
        <View key={row.label} accessible accessibilityLabel={spokenRowLabel(row.label, row.value)} style={[styles.fieldRow, { borderColor: theme.border }]}>
          <Text accessibilityLabel={row.label} style={[styles.fieldLabel, { color: theme.textMuted }]}>{row.label}</Text>
          <Text
            selectable
            importantForAccessibility="no"
            accessibilityElementsHidden
            style={[styles.fieldValue, { color: theme.text }, row.mono ? { fontFamily: mono, fontSize: typeScale.footnote.fontSize } : null]}
          >
            {row.value}
          </Text>
        </View>
      ))}
      {summary.resources.length > 0 ? (
        <View style={[styles.fieldRow, { borderColor: theme.border }]}>
          <Text accessibilityLabel={t('wc.siwe.resources', { count: summary.resources.length })} style={[styles.fieldLabel, { color: theme.textMuted }]}>
            {t('wc.siwe.resources', { count: summary.resources.length })}
          </Text>
          {summary.resources.map((r, i) => (
            <Text key={`${i}-${r}`} selectable style={[styles.monoText, { color: theme.text }]}>
              • {r}
            </Text>
          ))}
        </View>
      ) : null}
      {summary.warnings.map((w) => (
        <WarningBox key={w}>{w}</WarningBox>
      ))}
      {summary.notes.map((n) => (
        <Text key={n} style={[styles.hint, { color: theme.textMuted }]}>
          {n}
        </Text>
      ))}
    </View>
  );
}

/**
 * Who signs a message. On a smart-account connection the dApp receives a
 * signature of the smart account (see SmartSigningNote), so the smart
 * account is the signing account and the owner key, or the passkey when it
 * is chosen, is what signs for it: the rows read like the batch sheet's
 * ("Sending smart account", "Owner (signs)"). On a regular-account
 * connection the account signs itself, and the row is unchanged.
 */
function SigningAccountRows({
  smart,
  accountLabel,
  messageSigner,
  theme,
}: {
  smart: WcSmartBinding | null;
  accountLabel: string | null;
  messageSigner: MessageSigner;
  theme: Theme;
}) {
  if (!smart) {
    return accountLabel ? <Field label="Signing account" value={accountLabel} theme={theme} /> : null;
  }
  return (
    <>
      <Field label="Signing smart account" value={smart.address} monoValue theme={theme} />
      {accountLabel && messageSigner === 'passkey' ? (
        <Field label="Owner key" value={accountLabel} theme={theme} />
      ) : null}
      {accountLabel && messageSigner !== 'passkey' ? (
        <Field label="Owner (signs)" value={accountLabel} theme={theme} />
      ) : null}
    </>
  );
}

/**
 * The lines of the wallet_sendCalls annotators (wallet/wc-extensions.ts),
 * nothing when none is registered or none has anything to say.
 *
 * Where: directly under the account rows, above the calls, the fee, the
 * simulation and the risk warnings. The sheet's scroll view is keyed by the
 * request, so every request opens scrolled to the top and the line is on
 * screen when the sheet opens. The buttons stay in the footer below the
 * scrolling content (slice p32-1k), and Approve can be pressed only once the
 * whole content, this line included, has been on screen since the request
 * opened or last changed (wallet/approval-reach.ts).
 *
 * Informational only: what an annotator returns is shown as text and read
 * by nothing else. The time is read again every five seconds
 * (wallet/approval-clock.ts), so a line about an expiry changes while the
 * sheet is open.
 */
function SendCallsAnnotations({
  calls,
  topic,
  chain,
  account,
  owner,
  evmChain,
  theme,
}: {
  calls: readonly WcTxParams[];
  topic: string;
  chain: string;
  account: string;
  owner: string | null;
  evmChain: EvmChainProfile;
  theme: Theme;
}) {
  const { hideAmounts } = usePrefs();
  const active = hasSendCallsAnnotators();
  const [tracked, setTracked] = useState<TrackedTokenRef[]>([]);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    listTokens(evmChain.caip2).then(
      (list) => {
        if (!cancelled) setTracked(list);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [active, evmChain.caip2]);

  useEffect(() => {
    if (!active) return;
    return startApprovalClock((ms) => setNowSec(Math.floor(ms / 1000)));
  }, [active]);

  const lines: SendCallsAnnotation[] = useMemo(
    () =>
      active
        ? annotateSendCalls({
            calls: [...calls],
            connection: { topic, chain, account, owner },
            nowSec,
            trackedTokens: tracked,
            hidden: hideAmounts,
          })
        : [],
    [active, calls, topic, chain, account, owner, nowSec, tracked, hideAmounts],
  );
  if (lines.length === 0) return null;
  return (
    <>
      {lines.map((line, i) =>
        line.tone === 'warning' ? (
          <WarningBox key={`${i}-${line.text}`}>{line.text}</WarningBox>
        ) : (
          <View key={`${i}-${line.text}`} style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.hint, { color: theme.text }]}>{line.text}</Text>
          </View>
        ),
      )}
    </>
  );
}

function SmartSigningNote({ smart, theme }: { smart: WcSmartBinding; theme: Theme }) {
  return (
    <Text style={[styles.hint, { color: theme.textMuted }]}>
      {t('wc.smartSigning.note', {
        address: smart.address,
        wrapped: smart.accountType === 'kernel-v3.3' ? t('wc.smartSigning.wrapped') : '',
      })}
    </Text>
  );
}

/**
 * Smart-account transaction / ERC-5792 batch approval: every call listed,
 * the bundler-estimated fee, deployment state, the batch simulated as the
 * smart account in the balance-change preview. The bundler estimate is the
 * gate: approval is possible only once it succeeded.
 */
function SmartAccountTxBody({
  frame,
  parsed,
  smart,
  connection,
  dappName,
  accountLabel,
  theme,
  busy,
  evmChain,
  txQuote,
  approveLocked,
  onApprove,
  onReject,
}: {
  frame: ApprovalFrameSlots;
  parsed: ParsedWcRequest;
  smart: WcSmartBinding | null;
  /** The request's connection, for the wallet_sendCalls annotators. */
  connection: WcConnectionRef;
  dappName: string;
  accountLabel: string | null;
  theme: Theme;
  busy: boolean;
  evmChain: EvmChainProfile;
  txQuote: TxQuoteState | null;
  approveLocked: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const txs: WcTxParams[] =
    parsed.kind === 'calls' ? parsed.batch.calls : parsed.kind === 'transaction' ? [parsed.tx] : [];
  const batch = parsed.kind === 'calls';
  const ready = txQuote?.status === 'ready-aa' ? txQuote : null;
  return (
    <ApprovalFrame frame={frame} title={batch ? t(txs.length === 1 ? 'wc.batch.titleOne' : 'wc.batch.titleMany', { count: txs.length }) : tx('Transaction request')}>
      {evmChain.testnet ? (
        <View style={[styles.mainnetBadge, { backgroundColor: theme.testnetFill, borderColor: theme.testnetFill }]}>
          <Text style={[styles.mainnetBadgeText, { color: theme.onTestnetFill }]}>
            {t('send.badge.testnet', { label: evmChain.label })}
          </Text>
        </View>
      ) : (
        <View
          style={[
            styles.mainnetBadge,
            { backgroundColor: theme.dangerSurface, borderColor: theme.danger },
          ]}
        >
          <Text style={[styles.mainnetBadgeText, { color: theme.danger }]}>
            {t('send.badge.mainnet', { label: 'Ethereum' })}
          </Text>
        </View>
      )}
      <Field label="From dApp" value={dappName} theme={theme} />
      {smart ? (
        <>
          <Field label="Sending smart account" value={smart.address} monoValue theme={theme} />
          {accountLabel ? <Field label="Owner (signs)" value={accountLabel} theme={theme} /> : null}
        </>
      ) : null}
      {parsed.kind === 'calls' ? (
        <SendCallsAnnotations
          calls={parsed.batch.calls}
          topic={connection.topic}
          chain={connection.chain}
          account={connection.account}
          owner={connection.owner}
          evmChain={evmChain}
          theme={theme}
        />
      ) : null}
      {batch ? (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {t(txs.length === 1 ? 'wc.batch.askedOne' : 'wc.batch.askedMany', {
            count: txs.length,
            atomic: parsed.kind === 'calls' && parsed.batch.atomicRequired ? t('wc.batch.atomic') : '',
            ignored:
              parsed.kind === 'calls' && parsed.batch.ignoredCapabilities.length > 0
                ? t('wc.batch.ignoredCaps', { caps: parsed.batch.ignoredCapabilities.join(', ') })
                : '',
          })}
        </Text>
      ) : null}
      {txs.map((tx, i) => (
        <TxFields
          key={`${i}-${tx.to}`}
          tx={tx}
          evmChain={evmChain}
          theme={theme}
          {...(batch ? { index: { n: i + 1, of: txs.length } } : {})}
        />
      ))}
      {txQuote?.status === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Asking the bundler to estimate the operation…</T>
          </Text>
        </View>
      ) : null}
      {txQuote?.status === 'error' ? <WarningBox>{txQuote.message}</WarningBox> : null}
      {ready ? (
        <>
          <Field
            label="Deployment"
            value={ready.quote.deployed ? tx('Already deployed') : tx('Will deploy with this operation')}
            theme={theme}
          />
          {!ready.quote.deployed && ready.quote.accountType === 'kernel-v3.3' ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>{KERNEL_BUNDLER_NOTE}</T></Text>
          ) : null}
          <Field
            label={ready.quote.sponsored ? tx('Network fee') : tx('Max network fee (bundler estimate)')}
            value={
              ready.quote.sponsored
                ? tx('Sponsored — the smart account pays 0')
                : `${formatUnits(ready.quote.fee, 18, 18)} ${evmChain.displaySymbol}`
            }
            theme={theme}
          />
          <Field
            label="Total from the smart account (worst case)"
            value={`${formatUnits(ready.quote.total, 18, 18)} ${evmChain.displaySymbol}`}
            theme={theme}
          />
          <Field
            label="Smart account balance"
            value={`${formatUnits(ready.quote.senderBalance, 18, 18)} ${evmChain.displaySymbol}`}
            theme={theme}
          />
          <AaDepositNote
            fee={ready.quote.fee}
            deposit={ready.quote.deposit}
            sponsored={ready.quote.sponsored}
            symbol={evmChain.displaySymbol}
          />
          <BalanceChangePreview
            url={ready.url}
            request={{
              from: ready.quote.sender,
              to: ready.quote.calls[0]!.to,
              value: ready.quote.calls[0]!.value,
              data: ready.quote.calls[0]!.data,
            }}
            batch={ready.quote.calls.map((c) => ({
              from: ready.quote.sender,
              to: c.to,
              value: c.value,
              data: c.data,
            }))}
            note={ready.quote.calls.length > 1 ? PREVIEW_AA_BATCH_NOTE : PREVIEW_AA_NOTE}
          />
          <RiskWarnings
            url={ready.url}
            wallet={ready.quote.sender}
            {...dappCallRiskTarget(ready.quote.calls[0]!)}
            transfersSubmittedByOthers={true}
          />
          <SpendingPolicyNotice owner={ready.owner} quote={ready.quote} from={ready.owner} />
          <Text style={[styles.simulationOk, { color: theme.success }]}>
            <T>Bundler gas estimate passed (eth_estimateUserOperationGas simulated the operation).</T>
          </Text>
          {!batch ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>The dApp expects a transaction hash, so after approving the wallet waits (up to
              two minutes) for the bundler to include the operation.</T>
            </Text>
          ) : null}
        </>
      ) : null}
      <ApprovalFooter>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <>
            <ApproveButton frame={frame} title={batch ? 'Approve & send batch' : 'Approve & send'} onPress={onApprove} disabled={!ready || approveLocked} />
            <Button title="Reject" variant="secondary" onPress={onReject} />
          </>
        )}
      </ApprovalFooter>
    </ApprovalFrame>
  );
}

/**
 * ERC-7715 wallet_requestExecutionPermissions approval (phase 8 item 2): the
 * SAME plain-language grant review as the Sessions screen, the dApp's name,
 * the honest ERC-7710 limitation, narrowing only when the dApp set
 * isAdjustmentAllowed (otherwise: grant exactly as shown, or decline), and
 * the explicit install quoted through the bundler like any smart-account
 * operation.
 */
function PermissionRequestBody({
  frame,
  parsed,
  smart,
  dappName,
  accountLabel,
  theme,
  busy,
  evmChain,
  txQuote,
  grant,
  setGrant,
  approveLocked,
  onApprove,
  onReject,
}: {
  frame: ApprovalFrameSlots;
  parsed: Extract<ParsedWcRequest, { kind: 'permissions' }>;
  smart: WcSmartBinding | null;
  dappName: string;
  accountLabel: string | null;
  theme: Theme;
  busy: boolean;
  evmChain: EvmChainProfile;
  txQuote: TxQuoteState | null;
  grant: SessionKeyGrant;
  setGrant: (grant: SessionKeyGrant) => void;
  approveLocked: boolean;
  onApprove: () => void;
  onReject: () => void;
}) {
  const requested = parsed.grant;
  const [keep, setKeep] = useState<boolean[]>(() => requested.calls.map(() => true));
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const ready = txQuote?.status === 'ready-permission' ? txQuote : null;
  // Read once per sheet (lazy initializer keeps render pure).
  const [nowSeconds] = useState(() => Math.floor(Date.now() / 1000));
  const shorter = SESSION_EXPIRY_PRESETS.filter((p) => nowSeconds + p.seconds < requested.validUntil);
  const apply = (next: { keep?: boolean[]; validUntil?: number }) => {
    try {
      const k = next.keep ?? keep;
      const narrowed = narrowGrant(requested, { keep: k, validUntil: next.validUntil ?? grant.validUntil });
      setKeep(k);
      setAdjustError(null);
      setGrant(narrowed);
    } catch (e) {
      setAdjustError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <ApprovalFrame frame={frame} title={tx('Session permission request')}>
      {evmChain.testnet ? (
        <View style={[styles.mainnetBadge, { backgroundColor: theme.testnetFill, borderColor: theme.testnetFill }]}>
          <Text style={[styles.mainnetBadgeText, { color: theme.onTestnetFill }]}>
            {t('send.badge.testnet', { label: evmChain.label })}
          </Text>
        </View>
      ) : (
        <View style={[styles.mainnetBadge, { backgroundColor: theme.dangerSurface, borderColor: theme.danger }]}>
          <Text style={[styles.mainnetBadgeText, { color: theme.danger }]}>{t('send.badge.mainnet', { label: 'Ethereum' })}</Text>
        </View>
      )}
      <Field label="From dApp" value={dappName} theme={theme} />
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        {t('wc.perm.asks', { dapp: dappName, key: grant.sessionKey })}
      </Text>
      {smart ? <Field label="Smart account" value={smart.address} monoValue theme={theme} /> : null}
      {accountLabel ? <Field label="Owner (signs the install)" value={accountLabel} theme={theme} /> : null}
      <WarningBox>{ERC7715_LIMITATION_NOTE}</WarningBox>
      <GrantReview
        grant={grant}
        account={smart?.address ?? ''}
        symbol={evmChain.displaySymbol}
        sessionKeyHolder={dappName}
        permissionId={ready ? `0x${[...ready.install.permissionId].map((b) => b.toString(16).padStart(2, '0')).join('')}` : null}
      />
      {/* Slice p31-2: what a dApp's grant does not limit (always the total
          amount), recomputed for the narrowed grant; the fee-budget line
          needs the install's quoted fee per gas. */}
      {erc7715ReviewWarnings(grant, {
        symbol: evmChain.displaySymbol,
        maxFeePerGas: ready ? ready.quote.maxFeePerGas : null,
      }).map((line) => (
        <WarningBox key={line}>{line}</WarningBox>
      ))}
      {parsed.isAdjustmentAllowed ? (
        <>
          <Text accessibilityLabel={tx('Narrow this grant (optional)')} style={[styles.fieldLabel, { color: theme.textMuted }]}><T>Narrow this grant (optional)</T></Text>
          {requested.calls.map((c, i) => (
            <Button
              key={`k${i}`}
              title={t(keep[i] ? 'wc.perm.keepCall' : 'wc.perm.dropCall', { n: i + 1, target: `${c.target.slice(0, 6)}…${c.target.slice(-4)}` })}
              variant={keep[i] ? 'primary' : 'secondary'}
              onPress={() => apply({ keep: keep.map((v, j) => (j === i ? !v : v)) })}
              disabled={busy}
            />
          ))}
          <Button
            title={grant.validUntil === requested.validUntil ? '✓ Expiry as requested' : 'Expiry as requested'}
            variant={grant.validUntil === requested.validUntil ? 'primary' : 'secondary'}
            onPress={() => apply({ validUntil: requested.validUntil })}
            disabled={busy}
          />
          {shorter.map((p) => (
            <Button
              key={p.seconds}
              title={t('wc.perm.expireIn', { period: localize(p.label) })}
              variant="secondary"
              onPress={() => apply({ validUntil: Math.floor(Date.now() / 1000) + p.seconds })}
              disabled={busy}
            />
          ))}
          {adjustError ? <WarningBox>{adjustError}</WarningBox> : null}
        </>
      ) : (
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>The dApp does not allow changes (isAdjustmentAllowed is false): grant exactly what is shown,
          or decline.</T>
        </Text>
      )}
      <Text style={[styles.hint, { color: theme.textMuted }]}><T>{SESSIONS_INSTALL_MODE_NOTE}</T></Text>
      {!evmChain.testnet ? <WarningBox>{SESSIONS_AUDIT_NOTE}</WarningBox> : null}
      <Text style={[styles.hint, { color: theme.textMuted }]}>
        <T>You can revoke this session at any time in Settings → Session keys. The wallet answers the dApp
        only after the install is included on-chain (up to two minutes).</T>
      </Text>
      {txQuote?.status === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} />
          <Text style={[styles.hint, { color: theme.textMuted }]}><T>Reading the account and asking the bundler…</T></Text>
        </View>
      ) : null}
      {txQuote?.status === 'error' ? <WarningBox>{txQuote.message}</WarningBox> : null}
      {ready ? (
        <>
          <Field
            label={ready.quote.sponsored ? tx('Network fee') : tx('Max network fee (bundler estimate)')}
            value={
              ready.quote.sponsored
                ? tx('Sponsored — the smart account pays 0')
                : `${formatUnits(ready.quote.fee, 18, 18)} ${evmChain.displaySymbol}`
            }
            theme={theme}
          />
          <AaDepositNote
            fee={ready.quote.fee}
            deposit={ready.quote.deposit}
            sponsored={ready.quote.sponsored}
            symbol={evmChain.displaySymbol}
          />
          <Text style={[styles.simulationOk, { color: theme.success }]}>
            <T>Bundler gas estimate passed (eth_estimateUserOperationGas simulated the install).</T>
          </Text>
        </>
      ) : null}
      <ApprovalFooter>
        {busy ? (
          <ActivityIndicator color={theme.accent} />
        ) : (
          <>
            <ApproveButton frame={frame} title="Grant & install" onPress={onApprove} disabled={!ready || approveLocked} />
            <Button title="Decline" variant="secondary" onPress={onReject} />
          </>
        )}
      </ApprovalFooter>
    </ApprovalFrame>
  );
}

/**
 * WalletConnect Verify result (threat-model N-06; see walletconnect.ts
 * describeVerifyContext), or the in-app browser's first-hand origin
 * (describeBrowserIdentity). Verified origins get a calm line; everything else
 * uses the warning style, and scam / mismatch add the explicit risk switch
 * that unlocks the approve buttons (same pattern as the simulation
 * override).
 */
function IdentityBanner({
  identity,
  acknowledged,
  setAcknowledged,
  theme,
}: {
  identity: WcDappIdentity;
  acknowledged: boolean;
  setAcknowledged: (v: boolean) => void;
  theme: Theme;
}) {
  // The sheet's first line, always present, takes the screen reader's focus
  // once when the sheet opens (pass p33-25a finding 1). It is one stop whose
  // spoken label says what opened and then the line itself, in full
  // ("New request: Sign typed data. Warning: ..."), so nothing above the
  // title is passed over. The focus is sent after the line's layout and a
  // settle delay (a11y.ts createOpeningFocus), as an accessibility "focus"
  // event (Android TYPE_VIEW_FOCUSED, iOS a layout-changed notification).
  const title = useContext(SheetTitleContext);
  const lineRef = useRef<View>(null);
  const opening = useRef<OpeningFocus | null>(null);
  useEffect(() => {
    const controller = createOpeningFocus({
      send: () => {
        if (lineRef.current) AccessibilityInfo.sendAccessibilityEvent(lineRef.current, 'focus');
      },
      schedule: (run, ms) => setTimeout(run, ms),
      cancel: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    });
    opening.current = controller;
    return () => {
      controller.dispose();
      if (opening.current === controller) opening.current = null;
    };
  }, []);
  const warningLine = identity.status !== 'verified' && identity.status !== 'browser';
  // Spoken as drawn: the warning box shows the sentence through localize, the two plain lines as they are.
  const lineSpoken = warningLine ? spokenWarningText(localize(identity.message)) : identity.message;
  return (
    <>
      <View
        ref={lineRef}
        accessible
        accessibilityLabel={title !== null ? sheetOpeningSpokenLabel(title, lineSpoken) : lineSpoken}
        collapsable={false}
        onLayout={() => opening.current?.laidOut()}
      >
        {identity.status === 'verified' ? (
          <Text style={[styles.simulationOk, { color: theme.success }]}>{identity.message}</Text>
        ) : identity.status === 'browser' ? (
          // In-app browser (feature 79): a first-hand origin, stated plainly.
          // Neither the success colour (it says nothing about the site's
          // honesty) nor a warning (nothing is wrong with the request's origin).
          <Text style={[styles.simulationOk, { color: theme.text }]}>{identity.message}</Text>
        ) : (
          <WarningBox>{identity.message}</WarningBox>
        )}
      </View>
      {identity.siweGate ? <WarningBox>{identity.siweGate}</WarningBox> : null}
      {identity.requiresAcknowledgement ? (
        <View style={styles.overrideRow}>
          <Switch {...switchColors(theme)} value={acknowledged} onValueChange={setAcknowledged} accessibilityLabel={t('wc.identity.approveAnyway')} />
          <Text style={[styles.overrideLabel, { color: theme.text }]}><T>{IDENTITY_RISK_SWITCH_LABEL}</T></Text>
        </View>
      ) : null}
    </>
  );
}

/**
 * Decoded summary of an EIP-712 request (threat-model N-07; logic in
 * wallet/typed-data-summary.ts). Informational only: it never blocks or
 * unblocks signing, and the full raw message stays below it. Spenders (and
 * the recipient of an ERC-3009 transfer authorization) are shown with the
 * contacts exact-match rule (RecipientContactNotice: name plus full address
 * for an exact match, the look-alike warning otherwise) and checked with
 * the engine's classifyRecipient on the active chain's endpoint; a failed
 * lookup raises nothing. Additional summaries (the personal-agent
 * demonstration's purchase card) are shown here too, with the same clock.
 */
function TypedDataSummaryCard({
  typedData,
  signer,
  evmChain,
  theme,
}: {
  typedData: WcTypedData;
  signer: string;
  evmChain: EvmChainProfile;
  theme: Theme;
}) {
  const { hideAmounts } = usePrefs();
  const [tracked, setTracked] = useState<TrackedTokenRef[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [classes, setClasses] = useState<Record<string, RecipientClass | null>>({});
  // The time is read again while the card is shown (wallet/approval-clock.ts,
  // slice p32-1g), so "(in 5 min)", "(already passed)" and the warnings about
  // a window that has passed or not yet started stay true while the sheet is
  // open. A tick recomputes only the summary below: the token and contact
  // lists are read once per chain and the recipient lookups once per set of
  // addresses (the two effects), neither of which depends on the time.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => startApprovalClock(setNowMs), []);
  const nowSec = Math.floor(nowMs / 1000);

  useEffect(() => {
    let cancelled = false;
    // The sheet's own chain, named explicitly (tokens are tracked per chain).
    listTokens(evmChain.caip2).then(
      (list) => {
        if (!cancelled) setTracked(list);
      },
      () => undefined,
    );
    listContacts(evmChain.caip2).then(
      (list) => {
        if (!cancelled) setContacts(list);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [evmChain.caip2]);

  const summary: TypedDataSummary = useMemo(
    () =>
      summarizeTypedData(typedData, {
        signer,
        nowSec,
        chainCaip2: evmChain.caip2,
        trackedTokens: tracked,
        hidden: hideAmounts,
      }),
    [typedData, signer, nowSec, evmChain.caip2, tracked, hideAmounts],
  );

  const spenderKey = summary.spenders.join(',');
  useEffect(() => {
    if (!spenderKey) return;
    let cancelled = false;
    (async () => {
      const endpoint = await getEndpoint(EVM_CHAIN_ID);
      const out: Record<string, RecipientClass | null> = {};
      if (!endpoint?.url) return out;
      const transport = simulationTransport(endpoint.url);
      for (const spender of spenderKey.split(',')) {
        try {
          out[spender.toLowerCase()] = await classifyRecipient(transport, spender);
        } catch {
          out[spender.toLowerCase()] = null;
        }
      }
      return out;
    })().then(
      (result) => {
        if (!cancelled) setClasses(result);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [spenderKey, evmChain.caip2]);

  // An ERC-3009 summary lists its recipient here, worded as a recipient.
  const networkWarnings = spenderRiskWarnings(summary.spenders, classes, summary.spenderRole);
  return (
    <View style={[styles.box, { backgroundColor: theme.card, borderColor: theme.border, gap: 10 }]}>
      <Text accessibilityRole="header" style={[styles.summaryTitle, { color: theme.text }]}>{summary.title}</Text>
      <Text style={[styles.hint, { color: theme.text }]}>{summary.explanation}</Text>
      {summary.rows.map((row, i) => (
        // One stop, the label and the whole value (as Field; spokenRowLabel speaks a mask in words).
        <View
          key={`${i}-${row.label}`}
          accessible
          accessibilityLabel={spokenRowLabel(row.label, row.value)}
          style={[styles.fieldRow, { borderColor: theme.border }]}
        >
          <Text accessibilityLabel={row.label} style={[styles.fieldLabel, { color: theme.textMuted }]}>{row.label}</Text>
          <Text
            selectable
            importantForAccessibility="no"
            accessibilityElementsHidden
            // A masked amount ("•••• USDC") is spoken "(amount hidden) USDC".
            {...maskedSpokenProps(row.value)}
            style={[
              styles.fieldValue,
              { color: row.emphasis ? theme.danger : theme.text },
              row.mono ? { fontFamily: mono, fontSize: typeScale.footnote.fontSize } : null,
            ]}
          >
            {row.value}
          </Text>
        </View>
      ))}
      {summary.spenders.map((spender) => (
        <RecipientContactNotice
          key={spender}
          match={matchRecipient(evmChain.caip2, spender, contacts)}
          address={spender}
        />
      ))}
      {[...summary.warnings, ...networkWarnings].map((w) => (
        <WarningBox key={w}>{w}</WarningBox>
      ))}
    </View>
  );
}

function truncateHex(data: Uint8Array): string {
  const hex = '0x' + [...data.slice(0, 64)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return data.length > 64 ? `${hex}… (+${data.length - 64} bytes)` : hex;
}

function Field({
  label,
  value,
  monoValue,
  theme,
}: {
  label: string;
  value: string;
  monoValue?: boolean;
  theme: Theme;
}) {
  // The label is translated when it is exactly an English table entry; the value is data and is shown as it is.
  const shownLabel = localize(label);
  // One stop for a screen reader (pass p33-25a finding 5): the row speaks its
  // label and its whole value (a11y.ts spokenRowLabel, never shortened); the
  // selectable value is hidden from screen readers so that it is not a second
  // stop (a selectable Text is clickable, so it would be its own stop), and
  // stays drawn and selectable by touch.
  return (
    <View accessible accessibilityLabel={spokenRowLabel(shownLabel, value)} style={[styles.fieldRow, { borderColor: theme.border }]}>
      <Text accessibilityLabel={shownLabel} style={[styles.fieldLabel, { color: theme.textMuted }]}>{shownLabel}</Text>
      <Text
        selectable
        importantForAccessibility="no"
        accessibilityElementsHidden
        style={[
          styles.fieldValue,
          { color: theme.text },
          monoValue ? { fontFamily: mono, fontSize: typeScale.footnote.fontSize } : null,
        ]}
      >
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  card: {
    maxHeight: '88%',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderWidth: 1,
  },
  content: {
    padding: 24,
    gap: 14,
  },
  // The approval sheet's footer (ApprovalFrame): it keeps its own height and
  // the scroll view above it gives way. Its bottom padding is set where it is
  // drawn (FOOTER_PADDING plus the bottom safe-area inset).
  footer: {
    flexShrink: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 24,
    paddingTop: FOOTER_PADDING,
    gap: 14,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    padding: 12,
  },
  hint: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  modalTitle: {
    fontSize: typeScale.title2.fontSize,
    fontWeight: typeScale.title2.fontWeight,
  },
  summaryTitle: {
    fontSize: typeScale.headline.fontSize,
    fontWeight: typeScale.headline.fontWeight,
  },
  fieldRow: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 8,
    gap: 3,
  },
  fieldLabel: {
    fontSize: typeScale.caption.fontSize,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  fieldValue: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '600',
  },
  box: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
  },
  monoText: {
    fontFamily: mono,
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  mainnetBadge: {
    borderRadius: 12,
    borderWidth: 1.5,
    padding: 12,
    alignItems: 'center',
  },
  mainnetBadgeText: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '700',
  },
  simulationOk: {
    fontSize: typeScale.callout.fontSize,
    fontWeight: '600',
  },
  overrideRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  overrideLabel: {
    fontSize: typeScale.callout.fontSize,
    flex: 1,
  },
});

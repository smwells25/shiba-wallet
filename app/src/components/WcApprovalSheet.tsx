import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, BackHandler, Keyboard, View } from 'react-native';
import type { SessionKeyGrant } from '@shiba-wallet/chains-evm';
import { ImportedKeyNotice } from '../components';
import type { EvmChainProfile } from '../config/evm-chain';
import { useTheme } from '../theme';
import {
  observeReach,
  reachStatus,
  sameReachStatus,
  startReach,
  type ReachObservation,
  type ReachState,
  type ReachStatus,
} from '../wallet/approval-reach';
import { describeSendError } from '../wallet/send';
import { describeAaError, prepareAaCalls, type AaAccountType } from '../wallet/aa';
import { prepareSessionInstall } from '../wallet/sessions';
import {
  WC_REQUOTED_NOTE,
  identityApprovalAllowed,
  quoteWcTransaction,
  requoteWcTransactionIfMoved,
  type WcTxParams,
} from '../wallet/walletconnect';
import type { WcQueueItem } from '../wallet/wc-controller';
import type { PrePromptStep } from '../wallet/pre-prompt-guard';
import { PrePromptCheckNote, usePrePromptGuard } from './PrePromptCheckNote';
import { t, tx } from '../i18n/index';
import { useI18n } from '../i18n/useI18n';
import { styles } from './wc-approval-sheet/styles';
import { IdentityBanner, type ApprovalFrameSlots } from './wc-approval-sheet/frame';
import { ProposalBody } from './wc-approval-sheet/ProposalBody';
import { RequestBody } from './wc-approval-sheet/RequestBody';
import type { TxQuoteState, SmartAccountOption, ConnectAs, MessageSigner, AaBundleLoader } from '../wallet/wc-approval';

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

// The sent view's content (WcSentResult) and its sentences live in
// wallet/wc-sent.ts, which the check scripts load directly.
export type { WcSentResult } from '../wallet/wc-sent';
export { WcSentView } from './wc-approval-sheet/SentView';

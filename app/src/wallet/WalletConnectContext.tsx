import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { AsyncStorage } from './store-keys';
import { toHex } from '@shiba-wallet/chains-evm';
import { useTheme } from '../theme';
import { useAppLock } from '../components/LockGate';
import { behindSheetA11yProps } from '../a11y';
import {
  WcApprovalSheet,
  WcSentView,
  txApprovalAllowed,
  type AaBundleLoader,
  type ConnectAs,
  type MessageSigner,
  type SmartAccountOption,
  type TxQuoteState,
} from '../components/WcApprovalSheet';
import { getEndpoint, withEndpoint } from '../config/networks';
import { spendingGateForQuote } from '../components/SpendingPolicyViews';
import { requireLocalAuth } from './biometric';
import { WATCH_ONLY_WC_REFUSAL, walletConnectAddressFor } from './watch-only';
import { isMultisigAccountId } from './account-ids';
import { usePrefs } from './PrefsContext';
import { useWallet } from './WalletContext';
import { accountLabel } from './accounts';
import { useAccountDelegation } from './useDelegation';
import { delegationLabelSuffix } from './delegation';
import {
  EVM_CHAIN_ID,
  QUOTE_ENDPOINT_CHANGED_TITLE,
  describeSendError,
  feeSymbolForChain,
  quoteEndpointChange,
  sendEvm,
} from './send';
import {
  aaAccountTypeSignsMessages,
  aaQuoteHasPrePromptEstimate,
  checkAaQuoteBeforeApproval,
  createAaClientFromConfig,
  describeAaError,
  fetchUserOpReceipt,
  getAaConfig,
  isAaConfigured,
  resolveAaSender,
  sendAa,
  signHashAsSmartAccount,
  waitForAaReceipt,
  type AaSendMeta,
} from './aa';
import { afterDeviceApproval, type PrePromptStep } from './pre-prompt-guard';
import {
  buildErc7715Response,
  finalizeSessionInstall,
  installSession,
} from './sessions';
import {
  ERC5792_ERRORS,
  ERC7715_ERRORS,
  WC_SUPPORTED_METHODS,
  approveProposal,
  callsStatusFromReceipt,
  disconnectWcSession,
  findCallsRecord,
  generateCallsId,
  getWcProjectId,
  getWcUsed,
  hexChainIdOf,
  identityApprovalAllowed,
  initWalletConnect,
  respondApproved,
  respondRejected,
  saveCallsRecord,
  sessionAccountNote,
  sessionModeNote,
  setWcUsed,
  shouldStartWalletConnectAtLaunch,
  signDigest,
  smartAccountMethodsFor,
  smartBindingKey,
  smartBindingLabel,
  type WcClient,
  type WcSessionSummary,
  type WcSmartBinding,
} from './walletconnect';
import { WcController, type WcQueueItem } from './wc-controller';
import { answerDappThenShow, sentOrOpen, wcSentResult, withSentReceipt, type WcSentResult } from './wc-sent';
import {
  BrowserBridgeClient,
  CompositeWcClient,
  createEndpointReadRpc,
  isBrowserTopic,
} from './browser-bridge';
import { makePasskeyAssert, passkeyRecordForAccount, signHashWithPasskey } from './passkeys';
import { loadPasskeyNative } from './passkey-native';
import { connectionRefOf, notifyWcEvent } from './wc-extensions';

/**
 * Tells the observers of wc-extensions.ts that a typed-data request was
 * signed and its signature handed back to the dApp. Called only after the
 * reply succeeded; does nothing for personal_sign.
 */
function notifyTypedDataSigned(item: Extract<WcQueueItem, { type: 'request' }>): void {
  if (item.parsed.kind !== 'typed_data') return;
  const { domain, types, primaryType, message } = item.parsed.typedData;
  notifyWcEvent({
    kind: 'typed-data-signed',
    connection: connectionRefOf(item),
    typedData: { domain, types, primaryType, message },
    nowSec: Math.floor(Date.now() / 1000),
  });
}

/**
 * App-level WalletConnect (phase 6, item 5): owns the WalletKit client,
 * the event listeners (via WcController) and the approval sheet, mounted
 * ONCE inside LockGate so requests surface on any screen. The Connections
 * screen keeps pairing and session management and reads everything from
 * this context.
 *
 * Startup cost: the SDK (compat shim first, then @reown/walletkit — the
 * order lives in initWalletConnect and is unchanged) is started at launch
 * only when shouldStartWalletConnectAtLaunch holds — a project id exists
 * AND WalletConnect has been used on this device (see the marker in
 * walletconnect.ts). Otherwise it stays unevaluated until the Connections
 * screen calls ensureStarted(). Nothing here runs before a wallet exists.
 *
 * Security:
 *  - no approval UI renders while the app is locked (useAppLock) or while
 *    no wallet is ready; queued items wait, untouched, until unlock;
 *  - EVERY approval passes requireLocalAuth, then re-claims the item from
 *    the controller (which refuses while locked or if the item is gone),
 *    then re-checks the item's chain against the active chain and its
 *    bound account against the active account;
 *  - keys are only reached through WalletContext.signWith, which signs
 *    only with the active account and only if that account controls
 *    exactly the session's bound address (multi-account, phase 6 item 3);
 *  - nothing is declined because time passed.
 *
 * In-app browser (feature 79, docs/DAPP_BROWSER.md section 2.7): the
 * controller runs on a CompositeWcClient that serves the browser's
 * per-origin connections (browser-bridge.ts) and, once it has started,
 * WalletKit. The controller therefore exists from the first render, before
 * WalletKit starts (which stays lazy, as above); it reads only public data
 * from AsyncStorage at that point (smart-account bindings and browser
 * connections) and holds every approval until a wallet is ready. Approvals
 * answer through the composite client, which routes "browser:" topics and
 * the browser's own proposal ids to the bridge and everything else to
 * WalletKit, so both sources share one queue and one sheet.
 *
 * Smart-account connections (phase 7 items 2 and 3): when the active chain
 * has a verified AA configuration, the proposal sheet offers "connect as
 * the smart account". The binding (owner, account index, type, factory) is
 * recorded BEFORE the session is approved. Its requests: personal_sign /
 * eth_signTypedData_v4 are signed through aa.ts signHashAsSmartAccount
 * (ERC-1271 envelope, ERC-6492 when undeployed; refused for SimpleAccount),
 * eth_sendTransaction and wallet_sendCalls are sent as ONE UserOperation
 * via sendAa, gated by the bundler estimate instead of eth_call. The signer
 * is always the OWNER EOA through signWith (expectAddress = owner), and the
 * smart-account address is re-derived from the current configuration and
 * compared with the binding before anything is signed.
 */

export interface WcSessionView extends WcSessionSummary {
  /** Non-null when the session belongs to the other wallet mode (paused). */
  modeNote: string | null;
  /** Non-null when the session is bound to a non-active account (paused). */
  accountNote: string | null;
  /** "Account 1 (0x9858…Eda94)" for the bound account, or null if unknown. */
  accountLabel: string | null;
}

interface WalletConnectContextValue {
  /** undefined while loading; null when unset (WalletConnect off). */
  projectId: string | null | undefined;
  client: WcClient | null;
  initBusy: boolean;
  initError: string | null;
  /** Starts the SDK if it is not running yet (lazy path). */
  ensureStarted: () => void;
  sessions: WcSessionView[];
  notices: readonly { id: number; text: string }[];
  dismissNotice: (id: number) => void;
  /**
   * The "Connected apps" notice currently shown (the newest one not yet
   * dismissed), or null. Hidden while approvals are held (locked, no
   * wallet) or while an approval sheet is up.
   */
  visibleNotice: { id: number; text: string } | null;
  /** Dismisses visibleNotice (the same as its Dismiss link). */
  dismissVisibleNotice: () => void;
  /**
   * A screen that shows the notice inside its own layout calls this while
   * it is focused (the in-app browser renders it below its bar, so the
   * floating notice can never cover the bar's Back / Reload / Close). While
   * at least one claim is held the floating notice is not drawn; every
   * other screen keeps it exactly as before. Returns the release function.
   */
  claimInlineNotices: () => () => void;
  /** The in-app browser's bridge (feature 79); the Apps screen attaches its web view to it. */
  browser: BrowserBridgeClient;
  /** Pairs with a validated wc: URI (records the "used" marker first). */
  pair: (uri: string) => Promise<void>;
  disconnect: (topic: string) => Promise<void>;
}

const WalletConnectContext = createContext<WalletConnectContextValue | null>(null);

/**
 * Where a connected app's smart-account operation comes from, for the
 * pending-operation registry (phase 20 item 3): the in-app browser's
 * synthetic sessions use browser: topics, everything else is WalletConnect.
 */
function aaSentMetaFor(topic: string): AaSendMeta {
  return { kind: isBrowserTopic(topic) ? 'browser' : 'walletconnect' };
}


type LiveContext = ReturnType<WcController['getContext']> & { activeIndex: number | null };

/** Holds the provider's live context for the controller and the bridge. */
class LiveContextBox {
  value: LiveContext;
  constructor(value: LiveContext) {
    this.value = value;
  }
  set(value: LiveContext): void {
    this.value = value;
  }
  get = (): LiveContext => this.value;
}

/**
 * The browser bridge (reads go to the wallet's endpoint for the active
 * chain through the shared failover rule, config/networks.ts withEndpoint),
 * the composite client over it, and the one controller for the life of the
 * provider (see the file comment). The controller starts held; the
 * provider releases it once the app is unlocked and a wallet is ready.
 */
function createConnectionStack(live: LiveContextBox): {
  browser: BrowserBridgeClient;
  composite: CompositeWcClient;
  controller: WcController;
} {
  const browser = new BrowserBridgeClient({
    getContext: () => ({ address: live.get().address, activeChain: live.get().activeChain }),
    readRpc: createEndpointReadRpc({
      run: (operation) => withEndpoint(EVM_CHAIN_ID, (endpoint) => operation(endpoint.url)).then((o) => o.value),
      fetchFn: (input, init) => fetch(input, init),
      chainIdHex: () => hexChainIdOf(live.get().activeChain),
    }),
    store: AsyncStorage,
  });
  const composite = new CompositeWcClient(browser);
  const controller = new WcController(composite, live.get, {
    locked: true,
    // Smart-account bindings persist next to the app's other WalletConnect
    // state (public data only).
    bindingStore: AsyncStorage,
  });
  return { browser, composite, controller };
}

export function WalletConnectProvider({ children }: { children: React.ReactNode }) {
  const { status, accounts, signWith, accountForEvmAddress, activeAccount } = useWallet();
  const { evmChain } = usePrefs();
  const { locked } = useAppLock();

  // The ACTIVE account's EVM address: new sessions are approved with it,
  // and only sessions bound to it are served.
  // A watch-only account has no key, so it is never offered to a dApp:
  // walletConnectAddressFor returns null for it.
  const ethAddress = walletConnectAddressFor(
    activeAccount,
    accounts.find((a) => a.chainId === EVM_CHAIN_ID)?.address ?? null,
  );
  // EIP-7702 status of the active account (phase 8 item 1): the approval
  // sheet labels it "Account 1 (…) · upgraded (Kernel v3.3)" when it runs
  // Kernel, so the user knows which code acts for the dApp.
  const activeDelegation = useAccountDelegation(ethAddress);
  const labelFor = useCallback(
    (address: string) => {
      const account = accountForEvmAddress(address);
      return account ? accountLabel(account.name, account.evmAddress) : null;
    },
    [accountForEvmAddress],
  );
  /**
   * The ACTIVE chain's verified smart-account bundle for one account index
   * (null when no complete AA configuration or RPC endpoint exists).
   */
  const loadAaBundle = useCallback<AaBundleLoader>(
    async (accountIndex: number) => {
      // A multi-signature account is never offered as a session account
      // (feature 24; phase 18 item 3): apps ask for message signatures it
      // cannot give honestly, and its bundle is built only by the Multisig
      // screen. Refused before any configuration read or request.
      if (isMultisigAccountId(accountIndex)) return null;
      const config = await getAaConfig(evmChain.caip2);
      if (!isAaConfigured(config)) return null;
      const endpoint = await getEndpoint(EVM_CHAIN_ID);
      if (!endpoint?.url) return null;
      return {
        bundle: createAaClientFromConfig(config, {
          nodeUrl: endpoint.url,
          chainId: BigInt(evmChain.chainIdDecimal),
          accountIndex,
        }),
        url: endpoint.url,
      };
    },
    [evmChain.caip2, evmChain.chainIdDecimal],
  );

  const activeIndex = activeAccount?.index ?? null;
  const smartOption = useCallback(async (): Promise<SmartAccountOption | null> => {
    if (activeIndex === null || !ethAddress) return null;
    const loaded = await loadAaBundle(activeIndex);
    if (!loaded) return null;
    const address = await resolveAaSender(loaded.bundle, ethAddress);
    return {
      address,
      accountType: loaded.bundle.accountType,
      signsMessages: aaAccountTypeSignsMessages(loaded.bundle.accountType),
    };
  }, [activeIndex, ethAddress, loadAaBundle]);

  /** ERC-5792 wallet_getCallsStatus: batch store + one bundler lookup. */
  const lookupCallsStatus = useCallback(
    async (args: { id: string; from: string; dappUrl: string }) => {
      const record = await findCallsRecord(args.id, args.from, args.dappUrl);
      if (!record) {
        return {
          error: { code: ERC5792_ERRORS.unknownBundle, message: 'This bundle id is unknown.' },
        };
      }
      const config = await getAaConfig(record.chain);
      if (!config.bundlerUrl) {
        return {
          error: {
            code: -32603,
            message: 'No bundler is configured for that chain any more, so the status is unknown.',
          },
        };
      }
      const receipt = await fetchUserOpReceipt(config.bundlerUrl, record.userOpHash);
      return { result: callsStatusFromReceipt(record, receipt) };
    },
    [],
  );
  const callsIdKnown = useCallback(
    async (args: { id: string; from: string; dappUrl: string }) =>
      (await findCallsRecord(args.id, args.from, args.dappUrl)) !== null,
    [],
  );

  // The controller reads the live context through a ref, so an address,
  // account or mode change is seen by the next event without re-attaching
  // listeners. The ref is refreshed after every commit (refs must not be
  // written while rendering); a layout effect runs before any passive
  // effect or later event can read it.
  const liveContext = {
    address: ethAddress,
    activeChain: evmChain.caip2,
    labelFor,
    lookupCallsStatus,
    callsIdKnown,
    activeIndex,
  };
  const contextRef = useRef(liveContext);
  useLayoutEffect(() => {
    contextRef.current = liveContext;
  });

  // The same live context for the controller and the browser bridge, in a
  // box created once and refreshed after every commit like contextRef (the
  // controller and the bridge read it from events, never while rendering).
  const [liveBox] = useState(() => new LiveContextBox(liveContext));
  useLayoutEffect(() => {
    liveBox.set(liveContext);
  });
  // The browser bridge, the composite client and the ONE controller:
  // created once, pure objects (no network until a page asks for a read).
  const [{ browser, composite, controller }] = useState(() => createConnectionStack(liveBox));

  // Hold approvals while locked AND while no wallet is ready.
  const hold = locked || status !== 'ready';

  // The sent view (a transaction, batch or operation just sent for a dApp or
  // the in-app browser), shown after the dApp has been answered so the user
  // can add a private note (wc-sent.ts; feature 87). Null when none.
  const [sent, setSent] = useState<WcSentResult | null>(null);
  // A wiped wallet takes its notes with it; drop a view still held (React's
  // "adjust state while rendering" pattern, so no effect is needed).
  if (status === 'no-wallet' && sent !== null) setSent(null);

  const [projectId, setProjectId] = useState<string | null | undefined>(undefined);
  const [startRequested, setStartRequested] = useState(false);
  // Bumped by ensureStarted so a failed start is retried when the
  // Connections screen is reopened (the screen's error text says so).
  const [startNonce, setStartNonce] = useState(0);
  const [client, setClient] = useState<WcClient | null>(null);
  useEffect(() => {
    const detach = controller.attach();
    // Browser connections loaded or changed: the session list follows.
    const unsubscribe = browser.subscribe(() => controller.refreshSessions());
    return () => {
      unsubscribe();
      detach();
    };
  }, [controller, browser]);
  // A wiped wallet takes its browser connections with it (and the queue's
  // browser items, through session_delete). WalletContext.wipe also clears
  // the stored list; this clears the bridge's memory.
  useEffect(() => {
    if (status === 'no-wallet') void browser.forgetAll().catch(() => undefined);
  }, [status, browser]);
  const [initBusy, setInitBusy] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);

  // Launch decision, once a wallet exists.
  useEffect(() => {
    if (status !== 'ready') return;
    let cancelled = false;
    (async () => {
      const [id, used] = await Promise.all([getWcProjectId(), getWcUsed()]);
      if (cancelled) return;
      setProjectId(id);
      if (shouldStartWalletConnectAtLaunch(id, used)) setStartRequested(true);
    })().catch(() => {
      if (!cancelled) setProjectId(null);
    });
    return () => {
      cancelled = true;
    };
  }, [status]);

  const ensureStarted = useCallback(() => {
    // Re-read the id: Settings may have changed it since launch (a change
    // after a successful start still needs a restart — the start effect
    // below reports that as an error, shown on the Connections screen).
    getWcProjectId().then(
      (id) => {
        setProjectId(id);
        setStartRequested(true);
        setStartNonce((n) => n + 1);
      },
      () => setProjectId(null),
    );
  }, []);

  // Start the SDK and hand it to the controller's composite client exactly
  // once for the life of the app. The listeners are detached only when the
  // provider unmounts — NOT when wallet status changes (a wipe/re-import
  // must not leave the SDK running with nobody listening; the hold covers
  // the no-wallet window instead).
  const startedProjectIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!startRequested || !projectId || status !== 'ready') return;
    if (startedProjectIdRef.current !== null) {
      if (startedProjectIdRef.current !== projectId) {
        setInitError(
          'WalletConnect was already started with a different project id. ' +
            'Restart the app to apply the new one.',
        );
      }
      return;
    }
    let cancelled = false;
    setInitBusy(true);
    setInitError(null);
    initWalletConnect(projectId).then(
      (c) => {
        // initWalletConnect caches its promise per project id, so a run
        // cancelled mid-init simply picks the same client up next time.
        if (cancelled || startedProjectIdRef.current !== null) return;
        startedProjectIdRef.current = projectId;
        // The controller's listeners, registered on the composite client at
        // mount, are attached to WalletKit now.
        composite.setWalletClient(c);
        controller.refreshSessions();
        setClient(c);
        setInitBusy(false);
      },
      (e) => {
        if (cancelled) return;
        setInitBusy(false);
        setInitError(e instanceof Error ? e.message : 'WalletConnect could not be initialized.');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [startRequested, startNonce, projectId, status, composite, controller]);

  useEffect(() => {
    controller.setLocked(hold);
  }, [controller, hold]);

  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  // Keep the launch marker in step with what the SDK reports: only once
  // WalletKit runs, and counting only WalletConnect sessions and proposals
  // (browser connections never start WalletKit at launch). Browser
  // proposals have negative ids (browser-bridge.ts).
  const wcSessionCount = snapshot.sessions.filter((s) => !isBrowserTopic(s.topic)).length;
  const hasPendingProposal = snapshot.queue.some((i) => i.type === 'proposal' && i.event.id >= 0);
  useEffect(() => {
    if (!client) return;
    if (wcSessionCount > 0) void setWcUsed(true).catch(() => {});
    else if (!hasPendingProposal) void setWcUsed(false).catch(() => {});
  }, [client, wcSessionCount, hasPendingProposal]);

  const pair = useCallback(
    async (uri: string) => {
      if (!client) throw new Error('WalletConnect is not running yet.');
      await setWcUsed(true).catch(() => {});
      await client.pair({ uri });
    },
    [client],
  );

  const disconnect = useCallback(
    async (topic: string) => {
      try {
        // Browser topics go to the bridge (WalletKit need not be running);
        // the composite client routes the rest to WalletKit.
        await disconnectWcSession(composite, topic);
      } catch {
        // Relay hiccups must not leave a ghost row; refresh regardless.
      }
      controller.refreshSessions();
    },
    [composite, controller],
  );

  // ------------------------------------------------------------ approvals

  /**
   * Approval of a request on a smart-account session (after the biometric
   * gate, the re-claim and the chain/account re-checks above).
   */
  const approveSmartRequest = useCallback(
    async (
      item: Extract<WcQueueItem, { type: 'request' }>,
      smart: WcSmartBinding,
      txQuote: TxQuoteState | null,
      signer: MessageSigner = 'owner',
    ): Promise<void> => {
      if (!controller) return;
      const declineWith = async (message: string, code = -32603) => {
        controller.release(item.key);
        await controller.decline(item.key, { code, message });
        Alert.alert('Request declined', message);
      };
      try {
        if (item.parsed.kind === 'permissions') {
          // ERC-7715 (phase 8 item 2): install the reviewed grant with ONE
          // root-signed operation (the OWNER key signs, through signWith with
          // expectAddress = the binding's owner), wait for inclusion, read the
          // permission back from the chain, and only then answer the dApp.
          if (
            txQuote?.status !== 'ready-permission' ||
            txQuote.quote.sender.toLowerCase() !== smart.address.toLowerCase() ||
            txQuote.owner.toLowerCase() !== smart.owner.toLowerCase() ||
            smart.accountType !== 'kernel-v3.3'
          ) {
            controller.release(item.key);
            return;
          }
          const { quote, bundle, install, grant } = txQuote;
          const { record, userOpHash } = await installSession({
            quote,
            install,
            grant,
            chain: item.chain,
            account: smart.address,
            owner: smart.owner,
            accountIndex: smart.accountIndex,
            accountKind: 'kernel-v3.3',
            label: controller.dappName(item.event.topic),
            source: 'erc7715',
            dappUrl: controller.dappUrl(item.event.topic) || null,
            // The dApp holds the session key (ERC-7715 `to`); the wallet stores none.
            sessionPrivateKey: null,
            store: AsyncStorage,
            vault: null,
            submit: (q) => signWith(EVM_CHAIN_ID, smart.owner, (signer) => sendAa(bundle, signer, q, aaSentMetaFor(item.event.topic))),
          });
          let finished: Awaited<ReturnType<typeof finalizeSessionInstall>> | null = null;
          try {
            finished = await finalizeSessionInstall(bundle, record, AsyncStorage);
          } catch {
            finished = null;
          }
          if (!finished || finished.record.localStatus !== 'installed') {
            const why = finished
              ? finished.receipt.success === false
                ? 'the install operation reverted'
                : `the permission could not be confirmed on-chain (${finished.status.kind})`
              : 'it was not included within two minutes';
            await respondRejected(composite, item.event.topic, item.event.id, {
              code: -32603,
              message: `The session install was submitted as UserOperation ${userOpHash}, but ${why}.`,
            }).catch(() => undefined);
            controller.complete(item.key);
            Alert.alert(
              'Session not confirmed',
              `UserOperation ${userOpHash}: ${why}. The dApp was told so. Check Settings → Session keys; ` +
                'revoke the session there if it shows as active.',
            );
            return;
          }
          const response = buildErc7715Response(finished.record, {
            isAdjustmentAllowed: item.parsed.isAdjustmentAllowed,
            installTransactionHash: finished.receipt.txHash,
          });
          try {
            // ERC-7715: "An array of PermissionResponse objects is the final
            // `result` field".
            await respondApproved(composite, item.event.topic, item.event.id, [response]);
          } catch {
            controller.complete(item.key);
            Alert.alert(
              'Session granted, dApp not notified',
              'The session is installed (see Settings → Session keys), but the reply to the dApp failed. ' +
                'Revoke it there if the dApp cannot use it.',
            );
            return;
          }
          controller.complete(item.key);
          Alert.alert('Session granted', `Installed for ${controller.dappName(item.event.topic)}. Revoke it any time in Settings → Session keys.`);
          return;
        }

        if (item.parsed.kind === 'personal_sign' || item.parsed.kind === 'typed_data') {
          const loaded = await loadAaBundle(smart.accountIndex);
          if (
            !loaded ||
            loaded.bundle.accountType !== smart.accountType ||
            loaded.bundle.factory.toLowerCase() !== smart.factory.toLowerCase()
          ) {
            await declineWith(
              'The smart-account settings changed since this connection was made, so the ' +
                'connected smart account cannot sign. Reconnect the dApp.',
            );
            return;
          }
          const digest =
            item.parsed.kind === 'personal_sign' ? item.parsed.digest : item.parsed.typedData.digest;
          if (signer === 'passkey') {
            // Phase 8 item 3: the user chose this device's passkey. Only a
            // passkey installed on exactly the bound Kernel account (on this
            // chain) signs; the owner key is not used.
            if (smart.accountType !== 'kernel-v3.3') {
              await declineWith('Only Kernel smart accounts can sign with a passkey.');
              return;
            }
            const record = await passkeyRecordForAccount(item.chain, smart.address);
            if (!record || record.localStatus !== 'installed') {
              await declineWith('No passkey is installed on the connected smart account on this device.');
              return;
            }
            const { gate, native } = await loadPasskeyNative();
            if (!gate.ok || !native) {
              await declineWith(gate.ok ? 'The passkey module is not available.' : gate.reason);
              return;
            }
            const passkeySignature = await signHashWithPasskey({
              record,
              assert: makePasskeyAssert(native, record),
              hash: digest,
              chainId: loaded.bundle.chainId,
              expectedAccount: smart.address,
            });
            await respondApproved(composite, item.event.topic, item.event.id, toHex(passkeySignature));
            controller.complete(item.key);
            notifyTypedDataSigned(item);
            return;
          }
          // The OWNER key signs; signHashAsSmartAccount refuses unless the
          // owner's smart account is exactly the session's bound address.
          const signature = await signWith(EVM_CHAIN_ID, smart.owner, (signer) =>
            signHashAsSmartAccount(loaded.bundle, signer, digest, smart.address),
          );
          await respondApproved(composite, item.event.topic, item.event.id, toHex(signature.signature));
          controller.complete(item.key);
          notifyTypedDataSigned(item);
          return;
        }

        if (
          txQuote?.status !== 'ready-aa' ||
          txQuote.quote.sender.toLowerCase() !== smart.address.toLowerCase() ||
          txQuote.owner.toLowerCase() !== smart.owner.toLowerCase()
        ) {
          controller.release(item.key);
          return;
        }
        const { quote, bundle } = txQuote;
        const dappUrl = controller.dappUrl(item.event.topic);

        if (item.parsed.kind === 'calls') {
          const batch = item.parsed.batch;
          if (
            batch.id !== null &&
            (await findCallsRecord(batch.id, smart.address, dappUrl)) !== null
          ) {
            await declineWith('There is already a batch submitted with this id.', ERC5792_ERRORS.duplicateId);
            return;
          }
          // The dApp's name for the sent view, read before the send: the
          // dApp may end its connection while the operation is being sent,
          // and the name is then no longer in the session list (pass
          // p32-7d saw "Sent for A dApp."). It is the dApp's own claim, the
          // same name the sheet showed as "From dApp".
          const batchDapp = controller.dappName(item.event.topic);
          // An open outcome (no answer in time, a server error, a dropped
          // connection) completes the request like an accepted one, with the
          // userOpHash computed on this phone: the request never returns to
          // the queue, where a second approval could send it twice.
          const batchSent = await sentOrOpen(
            () => signWith(EVM_CHAIN_ID, smart.owner, (signer) => sendAa(bundle, signer, quote, aaSentMetaFor(item.event.topic))),
            'userop',
          );
          const userOpHash = batchSent.open ? batchSent.open.hash : batchSent.value.userOpHash;
          // Observers (wc-extensions.ts) learn that this batch went out, or
          // that its outcome is open; they cannot change anything.
          notifyWcEvent({
            kind: 'calls-sent',
            connection: connectionRefOf(item),
            calls: batch.calls,
            nowSec: Math.floor(Date.now() / 1000),
          });
          // ERC-5792: the id is returned once the bundler accepted the
          // operation (or once its outcome is open); inclusion is NOT awaited.
          const random = new Uint8Array(32);
          globalThis.crypto.getRandomValues(random);
          const id = batch.id ?? generateCallsId(random, userOpHash);
          await saveCallsRecord({
            id,
            userOpHash,
            chain: item.chain,
            from: smart.address,
            dappUrl,
            createdAt: Date.now(),
          }).catch(() => undefined);
          // The dApp is answered first, exactly as before; the sent view
          // (with the note field) follows. A failed reply is not a failed send.
          await answerDappThenShow({
            respond: () => respondApproved(composite, item.event.topic, item.event.id, { id }),
            complete: () => controller.complete(item.key),
            show: (dappNotified) =>
              setSent(
                wcSentResult({
                  kind: 'batch',
                  key: item.key,
                  dappName: batchDapp,
                  network: item.chain,
                  txid: null,
                  userOpHash,
                  dappNotified,
                  open: batchSent.open,
                }),
              ),
          });
          // ERC-5792 answers before inclusion; the view still learns the
          // bundle transaction's hash when it arrives, so a note saved under
          // the UserOperation hash moves to it (as on the Send screen).
          void waitForAaReceipt(bundle, userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }).then(
            ({ summary }) =>
              setSent((prev) =>
                withSentReceipt(prev, item.key, { kind: 'found', success: summary.success, txHash: summary.txHash }),
              ),
            () => setSent((prev) => withSentReceipt(prev, item.key, { kind: 'timeout' })),
          );
          return;
        }

        if (item.parsed.kind !== 'transaction') {
          controller.release(item.key);
          return;
        }
        // eth_sendTransaction: ONE call through the smart account. The dApp
        // expects a transaction hash, so wait for inclusion and answer with
        // the bundle transaction's hash — never with the userOpHash, which
        // eth_getTransactionReceipt would not find.
        // An open outcome is completed like an accepted operation (the
        // receipt is awaited by the userOpHash computed on this phone), never
        // put back in the queue.
        // The dApp's name is read before the send and the wait for inclusion,
        // during which the dApp may end its connection (as for a batch above).
        const txDapp = controller.dappName(item.event.topic);
        const txSent = await sentOrOpen(
          () => signWith(EVM_CHAIN_ID, smart.owner, (signer) => sendAa(bundle, signer, quote, aaSentMetaFor(item.event.topic))),
          'userop',
        );
        const userOpHash = txSent.open ? txSent.open.hash : txSent.value.userOpHash;
        let txHash: string | null = null;
        let included: boolean | null = null;
        try {
          const { summary } = await waitForAaReceipt(bundle, userOpHash, {
            timeoutMs: 120_000,
            pollMs: 3_000,
          });
          txHash = summary.txHash;
          included = summary.success;
        } catch {
          txHash = null;
        }
        if (!txHash) {
          await respondRejected(composite, item.event.topic, item.event.id, {
            code: -32603,
            message:
              `Submitted as UserOperation ${userOpHash}, but no transaction hash was ` +
              'available within two minutes. It may still be included.',
          }).catch(() => undefined);
          controller.complete(item.key);
          // Shown after the dApp was told; the note is kept under the
          // UserOperation hash (Activity finds it through the decoded row).
          setSent(
            wcSentResult({
              kind: 'not-included',
              key: item.key,
              dappName: txDapp,
              network: item.chain,
              txid: null,
              userOpHash,
              dappNotified: true,
              open: txSent.open,
            }),
          );
          return;
        }
        const includedTx = txHash;
        await answerDappThenShow({
          respond: () => respondApproved(composite, item.event.topic, item.event.id, includedTx),
          complete: () => controller.complete(item.key),
          show: (dappNotified) =>
            setSent(
              wcSentResult({
                kind: 'smart-transaction',
                key: item.key,
                dappName: txDapp,
                network: item.chain,
                txid: includedTx,
                userOpHash,
                dappNotified,
                success: included,
              }),
            ),
        });
      } catch (e) {
        controller.release(item.key);
        // The coin of the network the request was validated on ("test ETH"
        // on a test network), never a hard-coded "ETH".
        const { title, detail } =
          describeAaError(e, {
            accountType: smart.accountType === 'kernel-v3.3' ? 'kernel-v3.3' : 'simple',
            deployed: txQuote?.status === 'ready-aa' ? txQuote.quote.deployed : null,
          }) ?? describeSendError(e, feeSymbolForChain(item.chain), feeSymbolForChain(item.chain));
        Alert.alert(title, detail);
      }
    },
    [controller, composite, signWith, loadAaBundle],
  );

  const onApprove = useCallback(
    async (
      item: WcQueueItem,
      txQuote: TxQuoteState | null,
      overrideSimulation: boolean,
      connectAs: ConnectAs = 'eoa',
      messageSigner: MessageSigner = 'owner',
      identityAcknowledged = false,
      // Phase 27 item 2: the sheet's pre-prompt guard, for smart-account
      // requests only (WcApprovalSheet approveRequestTap); moved to the
      // stage that is really running before the device prompt.
      prePromptStep?: PrePromptStep,
    ) => {
      if (!controller) return;
      // canApprove, not canAct: nothing is approved while an earlier answer
      // is still being carried out for an item that has left the queue
      // (slice p32-7i, wc-controller.ts detachedKeys). The sheet disables its
      // approving buttons and says why (earlierAnswerRunning).
      if (!controller.canApprove(item.key)) return;
      // WalletConnect Verify (N-06): a scam-flagged or origin-mismatched
      // proposal or request is approvable only after the explicit risk
      // switch. Re-checked here (defense in depth: the sheet also disables
      // its approve buttons).
      if (!identityApprovalAllowed(item.identity, identityAcknowledged)) return;
      // A proposal cannot be approved while a watch-only account is active:
      // the wallet holds no key for it. Refused before any device check.
      if (item.type === 'proposal' && activeAccount?.watchOnly) {
        Alert.alert('Not connected', WATCH_ONLY_WC_REFUSAL);
        return;
      }
      const address = contextRef.current.address;
      if (!address) return;

      if (item.type === 'proposal') {
        const auth = await requireLocalAuth(`Connect to ${item.summary.name}`);
        if (!auth.ok) {
          Alert.alert('Not connected', auth.message);
          return;
        }
        if (!controller.beginApproval(item.key)) return; // locked, gone, or an earlier answer still running
        try {
          const activeChain = contextRef.current.activeChain;
          let connectAddress = address;
          let methods = WC_SUPPORTED_METHODS;
          if (connectAs === 'smart') {
            // Re-derive the smart account from the CURRENT configuration
            // (never from what the sheet displayed) and record the binding
            // before approving, so the first request already finds it.
            const index = contextRef.current.activeIndex;
            const loaded = index === null ? null : await loadAaBundle(index);
            if (!loaded || index === null) {
              throw new Error('No verified smart-account configuration exists for the active chain.');
            }
            connectAddress = await resolveAaSender(loaded.bundle, address);
            const binding: WcSmartBinding = {
              chain: activeChain,
              address: connectAddress,
              owner: address,
              accountIndex: index,
              accountType: loaded.bundle.accountType,
              factory: loaded.bundle.factory,
            };
            await controller.rememberSmartBinding(binding);
            // Kernel connections also offer the ERC-7715 methods (phase 8 item 2).
            methods = smartAccountMethodsFor(loaded.bundle.accountType);
          }
          const outcome = await approveProposal(
            composite,
            item.event,
            connectAddress,
            activeChain,
            methods,
          );
          if (!outcome.approved) Alert.alert('Connection rejected', outcome.reason);
        } catch (e) {
          Alert.alert('Connection failed', e instanceof Error ? e.message : 'Approval failed.');
        } finally {
          // Sessions first, so the launch marker never sees a transient
          // "no sessions and no pending proposal" state.
          controller.refreshSessions();
          controller.complete(item.key);
        }
        return;
      }

      if (
        (item.parsed.kind === 'transaction' || item.parsed.kind === 'calls' || item.parsed.kind === 'permissions') &&
        !txApprovalAllowed(txQuote, overrideSimulation)
      ) {
        return;
      }
      prePromptStep?.('final');
      // App-enforced spending limits (phase 12 item 3): after the eth_call /
      // bundler-estimate gate above, before the biometric gate below.
      if (
        (txQuote?.status === 'ready' || txQuote?.status === 'ready-aa') &&
        (item.parsed.kind === 'transaction' || item.parsed.kind === 'calls') &&
        !(await spendingGateForQuote({
          chain: contextRef.current.activeChain,
          owner: txQuote.status === 'ready' ? txQuote.from : txQuote.owner,
          from: txQuote.status === 'ready' ? txQuote.from : txQuote.owner,
          quote: txQuote.quote,
          url: txQuote.url,
        }))
      ) {
        return;
      }
      // Smart-account operations: the bundler's fee floor is re-read BEFORE
      // the device check (aa.ts checkAaQuoteBeforeApproval). When it rose
      // above the reviewed fees, nothing is approved; the request stays on
      // the sheet, which quotes it again (WcApprovalSheet's
      // aaQuoteGeneration), so the next Approve shows the new fee.
      if (item.smart && (txQuote?.status === 'ready-aa' || txQuote?.status === 'ready-permission')) {
        // The line names the bundler's gas estimate only when the check runs one.
        prePromptStep?.(aaQuoteHasPrePromptEstimate(txQuote.quote) ? 'bundler' : 'final');
        try {
          await checkAaQuoteBeforeApproval(txQuote.bundle.bundler, txQuote.quote);
        } catch (e) {
          const { title, detail } = describeAaError(e, {
            accountType: txQuote.quote.accountType,
            deployed: txQuote.quote.deployed,
            sender: txQuote.quote.sender,
          }) ?? { title: 'Not approved', detail: e instanceof Error ? e.message : String(e) };
          Alert.alert(title, detail);
          return;
        }
      }
      prePromptStep?.('final');
      const dapp = controller.dappName(item.event.topic);
      const promptTitle =
        item.parsed.kind === 'transaction'
          ? `Approve transaction for ${dapp}`
          : item.parsed.kind === 'calls'
            ? `Approve batch for ${dapp}`
            : item.parsed.kind === 'permissions'
              ? `Grant a session to ${dapp}`
              : `Sign for ${dapp}`;
      const auth = await requireLocalAuth(promptTitle);
      if (!auth.ok) {
        Alert.alert('Not approved', auth.message);
        return;
      }
      // Pass p28-emu5 finding 2: a smart-account request approved under the
      // sheet's pre-prompt guard shows the 'approved' line while the signing
      // key is prepared (pre-prompt-guard.ts afterDeviceApproval); other
      // requests carry no step and go on at once, as before.
      if (prePromptStep) await afterDeviceApproval(prePromptStep);
      if (!controller.beginApproval(item.key)) return; // locked, gone, or an earlier answer still running
      let stale: { code: number; message: string } | null;
      try {
        stale = controller.staleChainError(item) ?? controller.staleAccountError(item);
      } catch (e) {
        // A claim is never left held (slice p32-7i): from here on an item
        // that leaves the queue keeps approvals back until its claim ends.
        controller.release(item.key);
        Alert.alert('Not approved', e instanceof Error ? e.message : String(e));
        return;
      }
      if (stale) {
        // Release and immediately re-claim through decline() (same tick, so
        // nothing can interleave) to answer with the stale error
        // (UNSUPPORTED_CHAINS for a mode switch, UNSUPPORTED_ACCOUNTS for an
        // account switch).
        controller.release(item.key);
        await controller.decline(item.key, stale);
        Alert.alert('Request declined', stale.message);
        return;
      }
      if (item.smart) {
        await approveSmartRequest(item, item.smart, txQuote, messageSigner);
        return;
      }
      try {
        if (item.parsed.kind === 'calls' || item.parsed.kind === 'permissions') {
          controller.release(item.key);
          return; // batches and permissions exist only on smart-account sessions
        }
        if (item.parsed.kind === 'personal_sign' || item.parsed.kind === 'typed_data') {
          const digest =
            item.parsed.kind === 'personal_sign' ? item.parsed.digest : item.parsed.typedData.digest;
          // Signs only if the active account controls exactly the
          // session's bound address (re-checked just above).
          const signature = await signWith(EVM_CHAIN_ID, item.address, async (signer) =>
            signDigest(signer, digest),
          );
          await respondApproved(composite, item.event.topic, item.event.id, signature);
          controller.complete(item.key);
          notifyTypedDataSigned(item);
          return;
        }
        // Transaction: sign + broadcast through the existing EOA machinery,
        // then hand the transaction hash back to the dApp.
        if (
          txQuote?.status !== 'ready' ||
          txQuote.from.toLowerCase() !== item.address.toLowerCase()
        ) {
          controller.release(item.key);
          return;
        }
        const { quote, url } = txQuote;
        // Quote pinning, last check after the biometric gate: the sheet
        // re-quoted before the gate if the endpoint had moved, but the wallet
        // can move again while the OS prompt is up. Never sign a quote from
        // another endpoint; return the request to the sheet, whose next
        // Approve re-quotes on the endpoint now in use.
        let currentUrl: string | null = null;
        try {
          currentUrl = (await getEndpoint(EVM_CHAIN_ID))?.url ?? null;
        } catch {
          currentUrl = null;
        }
        const endpointChanged = quoteEndpointChange(url, currentUrl);
        if (endpointChanged) {
          controller.release(item.key);
          Alert.alert(
            QUOTE_ENDPOINT_CHANGED_TITLE,
            `${endpointChanged} The dApp's request is still waiting: tap Approve again to re-quote it.`,
          );
          return;
        }
        // An open outcome (no answer in time, a server error, a dropped
        // connection) is answered with the transaction hash computed on this
        // phone before the broadcast, as an accepted one is: the request never
        // returns to the queue, where a second approval would re-quote at the
        // next nonce and could send twice.
        // The dApp's name is read before the send, during which the dApp may
        // end its connection (as for a smart account's batch).
        const eoaDapp = controller.dappName(item.event.topic);
        const eoaSent = await sentOrOpen(
          () => signWith(EVM_CHAIN_ID, item.address, (signer) => sendEvm(url, signer, quote, evmChain.explorerTxBase)),
          'tx',
        );
        const broadcast = eoaSent.open ? { txid: eoaSent.open.hash } : eoaSent.value;
        // The transaction is (or may be) on the network from here on. A failed relay
        // reply must not be reported as a failed send, and the item must not
        // return to the queue as if nothing had happened. The dApp is
        // answered first; the sent view (with the note field) follows.
        await answerDappThenShow({
          respond: () => respondApproved(composite, item.event.topic, item.event.id, broadcast.txid),
          complete: () => controller.complete(item.key),
          show: (dappNotified) =>
            setSent(
              wcSentResult({
                kind: 'eoa-transaction',
                key: item.key,
                dappName: eoaDapp,
                network: item.chain,
                txid: broadcast.txid,
                userOpHash: null,
                dappNotified,
                open: eoaSent.open,
              }),
            ),
        });
      } catch (e) {
        controller.release(item.key);
        // The coin of the network the request was validated on ("test ETH"
        // on a test network).
        const { title, detail } = describeSendError(e, feeSymbolForChain(item.chain), feeSymbolForChain(item.chain));
        Alert.alert(title, detail);
      }
    },
    [controller, composite, signWith, evmChain.explorerTxBase, loadAaBundle, approveSmartRequest, activeAccount?.watchOnly],
  );

  const onReject = useCallback(
    (item: WcQueueItem) => {
      if (!controller) return;
      if (item.type === 'request' && item.parsed.kind === 'permissions') {
        // ERC-7715 answers with ERC-1193 codes: 4001 User Rejected Request.
        void controller.decline(item.key, {
          code: ERC7715_ERRORS.userRejected,
          message: 'The user declined the permission request.',
        });
        return;
      }
      void controller.decline(item.key);
    },
    [controller],
  );

  const sessions = useMemo<WcSessionView[]>(() => {
    const bindings = new Map(
      snapshot.smartBindings.map((b) => [smartBindingKey(b.chain, b.address), b] as const),
    );
    return snapshot.sessions.map((s) => {
      let smart: WcSmartBinding | null = null;
      for (const chain of s.chains) {
        for (const a of s.addresses) smart = smart ?? bindings.get(smartBindingKey(chain, a)) ?? null;
      }
      if (smart) {
        const ownerLabel = labelFor(smart.owner) ?? smart.owner;
        return {
          ...s,
          modeNote: sessionModeNote(s.chains, evmChain.caip2),
          accountNote:
            ethAddress && smart.owner.toLowerCase() !== ethAddress.toLowerCase()
              ? `This connection belongs to the smart account of ${ownerLabel}. Paused while ` +
                `another account is active: its requests are declined until you switch back.`
              : null,
          accountLabel: smartBindingLabel(smart, labelFor),
        };
      }
      return {
        ...s,
        modeNote: sessionModeNote(s.chains, evmChain.caip2),
        accountNote: sessionAccountNote(s.addresses, ethAddress, labelFor),
        accountLabel: s.addresses[0] ? labelFor(s.addresses[0]) : null,
      };
    });
  }, [snapshot.sessions, snapshot.smartBindings, evmChain.caip2, ethAddress, labelFor]);

  // The "Connected apps" notice: the newest one, until dismissed. Computed
  // here (before the context value) so a screen can render it inline.
  const head = hold ? null : snapshot.head;
  // The sent view needs a wallet (its note belongs to it). It is NOT
  // removed while the app is locked: LockGate hides everything it wraps,
  // this provider included, and keeping the view mounted keeps a note being
  // typed when the lock comes down.
  const sentShown = status === 'ready' ? sent : null;
  const latestNotice = !hold && !head && !sentShown ? (snapshot.notices[0] ?? null) : null;
  // Whether a sheet is drawn over the screen: exactly the condition under
  // which the sent view or the approval sheet renders below.
  const sheetShown = Boolean(sentShown) || Boolean(head);
  const [seenNoticeId, setSeenNoticeId] = useState(0);
  const visibleNotice = latestNotice && latestNotice.id > seenNoticeId ? latestNotice : null;
  const visibleNoticeId = visibleNotice?.id ?? null;
  const dismissVisibleNotice = useCallback(() => {
    if (visibleNoticeId !== null) setSeenNoticeId(visibleNoticeId);
  }, [visibleNoticeId]);
  // How many focused screens show the notice inline (see claimInlineNotices).
  const [inlineNoticeClaims, setInlineNoticeClaims] = useState(0);
  const claimInlineNotices = useCallback(() => {
    let released = false;
    setInlineNoticeClaims((n) => n + 1);
    return () => {
      if (released) return;
      released = true;
      setInlineNoticeClaims((n) => Math.max(0, n - 1));
    };
  }, []);

  const onSentDone = useCallback(() => setSent(null), []);

  const value = useMemo<WalletConnectContextValue>(
    () => ({
      projectId,
      client,
      initBusy,
      initError,
      ensureStarted,
      sessions,
      notices: snapshot.notices,
      dismissNotice: (id: number) => controller.dismissNotice(id),
      visibleNotice,
      dismissVisibleNotice,
      claimInlineNotices,
      browser,
      pair,
      disconnect,
    }),
    [
      projectId,
      client,
      initBusy,
      initError,
      ensureStarted,
      sessions,
      snapshot.notices,
      controller,
      visibleNotice,
      dismissVisibleNotice,
      claimInlineNotices,
      browser,
      pair,
      disconnect,
    ],
  );

  return (
    <WalletConnectContext.Provider value={value}>
      <View style={styles.fill}>
        {/* The screen behind a sheet (pass p33-25a findings 1, 2 and 6): while
            the sent view or the approval sheet is shown, nothing in here is
            reported to a screen reader (a11y.ts behindSheetA11yProps), so its
            focus cannot rest on, or be thrown back to, the screen behind, and
            the test-network banner no longer sits between Sign and Reject.
            This view is always rendered, so the screen behind is never
            remounted by a request, and collapsable={false} keeps it a real
            native view whether or not the props are set. It fills the same
            box as before, so nothing is drawn differently. A hardware
            keyboard can still move the input focus in here (p32-1l finding
            1): no React Native prop blocks a subtree's keyboard focus. */}
        <View style={styles.fill} collapsable={false} {...behindSheetA11yProps(sheetShown)}>
          {children}
        </View>
        {/* Floating over the screen, except while a screen shows it inline
            (the in-app browser, below its bar). */}
        {visibleNotice && inlineNoticeClaims === 0 ? (
          <ConnectedAppsNotice text={visibleNotice.text} onDismiss={dismissVisibleNotice} placement="floating" />
        ) : null}
        {/* The sent view comes first: the user finishes it (Done) before the
            next request's sheet shows. The dApp has already been answered. */}
        {sentShown ? (
          <WcSentView key={sentShown.key} result={sentShown} onDone={onSentDone} />
        ) : head ? (
          <WcApprovalSheet
            key={head.key}
            item={head}
            dappName={
              head.type === 'request' ? controller.dappName(head.event.topic) : head.summary.name
            }
            busy={snapshot.busyKey === head.key}
            earlierAnswerRunning={snapshot.answerOutstanding}
            evmChain={evmChain}
            address={head.type === 'request' ? head.address : ethAddress}
            accountLabel={(() => {
              // Smart-account requests are labeled with their OWNER account.
              const shown =
                head.type === 'request' ? (head.smart ? head.smart.owner : head.address) : ethAddress;
              if (!shown) return null;
              const suffix =
                ethAddress && shown.toLowerCase() === ethAddress.toLowerCase()
                  ? delegationLabelSuffix(activeDelegation.status)
                  : '';
              return `${labelFor(shown) ?? shown}${suffix}`;
            })()}
            importedKey={activeAccount?.imported === true}
            smartOption={smartOption}
            loadAaBundle={loadAaBundle}
            onApprove={(q, o, c, signer, ack, step) => onApprove(head, q, o, c, signer, ack, step)}
            onReject={() => onReject(head)}
          />
        ) : null}
      </View>
    </WalletConnectContext.Provider>
  );
}

/**
 * The "Connected apps" notice (notices come from WalletConnect and from the
 * in-app browser). 'floating' is the app-wide overlay near the top of the
 * window; 'inline' sits in the hosting screen's own layout and covers
 * nothing (the in-app browser puts it below its bar).
 */
export function ConnectedAppsNotice({
  text,
  onDismiss,
  placement,
}: {
  text: string;
  onDismiss: () => void;
  placement: 'floating' | 'inline';
}) {
  const theme = useTheme();
  return (
    <View
      style={[
        placement === 'floating' ? styles.notice : styles.noticeInline,
        { backgroundColor: theme.card, borderColor: theme.border },
      ]}
      accessibilityLiveRegion="polite"
    >
      <Text accessibilityRole="header" style={[styles.noticeTitle, { color: theme.text }]}>Connected apps</Text>
      <Text style={[styles.noticeText, { color: theme.text }]}>{text}</Text>
      <Pressable accessibilityRole="button" onPress={onDismiss} hitSlop={8}>
        <Text style={[styles.noticeDismiss, { color: theme.accent }]}>Dismiss</Text>
      </Pressable>
    </View>
  );
}

export function useWalletConnect(): WalletConnectContextValue {
  const ctx = useContext(WalletConnectContext);
  if (!ctx) throw new Error('useWalletConnect must be used inside WalletConnectProvider');
  return ctx;
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  notice: {
    position: 'absolute',
    top: 56,
    left: 16,
    right: 16,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 6,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  noticeInline: {
    borderBottomWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 4,
  },
  noticeTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  noticeText: {
    fontSize: 14,
    lineHeight: 20,
  },
  noticeDismiss: {
    fontSize: 14,
    fontWeight: '600',
    alignSelf: 'flex-end',
  },
});

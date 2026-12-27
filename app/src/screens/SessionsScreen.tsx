import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AsyncStorage } from '../wallet/store-keys';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { typeScale } from '../theme-tokens';
import { ScrollView } from '../components/ScrollView';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { allowScreenCaptureAsync, preventScreenCaptureAsync } from 'expo-screen-capture';
import {
  SUBSCRIPTION_NATIVE,
  httpTransport,
  parseSessionKeyGrant,
  subscriptionPeriodCount,
  toHex,
  type JsonRpcTransport,
  type DcaTerms,
  type KernelPermissionInstall,
  type SessionKeyGrant,
  type SubscriptionGrant,
} from '@shiba-wallet/chains-evm';
import type { RootStackParamList } from '../navigation';
import { Button, ImportedKeyNotice, screenStyle, TestNetworksOnlyCard, WarningBox, useFieldLabels } from '../components';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { localize, t, tx } from '../i18n/index';
import { periodText } from '../wallet/period-text';
import { ContactPicker, RecipientContactNotice } from '../components/Contacts';
import { GrantReview } from '../components/SessionGrantViews';
import { PayloadQr } from '../components/RecoveryViews';
import { SubscriptionKeyHandoverActions } from '../components/SubscriptionKeyHandover';
import { activeEvmNodeRunner, useClockTick, useOnAppActive } from '../components/RecurringDueBanner';
import { DcaCard, DcaFormView, DcaListHeading, DcaReviewView, type DcaFormState } from './DcaViews';
import { useTheme, type Theme } from '../theme';
import { getEndpoint, withEndpoint } from '../config/networks';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { requireLocalAuth } from '../wallet/biometric';
import { formatUnits, parseUnits } from '../wallet/balances';
import { EVM_CHAIN_ID, QUOTE_ENDPOINT_CHANGED_TITLE, describeSendError, quoteEndpointChange, sendEvm } from '../wallet/send';
import {
  aaQuoteAlongsideNotice,
  aaQuoteLaneNotice,
  checkAaQuoteBeforeApproval,
  createAaClientFromConfig,
  getAaConfig,
  sendAa,
  summarizeAaReceipt,
  type AaClientBundle,
  type AaSendQuote,
} from '../wallet/aa';
import { AaDepositNote } from '../components/AaDepositNote';
import { NOTE_VIEW_SCROLL_PROPS, TransactionNoteField, dismissKeyboardThenClose } from '../components/TransactionNoteField';
import { GasStandInNote, PrePromptCheckNote, usePrePromptGuard } from '../components/PrePromptCheckNote';
import { afterDeviceApproval, type PrePromptStep } from '../wallet/pre-prompt-guard';
import { findExactContact, listContacts, matchRecipient, type Contact } from '../wallet/contacts';
import { sessionKeyVault } from '../wallet/storage';
import { readinessGate, readinessRefusal } from '../config/readiness';
import { requestReminderSync } from '../wallet/notifications';
import {
  DCA_SOURCE,
  SESSIONS_AUDIT_NOTE,
  SESSIONS_INSTALL_MODE_NOTE,
  SESSIONS_WIPE_WARNING,
  SESSION_EXPIRY_PRESETS,
  buildManualGrant,
  describeSessionError,
  finalizeSessionInstall,
  finalizeSessionRevoke,
  forgetSession,
  installSession,
  isNodeEndpointFailure,
  isTransportFailure,
  loadSessionsFor,
  newSessionKey,
  pendingSessionOperation,
  prepareSessionInstall,
  prepareSessionRevoke,
  readSessionStatus,
  resetSessions,
  resolveSessionAccount,
  revokeSession,
  sendSessionCalls,
  sessionCanBeTested,
  sessionLocalStatusText,
  sessionProgressTitle,
  sessionRecordKey,
  sessionRevokeKeySentence,
  sessionStatusText,
  sessionTestCall,
  sessionTransportFor,
  revokeApprovalPrompt,
  revokeConfirmCopy,
  revokeDroppedNotice,
  revokeFollowsNotice,
  sessionCarriesTerms,
  sessionIsScheduled,
  dcaTermsOf,
  saveDcaLastSwap,
  unknownStatusFrom,
  validateGrantForAccount,
  type AllowedCallDraft,
  type SessionAccountResolution,
  type SessionChainStatus,
  type SessionProgressKind,
  type SessionRecord,
  directRevokeEarlierNotice,
  directRevokeKeySentence,
  directRevokeTriggerOfQuoteError,
  directRevokeTriggerSentence,
  finalizeSessionDirectRevoke,
  isDirectRevokeRefusedError,
  loadSessions,
  pendingDirectRevocation,
  prepareDirectSessionRevoke,
  readRevocationOverdue,
  revokeSessionDirect,
  type DirectRevokeQuote,
  type DirectRevokeTrigger,
} from '../wallet/sessions';
import { loadPendingRegistry } from '../wallet/pending-transactions';
import {
  SUBSCRIPTION_AUDIT_NOTE,
  SUBSCRIPTION_KEY_HOLDER_TEXT,
  SUBSCRIPTION_KEY_WARNING,
  SUBSCRIPTION_EXPIRED_UNHANDED_TEXT,
  SUBSCRIPTION_MAX_PAYMENTS,
  SUBSCRIPTION_PERIOD_PRESETS,
  SUBSCRIPTION_PERIOD_UNITS,
  SUBSCRIPTION_MAX_PERIOD_SECONDS,
  SUBSCRIPTION_REQUOTE_FEE_TOLERANCE_PERCENT,
  SUBSCRIPTION_REQUOTE_MESSAGE,
  SUBSCRIPTION_REQUOTE_TITLE,
  SUBSCRIPTION_START_NOTE,
  INSTALLED_PERMISSION_ID_LABEL,
  permissionIdAtStartNote,
  buildSubscription,
  buildSubscriptionKeyExport,
  customPeriodSeconds,
  cardShowsBatchingWarning,
  feeBudgetCapNote,
  feeBudgetPlaceholder,
  formFeeHintShown,
  feeBudgetPricingNote,
  feeBudgetSuggestionHint,
  feeBudgetTooSmallBlock,
  feeBudgetTooSmallWarning,
  fitFeeBudgetToInstall,
  type SubscriptionFeeSource,
  markSubscriptionKeyExported,
  readSubscriptionFeeFacts,
  readSubscriptionStatus,
  restartSubscriptionAt,
  sortSubscriptionRecords,
  subscriptionDisplayTitle,
  subscriptionFinalDatesLine,
  subscriptionGrantFor,
  subscriptionHandoverOffer,
  subscriptionInstallFeeCeiling,
  subscriptionInstallFunding,
  subscriptionKeyFileName,
  subscriptionKeyStatusText,
  subscriptionMeta,
  subscriptionNames,
  subscriptionMinPeriodSeconds,
  subscriptionPeriodPresets,
  subscriptionRequoteNeedsReview,
  subscriptionReview,
  subscriptionShortWindowWarning,
  subscriptionStatusLines,
  subscriptionSummary,
  subscriptionTokenChoices,
  loadSubscriptionTokenChoices,
  suggestedFeeBudget,
  termsOf,
  withSubscriptionFeeCeiling,
  type SubscriptionStatus,
  type SubscriptionTokenChoice,
} from '../wallet/subscriptions';
import {
  RECURRING_AUDIT_NOTE,
  RECURRING_CARD_NOTE,
  RECURRING_COMPLETED_TEXT,
  RECURRING_FORM_INTRO,
  RECURRING_KEY_HOLDER_TEXT,
  RECURRING_LATER_SLICE_NOTE,
  RECURRING_PAY_PROMPT_NOTE,
  RECURRING_SPENDING_NOTE,
  RECURRING_START_NOTE,
  RECURRING_WHILE_OPEN_NOTE,
  describeRecurringPaymentError,
  isRecurringNodeFailure,
  payRecurringPayment,
  planRecurringPayment,
  runRecurringPayment,
  recurringConfirmMessage,
  recurringAttemptLine,
  recurringDueState,
  recurringEndsAt,
  recurringFeeBudgetHint,
  recurringFinalDatesLine,
  recurringGrantFor,
  recurringKeyStatusText,
  recurringMeta,
  recurringNames,
  recurringReview,
  recurringShortWindowWarning,
  recurringStatusLines,
  recurringSummary,
  readStatusWithFailover,
  dcaDueState,
  scheduledDueHeadline,
  type RecurringPaymentPlan,
} from '../wallet/recurring';
import {
  DCA_DEFAULT_FLOOR_PERCENT,
  DCA_ESTIMATE_RESERVATION_NOTE,
  DCA_SWAP_GAS_ALLOWANCE,
  buildDcaTerms,
  dcaAttemptLine,
  dcaFeeBudgetCapNote,
  dcaConfirmMessage,
  dcaFinalDatesLine,
  dcaGrantForTerms,
  dcaLastSwapFrom,
  dcaMeta,
  dcaNetworkRefusal,
  dcaOutcomeLine,
  describeDcaSwapError,
  parseFloorPercent,
  payDcaSwap,
  planDcaSwap,
  readDcaMarket,
  restartDcaAt,
  runDcaSwap,
  type DcaSwapPlan,
} from '../wallet/dca';

type Props = NativeStackScreenProps<RootStackParamList, 'Sessions'>;

type Phase =
  | 'list'
  | 'form'
  | 'quoting'
  | 'confirm'
  | 'sending'
  | 'revoke-confirm'
  | 'progress'
  | 'sub-form'
  | 'sub-quoting'
  | 'sub-confirm'
  | 'sub-sending'
  | 'key-export';

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

/** The native amount typed into the subscription form, in wei (0 when it does not parse). */
function safeParseNative(text: string): bigint {
  try {
    return parseUnits(text.trim(), 18);
  } catch {
    return 0n;
  }
}
const EMPTY_DRAFT: AllowedCallDraft = { target: '', selector: '', valueCapEth: '' };

interface PendingInstall {
  /** In memory only until the install is submitted (then in the vault) or discarded (zeroed). */
  privateKey: Uint8Array;
  grant: SessionKeyGrant;
  install: KernelPermissionInstall;
  quote: AaSendQuote;
  /**
   * The bundle the quote was made through (its node may differ from the
   * screen's after an endpoint failover); the install is sent through it.
   */
  bundle: AaClientBundle;
}

/** A reviewed subscription waiting for the owner's approval (same lifetime rules as PendingInstall). */
interface PendingSubscription extends PendingInstall {
  subscription: SubscriptionGrant;
  choice: SubscriptionTokenChoice;
  /** The list card's title ("Subscription: <name>" or "Subscription to 0x…"; "Recurring payment …" for a recurring payment). */
  recordLabel: string;
  /** A merchant-pulled subscription, or a recurring payment this phone sends (same grant template). */
  mode: 'subscription' | 'recurring';
  /**
   * Set when Review lowered the unedited fee-budget pre-fill so that the
   * install's own worst-case fee is kept back (wei).
   */
  feeBudgetLowered?: { from: bigint; to: bigint; keptBack: bigint } | null;
  /**
   * What the fee budget was priced at when Review ran (readSubscriptionFeeFacts):
   * the fee the payments will be signed at, or the node's fee as a labelled
   * fallback; `edited` when the user typed the budget.
   */
  feePricing: { maxFeePerGas: bigint | null; source: SubscriptionFeeSource | null; edited: boolean };
}

/** A reviewed recurring swap waiting for the owner's approval (same lifetime rules as PendingInstall). */
interface PendingDca extends PendingInstall {
  terms: DcaTerms;
  recordLabel: string;
  floorBps: number;
  /** The QuoterV2 quote the floor was computed from (USDC base units). */
  quoteAtReview: bigint;
  feeBudgetLowered: { from: bigint; to: bigint; keptBack: bigint } | null;
  feePricing: { maxFeePerGas: bigint | null; source: SubscriptionFeeSource | null; edited: boolean };
}

const EMPTY_DCA_FORM: DcaFormState = {
  amount: '',
  floorPercent: DCA_DEFAULT_FLOOR_PERCENT,
  periodSeconds: SUBSCRIPTION_PERIOD_PRESETS[0]!.seconds,
  periodCustom: false,
  customCount: '',
  customUnit: 86400,
  count: '3',
  feeBudget: '',
  feeEdited: false,
  label: '',
};

interface SubscriptionFormState {
  merchant: string;
  choiceIndex: number;
  amount: string;
  /** The chosen preset period (used while periodCustom is false). */
  periodSeconds: number;
  /** True when the custom period field (a number of minutes, hours or days) is used. */
  periodCustom: boolean;
  customCount: string;
  /** One of SUBSCRIPTION_PERIOD_UNITS' seconds. */
  customUnit: number;
  payments: string;
  feeBudget: string;
  /**
   * True once the user typed a fee budget. Until then the field shows the
   * suggestion for the CURRENT payment count and period (suggestedFeeBudget),
   * so changing the number of payments changes the budget too.
   */
  feeEdited: boolean;
  label: string;
}

const EMPTY_SUBSCRIPTION_FORM: SubscriptionFormState = {
  merchant: '',
  choiceIndex: 0,
  amount: '',
  periodSeconds: SUBSCRIPTION_PERIOD_PRESETS[0]!.seconds,
  periodCustom: false,
  customCount: '',
  customUnit: 86400,
  payments: '3',
  feeBudget: '',
  feeEdited: false,
  label: '',
};

interface Progress {
  kind: SessionProgressKind;
  /** Subscriptions: the final dates the install carries (subscriptionFinalDatesLine). */
  finalTerms?: string | null;
  /** Subscriptions and recurring payments: the permission id that was installed (assigned at Start). */
  permissionId?: string | null;
  /** A recurring swap's decoded outcome (dca.ts dcaOutcomeLine). */
  outcomeLine?: string | null;
  /** CAIP-2 id of the network the operation was sent on (its record's chain), for the note. */
  network: string;
  userOpHash: string;
  state: 'pending' | 'done' | 'failed' | 'timeout';
  txHash: string | null;
  detail: string | null;
}

/**
 * Sessions (phase 8 item 2, app half): grant, test and revoke session keys
 * on the active account's Kernel account (a deployed Kernel v3.3 smart
 * account, or the EOA upgraded to Kernel v3.3 with EIP-7702) on the active
 * EVM chain. See ../wallet/sessions.ts for the storage and signing rules:
 * session private keys live only in expo-secure-store; the install and the
 * revocation are ordinary root-signed smart-account operations through the
 * normal confirm idioms (bundler estimate gate, network badge, fee,
 * biometric gate, signWith with expectAddress = the owner EOA); a session
 * operation is signed by the session key alone and never touches the owner
 * key.
 */
export function SessionsScreen({ navigation }: Props) {
  const theme = useTheme();
  // The screen's own texts go through the string table (phase 23 item 8);
  // the sentences the wallet modules build stay as written unless they are
  // an English table entry (localize).
  useI18n();
  const fieldLabel = useFieldLabels();
  const { accounts, activeAccount, signWith } = useWallet();
  const { evmChain } = usePrefs();
  const owner = accounts.find((a) => a.chainId === EVM_CHAIN_ID)?.address ?? null;
  const symbol = evmChain.displaySymbol;
  // Mainnet readiness (config/readiness.ts): session keys are test-network
  // only. Status reads, revoking and forgetting stay available; sessions.ts
  // refuses granting and using a session too.
  const readiness = readinessGate('session-keys', evmChain.caip2);

  const [bundle, setBundle] = useState<AaClientBundle | null>(null);
  const [resolution, setResolution] = useState<SessionAccountResolution | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [records, setRecords] = useState<SessionRecord[]>([]);
  const [listFlags, setListFlags] = useState<{ corrupt: boolean; unreadable: boolean }>({ corrupt: false, unreadable: false });
  const [statuses, setStatuses] = useState<Record<string, SessionChainStatus | 'loading'>>({});
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactsNetworkId, setContactsNetworkId] = useState<string | null>(null);

  const [phase, setPhase] = useState<Phase>('list');
  // Phase 27 item 2: the smart-account confirm's busy state while the checks before the device prompt run.
  const prePrompt = usePrePromptGuard();
  const [drafts, setDrafts] = useState<AllowedCallDraft[]>([{ ...EMPTY_DRAFT }]);
  const [expirySeconds, setExpirySeconds] = useState(SESSION_EXPIRY_PRESETS[1]!.seconds);
  const [gasBudgetEth, setGasBudgetEth] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [pickerFor, setPickerFor] = useState<number | null>(null);
  const pending = useRef<PendingInstall | null>(null);
  const [pendingView, setPendingView] = useState<PendingInstall | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<{
    record: SessionRecord;
    quote: AaSendQuote;
    bundle: AaClientBundle;
    /** "Revoke and forget" of a completed recurring payment: forgotten once the revocation is read back. */
    forgetAfter?: boolean;
  } | null>(null);
  // Slice p31-3: the revoke confirm's early notice that an earlier operation
  // from this account still waits on the revocation's lane (aa.ts
  // aaQuoteLaneNotice), read once per quote in the background as the Send
  // screen reads it. It never blocks the confirm and never disables the
  // button: the check before the device prompt is what refuses.
  const [revokeLaneNotice, setRevokeLaneNotice] = useState<{ quote: object; text: string } | null>(null);
  const revokeQuote = revokeTarget?.quote ?? null;
  useEffect(() => {
    if (!revokeQuote) return;
    let current = true;
    void aaQuoteLaneNotice(revokeQuote).then((text) => {
      if (current && text) setRevokeLaneNotice({ quote: revokeQuote, text });
    });
    return () => {
      current = false;
    };
  }, [revokeQuote]);
  // Slice p31-3b: per card (sessionRecordKey), why the revocation by a direct transaction from the regular account is
  // offered (sessions.ts directRevokeTriggerOfQuoteError, readRevocationOverdue); a card with no entry offers nothing.
  const [directOffers, setDirectOffers] = useState<Record<string, DirectRevokeTrigger>>({});
  // The direct revocation on the revoke confirm (the same phase as the bundler path's), with the endpoint it was quoted on.
  const [directTarget, setDirectTarget] = useState<DirectRevokeQuote | null>(null);
  const [directBusy, setDirectBusy] = useState(false);
  // True from the tap on the direct revocation's "Sign and send" until its handler returns. A ref, not state: a
  // second tap that arrives before the next render must find it set, so that one tap means one device prompt and
  // one broadcast (the bundler path's confirm has the same protection through its pre-prompt guard).
  const directSending = useRef(false);
  // With no bundler set the list below is not built (loadSessionContext); this account's permissions on this network
  // are then listed from the stored records, for the direct revocation only.
  const [noBundler, setNoBundler] = useState(false);
  const [noBundlerRecords, setNoBundlerRecords] = useState<SessionRecord[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [subForm, setSubForm] = useState<SubscriptionFormState>(EMPTY_SUBSCRIPTION_FORM);
  const [subPickerOpen, setSubPickerOpen] = useState(false);
  const subPending = useRef<PendingSubscription | null>(null);
  const [subPendingView, setSubPendingView] = useState<PendingSubscription | null>(null);
  const [subStatuses, setSubStatuses] = useState<Record<string, SubscriptionStatus | 'loading'>>({});
  /**
   * Which grant the subscription form builds: a merchant-pulled subscription,
   * a recurring payment this phone sends, or a recurring swap this phone sends
   * (phase 19 item 2; its own form and review, ./DcaViews.tsx).
   */
  const [subMode, setSubMode] = useState<'subscription' | 'recurring' | 'dca'>('subscription');
  const [dcaForm, setDcaForm] = useState<DcaFormState>(EMPTY_DCA_FORM);
  const dcaPending = useRef<PendingDca | null>(null);
  const [dcaPendingView, setDcaPendingView] = useState<PendingDca | null>(null);
  /** The last live quote read on the form (for the amount it was read for). */
  const [dcaQuote, setDcaQuote] = useState<{ amountIn: bigint; amountOut: bigint } | null>(null);
  const [dcaQuoteError, setDcaQuoteError] = useState<string | null>(null);
  const [dcaQuoting, setDcaQuoting] = useState(false);
  /** The last refused payment attempt per recurring card (plain sentence; the card stays). */
  const [payRefusals, setPayRefusals] = useState<Record<string, string>>({});
  /** The recurring card whose payment is being checked or sent (its buttons are disabled meanwhile). */
  const [payingKey, setPayingKey] = useState<string | null>(null);
  /**
   * Facts for the fee-budget suggestion (null until read): the fee the
   * payments will be signed at (the bundler's floor plus headroom; the node's
   * fee only as a labelled fallback), the Kernel account's balance and its
   * EntryPoint deposit.
   */
  // The part of the install's worst-case fee the balance pays, from the last
  // review quote (null before the first review): the fee-budget pre-fill
  // keeps it back.
  const [subInstallKeepBack, setSubInstallKeepBack] = useState<bigint | null>(null);
  const [subFeeFacts, setSubFeeFacts] = useState<{
    maxFeePerGas: bigint | null;
    feeSource: SubscriptionFeeSource | null;
    balance: bigint | null;
    deposit: bigint | null;
  }>({
    maxFeePerGas: null,
    feeSource: null,
    balance: null,
    deposit: null,
  });
  /** What the subscription confirm's spinner is doing: re-quoting with the restarted clock, or signing. */
  const [subSendStage, setSubSendStage] = useState<'requote' | 'signing'>('signing');
  /** The key hand-over payload: in memory only while the export screen is open. */
  const [keyExport, setKeyExport] = useState<{ record: SessionRecord; text: string; fileName: string } | null>(null);
  // Native, the chain's known tokens, then the user's tracked tokens on the
  // same chain (loaded asynchronously; the synchronous list is its prefix,
  // so a choice made before the load completes keeps its meaning).
  const baseTokenChoices = useMemo(() => subscriptionTokenChoices(evmChain.caip2, symbol), [evmChain.caip2, symbol]);
  const tokenChoicesKey = `${evmChain.caip2}|${symbol}`;
  const [loadedTokenChoices, setLoadedTokenChoices] = useState<{ key: string; list: SubscriptionTokenChoice[] } | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadSubscriptionTokenChoices(evmChain.caip2, symbol).then(
      (list) => {
        if (!cancelled) setLoadedTokenChoices({ key: tokenChoicesKey, list });
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [evmChain.caip2, symbol, tokenChoicesKey]);
  const tokenChoices =
    loadedTokenChoices && loadedTokenChoices.key === tokenChoicesKey ? loadedTokenChoices.list : baseTokenChoices;

  // The subscription key on screen must not end up in screenshots or the
  // app switcher (same guard as the recovery-phrase screens).
  useEffect(() => {
    if (phase !== 'key-export') return undefined;
    preventScreenCaptureAsync('subscription-key').catch(() => {});
    return () => {
      allowScreenCaptureAsync('subscription-key').catch(() => {});
    };
  }, [phase]);

  useEffect(() => {
    navigation.setOptions({ title: tx('Sessions') });
  }, [navigation]);

  /** Zeroes and drops an unsubmitted session key. */
  const discardPending = useCallback(() => {
    pending.current?.privateKey.fill(0);
    pending.current = null;
    setPendingView(null);
    subPending.current?.privateKey.fill(0);
    subPending.current = null;
    setSubPendingView(null);
    dcaPending.current?.privateKey.fill(0);
    dcaPending.current = null;
    setDcaPendingView(null);
  }, []);
  useEffect(() => discardPending, [discardPending]);

  const account = resolution?.ok ? resolution.account : null;

  // Resolve the active account's Kernel account through the AA bundle.
  // State is set only from promise callbacks (never synchronously in the
  // effect), per the react-hooks lint rules this app follows.
  const setup = useCallback(() => {
    if (!owner || !activeAccount) return;
    loadSessionContext(owner, activeAccount.index, evmChain.caip2, BigInt(evmChain.chainIdDecimal)).then(
      (ctx) => {
        setSetupError(null);
        setContactsNetworkId(ctx.contactsNetworkId);
        setBundle(ctx.bundle);
        setResolution(ctx.resolution);
        setNoBundler(ctx.noBundler);
      },
      (e: unknown) => {
        // An endpoint that did not answer is described in plain words with
        // the sanitized detail, never as a raw platform exception.
        const { title, detail } = describeSessionError(e, { accountType: 'kernel-v3.3', symbol: '', stage: 'quote' }, (err) => ({
          title: err instanceof Error ? err.message : String(err),
          detail: '',
        }));
        setSetupError(detail ? `${title}\n${detail}` : title);
      },
    );
  }, [owner, activeAccount, evmChain.caip2, evmChain.chainIdDecimal]);
  useEffect(setup, [setup]);

  // Operations this screen instance is already waiting for (its own sends,
  // and ones resumed from the stored list below), by userOpHash.
  const waitingFor = useRef(new Set<string>());
  const reloadRef = useRef<() => void>(() => undefined);
  const reloadNoBundlerRef = useRef<() => void>(() => undefined);
  /**
   * Slice p31-3b: a revocation sent as the regular account's own transaction and not yet settled is resumed from the
   * stored record (as the bundler path's operations are below): the record becomes revoked only once the transaction
   * is included and the permission reads back as removed (sessions.ts finalizeSessionDirectRevoke). Needs no bundler.
   */
  const resumeDirect = useCallback((r: SessionRecord) => {
    const direct = pendingDirectRevocation(r);
    if (!direct || waitingFor.current.has(direct.txHash)) return;
    waitingFor.current.add(direct.txHash);
    void (async () => {
      const registry = await loadPendingRegistry().catch(() => null);
      return withEndpoint(EVM_CHAIN_ID, (endpoint) =>
        finalizeSessionDirectRevoke(httpTransport(endpoint.url), r, AsyncStorage, {
          timeoutMs: 60_000,
          pendingRecords: registry?.records ?? [],
        }),
      );
    })().then(
      () => {
        requestReminderSync('full');
        reloadRef.current();
        reloadNoBundlerRef.current();
      },
      // Not included yet (or unreadable): "Refresh status" tries again.
      () => waitingFor.current.delete(direct.txHash),
    );
  }, []);
  /**
   * Runs a status read on the RPC endpoint in use now, under the endpoint
   * failover rule (networks.ts withEndpoint, through recurring.ts
   * readStatusWithFailover): a read that came back 'unknown' because a
   * default endpoint did not answer is repeated once on the next healthy
   * default (the other screens' rule; bug 4 of the 2026-10-04 emulator run).
   * Without any resolvable endpoint the read goes through the screen's
   * bundle, as before.
   */
  const readWithFailover = useCallback(
    async <S extends { kind: string; endpointFailure?: boolean }>(read: (node: JsonRpcTransport) => Promise<S>): Promise<S> => {
      try {
        return await readStatusWithFailover(activeEvmNodeRunner, read);
      } catch (e) {
        if (bundle) return read(bundle.node);
        throw e;
      }
    },
    [bundle],
  );
  /** Re-reads one record's on-chain status (and its subscription counters), and resumes an unsettled operation. */
  const refreshRecord = useCallback(
    (r: SessionRecord) => {
      if (!bundle) return;
      const key = sessionRecordKey(r.chain, r.account, r.permissionId);
      setStatuses((prev) => ({ ...prev, [key]: 'loading' }));
      void readWithFailover((node) => readSessionStatus(node, r))
        .catch((e: unknown) => unknownStatusFrom(e))
        .then((st) => setStatuses((prev) => ({ ...prev, [key]: st })));
      if ((sessionCarriesTerms(r.source) && r.subscription) || (r.source === DCA_SOURCE && r.dca)) {
        setSubStatuses((prev) => ({ ...prev, [key]: 'loading' }));
        void readWithFailover((node) => readSubscriptionStatus(node, r))
          .catch((e: unknown): SubscriptionStatus => unknownStatusFrom(e))
          .then((st) => setSubStatuses((prev) => ({ ...prev, [key]: st })));
      }
      // An install or revocation that was sent but never settled — the
      // screen that sent it was closed or remounted while it waited (the
      // phase 10 emulator run lost the install's success screen that way) —
      // is resumed from the stored record, so its hash and outcome are never
      // lost.
      // A recurring swap whose last swap was handed to the bundler but whose
      // receipt was never read (the screen closed, or two minutes passed):
      // asked once more, briefly; the decoded outcome then replaces 'pending'.
      const lastSwap = r.source === DCA_SOURCE ? r.dca?.lastSwap : null;
      if (lastSwap && lastSwap.outcome === 'pending' && !waitingFor.current.has(lastSwap.userOpHash)) {
        waitingFor.current.add(lastSwap.userOpHash);
        void bundle.client
          .waitForReceipt(lastSwap.userOpHash, { timeoutMs: 6_000, pollMs: 2_000 })
          .then(async (raw) => {
            const summary = summarizeAaReceipt(raw);
            const settled = dcaLastSwapFrom({
              terms: dcaTermsOf(r),
              quotedOut: BigInt(lastSwap.quotedOut),
              minimumOut: BigInt(lastSwap.askedMinimum),
              userOpHash: lastSwap.userOpHash,
              at: lastSwap.at,
              receipt: raw,
              txHash: summary.txHash,
              success: summary.success,
            });
            // Still undecided: nothing is stored, so the list is not reloaded
            // (a reload would ask again at once).
            if (settled.outcome === 'pending') return false;
            await saveDcaLastSwap(r, settled, AsyncStorage);
            return true;
          })
          .then(
            (changed) => {
              if (changed) reloadRef.current();
            },
            () => undefined,
          )
          .finally(() => waitingFor.current.delete(lastSwap.userOpHash));
      }
      const op = pendingSessionOperation(r);
      if (op && !waitingFor.current.has(op.userOpHash)) {
        waitingFor.current.add(op.userOpHash);
        const settle = op.kind === 'install' ? finalizeSessionInstall : finalizeSessionRevoke;
        void settle(bundle, r, AsyncStorage).then(
          () => {
            // Local reminders: a set-up or revocation that settled changes
            // what is scheduled (notifications.ts requestReminderSync).
            requestReminderSync('full');
            reloadRef.current();
          },
          // Not included yet (or unreadable): "Refresh status" tries again.
          () => waitingFor.current.delete(op.userOpHash),
        );
      }
      // Slice p31-3b: a revocation by direct transaction is resumed; a revocation that has waited at the bundler for
      // more than ten minutes makes the card offer the direct transaction.
      resumeDirect(r);
      if (r.localStatus === 'revoking' && r.revokeUserOpHash) {
        void readRevocationOverdue({ node: bundle.node, bundler: bundle.bundler }, r).then(
          (overdue) => {
            if (overdue) setDirectOffers((prev) => (prev[key] ? prev : { ...prev, [key]: 'revocation-overdue' }));
          },
          () => undefined,
        );
      }
    },
    [bundle, readWithFailover, resumeDirect],
  );
  const reloadList = useCallback(() => {
    if (!account) return;
    loadSessionsFor(evmChain.caip2, account).then(
      (load) => {
        setRecords(load.records);
        setListFlags({ corrupt: load.corrupt, unreadable: load.unreadable });
        for (const r of load.records) refreshRecord(r);
      },
      () => setListFlags({ corrupt: true, unreadable: true }),
    );
  }, [account, evmChain.caip2, refreshRecord]);
  useEffect(() => {
    reloadRef.current = reloadList;
  }, [reloadList]);
  /** Slice p31-3b: with no bundler set, this account's stored permissions on this network, their status read from the node. */
  const reloadNoBundler = useCallback(() => {
    if (!owner || !noBundler) return;
    loadSessions(AsyncStorage).then(
      (load) => {
        const mine = load.records.filter((r) => r.chain === evmChain.caip2 && r.owner.toLowerCase() === owner.toLowerCase());
        setNoBundlerRecords(mine);
        for (const r of mine) {
          const key = sessionRecordKey(r.chain, r.account, r.permissionId);
          setStatuses((prev) => ({ ...prev, [key]: 'loading' }));
          void readWithFailover((node) => readSessionStatus(node, r))
            .catch((e: unknown) => unknownStatusFrom(e))
            .then((st) => setStatuses((prev) => ({ ...prev, [key]: st })));
          resumeDirect(r);
          setDirectOffers((prev) => (prev[key] ? prev : { ...prev, [key]: 'no-bundler' }));
        }
      },
      () => setListFlags({ corrupt: true, unreadable: true }),
    );
  }, [owner, noBundler, evmChain.caip2, readWithFailover, resumeDirect]);
  useEffect(() => {
    reloadNoBundlerRef.current = reloadNoBundler;
  }, [reloadNoBundler]);
  useFocusEffect(reloadNoBundler);
  // Loads on mount and again every time the screen comes back into focus
  // (finding 5 of the rehearsal: counts stayed stale until a manual refresh).
  useFocusEffect(reloadList);
  // Finding 2 of the 2026-10-09 recurring-payments rehearsal: after the app
  // came back (and was unlocked) the card still said "Payment due now (since
  // 01:55)" until Refresh, because the screen kept its focus and the due
  // state was worked out only when it rendered. Now, while this screen is
  // focused, the due state is re-evaluated every 30 seconds from the facts
  // already read (useClockTick: local arithmetic only, no network), and a
  // return to the foreground re-reads every record (a full read, like focus
  // and Refresh status) and refreshes the clock.
  const isFocused = useIsFocused();
  useOnAppActive(reloadList, isFocused);
  const nowTick = useClockTick(30_000, isFocused);

  useEffect(() => {
    if (!contactsNetworkId) return;
    listContacts(contactsNetworkId).then(setContacts, () => setContacts([]));
  }, [contactsNetworkId]);
  const nameFor = useCallback(
    (address: string) => (contactsNetworkId ? (findExactContact(contactsNetworkId, address, contacts)?.name ?? null) : null),
    [contacts, contactsNetworkId],
  );

  /** Plain-language error for this screen's steps (sessions.ts describeSessionError). */
  const describe = useCallback(
    (e: unknown, stage: 'quote' | 'send') =>
      describeSessionError(e, { accountType: bundle?.accountType ?? 'kernel-v3.3', symbol, stage }, describeSendError),
    [bundle, symbol],
  );

  /**
   * Runs a quote on a bundle built for the RPC endpoint in use NOW, under
   * the endpoint failover rule (networks.ts withEndpoint): when the node of
   * a default endpoint does not answer, the quote is repeated once on the
   * next healthy default. Only node failures move it (a bundler that does
   * not answer is not a reason to change the RPC endpoint). The bundle is
   * returned with the result: the operation is later sent through the same
   * bundle it was quoted on. A recurring payment's send runs through it too
   * (onPayNow): its node requests all precede the submission.
   */
  const quoteOnNode = useCallback(
    async <T,>(op: (b: AaClientBundle) => Promise<T>): Promise<{ value: T; bundle: AaClientBundle }> => {
      if (!owner || !activeAccount) throw new Error('No Ethereum address for this account.');
      const config = await getAaConfig(evmChain.caip2);
      const outcome = await withEndpoint(
        EVM_CHAIN_ID,
        async (endpoint) => {
          const b = createAaClientFromConfig(config, {
            nodeUrl: endpoint.url,
            chainId: BigInt(evmChain.chainIdDecimal),
            accountIndex: activeAccount.index,
            ownerAddress: owner,
            transportFor: sessionTransportFor(endpoint.url, httpTransport, {
              paymasterUrl: config.paymasterUrl,
              plainHttp: true,
              // Slice p31-3b: a bundler that did not answer is told apart (directRevokeTriggerOfQuoteError).
              bundlerUrl: config.bundlerUrl,
            }),
          });
          return { value: await op(b), bundle: b };
        },
        { isFailure: isNodeEndpointFailure },
      );
      return outcome.value;
    },
    [owner, activeAccount, evmChain.caip2, evmChain.chainIdDecimal],
  );

  /**
   * Reads the subscription form's fee facts (the fee the payments will be
   * signed at, Kernel balance and EntryPoint deposit) from the endpoint in
   * use now, failing over once when a default endpoint did not answer. The
   * fee is priced exactly as the payments are (sessions.ts sendSessionCalls:
   * the node's suggestion raised to the bundler's floor plus headroom), so
   * the screen's bundler is passed; without one the node's fee is used and
   * labelled. Returns null when nothing could be read.
   */
  const refreshSubFeeFacts = useCallback(async () => {
    if (!account) return null;
    const bundler = bundle?.bundler ?? null;
    try {
      const { value } = await withEndpoint(
        EVM_CHAIN_ID,
        async (endpoint) => {
          const facts = await readSubscriptionFeeFacts(httpTransport(endpoint.url), account, { bundler });
          const unreachable = facts.failures.find((f) => isTransportFailure(f));
          if (unreachable && facts.maxFeePerGas === null && facts.balance === null) throw unreachable;
          return facts;
        },
        // Also Expo's "fetch failed: …" errors (sessions.ts isTransportFailure).
        { isFailure: isTransportFailure },
      );
      const facts = {
        maxFeePerGas: value.maxFeePerGas,
        feeSource: value.feeSource,
        balance: value.balance,
        deposit: value.deposit,
      };
      setSubFeeFacts(facts);
      return facts;
    } catch {
      return null;
    }
  }, [account, bundle]);

  // Finding 2 of the 2026-10-04 emulator run: the fee facts are read when
  // the subscription form opens AND every time it comes back into focus
  // (for example after funding the account from the Send screen), not once.
  useFocusEffect(
    useCallback(() => {
      if (phase === 'sub-form') void refreshSubFeeFacts();
    }, [phase, refreshSubFeeFacts]),
  );

  // ------------------------------------------------------------ actions

  const onReview = async () => {
    if (!bundle || !account || !owner) return;
    setFormError(null);
    discardPending();
    const key = newSessionKey();
    let grant: SessionKeyGrant;
    const now = Math.floor(Date.now() / 1000);
    try {
      grant = buildManualGrant({ sessionKey: key.address, drafts, expirySeconds, gasBudgetEth, now });
    } catch (e) {
      key.privateKey.fill(0);
      setFormError(e instanceof Error ? e.message : String(e));
      return;
    }
    // The engine's refusal (self-calls, wildcard targets, duplicates, the
    // window) is shown verbatim.
    const refusal = validateGrantForAccount(grant, account, now);
    if (refusal) {
      key.privateKey.fill(0);
      setFormError(refusal);
      return;
    }
    setPhase('quoting');
    try {
      const {
        value: { install, quote },
        bundle: quotedOn,
      } = await quoteOnNode((b) => prepareSessionInstall(b, owner, account, grant, { now }));
      pending.current = { privateKey: key.privateKey, grant, install, quote, bundle: quotedOn };
      setPendingView(pending.current);
      setPhase('confirm');
    } catch (e) {
      key.privateKey.fill(0);
      const { title, detail } = describe(e, 'quote');
      setFormError(`${title}\n${detail}`);
      setPhase('form');
    }
  };

  /**
   * Granting a session key, under the pre-prompt guard (phase 27 item 2, as on the Lend
   * screen): from the tap until the handler returns the confirm's buttons
   * are disabled and a second tap starts nothing; the busy line shows while
   * the bundler check ('bundler') and then the checks after it ('final') run, before
   * the device prompt.
   */
  const onInstallTap = () => void prePrompt.guard.run((step) => onInstall(step));
  const onInstall = async (step: PrePromptStep) => {
    const p = pending.current;
    if (!p || !account || !owner || !resolution?.ok || !activeAccount) return;
    const sendBundle = p.bundle;
    // The bundler's fee floor, BEFORE the device check (aa.ts
    // checkAaQuoteBeforeApproval): when it rose above the reviewed fees, back
    // to the form, where Review creates a fresh key and quote; nothing was
    // approved or stored.
    try {
      await checkAaQuoteBeforeApproval(sendBundle.bundler, p.quote);
    } catch (e) {
      const { title, detail } = describe(e, 'send');
      Alert.alert(title, detail);
      discardPending();
      setPhase('form');
      return;
    }
    step('final');
    const auth = await requireLocalAuth('Approve granting this session');
    if (!auth.ok) {
      Alert.alert(tx('Not granted'), auth.message);
      return;
    }
    await afterDeviceApproval(step);
    setPhase('sending');
    try {
      const { record, userOpHash } = await installSession({
        quote: p.quote,
        install: p.install,
        grant: p.grant,
        chain: evmChain.caip2,
        account,
        owner,
        accountIndex: activeAccount.index,
        accountKind: resolution.kind,
        label: 'Manual',
        source: 'manual',
        sessionPrivateKey: p.privateKey,
        store: AsyncStorage,
        vault: sessionKeyVault,
        // The OWNER key signs the install (root validator), only for the
        // owner EOA the quote was prepared for.
        submit: (q) => signWith(EVM_CHAIN_ID, owner, (signer) => sendAa(sendBundle, signer, q, { kind: 'session-setup' })),
      });
      discardPending();
      waitingFor.current.add(userOpHash);
      setProgress({ kind: 'install', network: record.chain, userOpHash, state: 'pending', txHash: null, detail: null });
      setPhase('progress');
      void finalizeSessionInstall(sendBundle, record, AsyncStorage).then(
        ({ receipt, status }) =>
          setProgress((prev) =>
            prev && prev.userOpHash === userOpHash
              ? {
                  ...prev,
                  state: receipt.success === false ? 'failed' : 'done',
                  txHash: receipt.txHash,
                  detail: sessionStatusText(status),
                }
              : prev,
          ),
        () => setProgress((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, state: 'timeout' } : prev)),
      );
      reloadList();
    } catch (e) {
      const { title, detail } = describe(e, 'send');
      Alert.alert(title, detail);
      // The quote went out once and is used up (aa.ts
      // claimQuoteForSubmission): back to the form, where Review creates a
      // fresh key and quote. The failed attempt stays in the list as a
      // "failed" record until the chain shows it can be forgotten.
      discardPending();
      setPhase('form');
      reloadList();
    }
  };

  // ------------------------------------------------------------ subscriptions

  const onSubOpen = (mode: 'subscription' | 'recurring' | 'dca') => {
    setFormError(null);
    setSubMode(mode);
    if (mode === 'dca') {
      setDcaForm({ ...EMPTY_DCA_FORM, periodSeconds: subscriptionPeriodPresets(evmChain.testnet)[0]!.seconds });
      setDcaQuote(null);
      setDcaQuoteError(null);
    }
    // "2 minutes (testing)" exists only on test networks: start from the
    // first preset this network offers.
    setSubForm({ ...EMPTY_SUBSCRIPTION_FORM, periodSeconds: subscriptionPeriodPresets(evmChain.testnet)[0]!.seconds });
    setSubFeeFacts({ maxFeePerGas: null, feeSource: null, balance: null, deposit: null });
    setSubInstallKeepBack(null);
    // The fee facts for the suggestion (shown and editable) are read by the
    // focus effect above as soon as the form is on screen, and again
    // whenever it regains focus and at Review.
    setPhase('sub-form');
  };

  /**
   * The fee budget the form shows: the user's own figure once typed, else
   * the suggestion for the current payment count, capped at what the
   * account can spare (findings 3 of the rehearsal).
   */
  const subChoice = tokenChoices[subForm.choiceIndex];
  const subNativeAmount = subChoice?.token === SUBSCRIPTION_NATIVE ? safeParseNative(subForm.amount) : 0n;
  const feeSuggestion = suggestedFeeBudget({
    payments: Number(subForm.payments.trim()),
    maxFeePerGas: subFeeFacts.maxFeePerGas,
    balance: subFeeFacts.balance,
    nativeAmountPerPayment: subNativeAmount,
    installFeeFromBalance: subInstallKeepBack,
  });
  const subFeeBudgetText = subForm.feeEdited
    ? subForm.feeBudget
    : feeSuggestion.wei !== null
      ? formatUnits(feeSuggestion.wei, 18, 18)
      : '';

  /** The fee-budget note's facts for a subscription paid in a token (null for the native currency). */
  const tokenNoteContext = (
    choice: SubscriptionTokenChoice | undefined,
    facts: { balance: bigint | null; deposit: bigint | null },
    installFee: bigint | null,
  ) =>
    choice && choice.token !== SUBSCRIPTION_NATIVE
      ? { tokenSymbol: choice.symbol, balance: facts.balance, deposit: facts.deposit, installFee }
      : null;

  const onSubReview = async () => {
    if (!bundle || !account || !owner) return;
    setFormError(null);
    discardPending();
    const choice = tokenChoices[subForm.choiceIndex];
    if (!choice) return;
    let periodSeconds = subForm.periodSeconds;
    if (subForm.periodCustom) {
      const custom = customPeriodSeconds(subForm.customCount, subForm.customUnit, evmChain.testnet);
      if (!custom.ok) {
        setFormError(custom.error);
        return;
      }
      periodSeconds = custom.seconds;
    }
    setPhase('sub-quoting');
    // Finding 2 of the 2026-10-04 emulator run: the suggestion is built on
    // the balance, deposit and fee as they are NOW, not as they were when the
    // form opened. A typed budget is used as typed.
    const facts = (await refreshSubFeeFacts()) ?? subFeeFacts;
    let feeBudgetText = subForm.feeBudget;
    if (!subForm.feeEdited) {
      const fresh = suggestedFeeBudget({
        payments: Number(subForm.payments.trim()),
        maxFeePerGas: facts.maxFeePerGas,
        balance: facts.balance,
        nativeAmountPerPayment: choice.token === SUBSCRIPTION_NATIVE ? safeParseNative(subForm.amount) : 0n,
        installFeeFromBalance: subInstallKeepBack,
      });
      feeBudgetText = fresh.wei !== null ? formatUnits(fresh.wei, 18, 18) : '';
    }
    const key = newSessionKey();
    const now = Math.floor(Date.now() / 1000);
    let subscription: SubscriptionGrant;
    let grant: SessionKeyGrant;
    // This review builds subscriptions and recurring payments; a recurring swap has its own (onDcaReview).
    const mode: 'subscription' | 'recurring' = subMode === 'recurring' ? 'recurring' : 'subscription';
    const names =
      mode === 'recurring'
        ? recurringNames(subForm.label, subForm.merchant, nameFor(subForm.merchant.trim()))
        : subscriptionNames(subForm.label, subForm.merchant, nameFor(subForm.merchant.trim()));
    // The same engine grant for both (recurringGrantFor is subscriptionGrantFor).
    const grantFor = mode === 'recurring' ? recurringGrantFor : subscriptionGrantFor;
    try {
      subscription = buildSubscription(
        {
          merchant: subForm.merchant,
          choice,
          amount: subForm.amount,
          periodSeconds,
          payments: subForm.payments,
          feeBudget: feeBudgetText,
          label: names.termsLabel,
        },
        { now, account, testnet: evmChain.testnet, recipientLabel: mode === 'recurring' ? 'Payee' : 'Merchant' },
      );
      // The engine's refusal (validateSubscription / validateSessionKeyGrant) verbatim.
      grant = grantFor(subscription, key.address, { account, now });
    } catch (e) {
      key.privateKey.fill(0);
      setFormError(e instanceof Error ? e.message : String(e));
      setPhase('sub-form');
      return;
    }
    try {
      let {
        value: { install, quote },
        bundle: quotedOn,
      } = await quoteOnNode((b) => prepareSessionInstall(b, owner, account, grant, { now }));
      // Finding 2 of the 2026-10-04 verification: an UNEDITED fee-budget
      // pre-fill must keep back the install's own worst-case fee. The install
      // is quoted first (its fee barely depends on the budget), the pre-fill
      // is recomputed with that fee kept back, and when it no longer fits the
      // budget is lowered and the install quoted again (the budget is part of
      // the GasPolicy data the install writes). A typed budget is never
      // changed; the review's funding lines cover it. The worst case kept
      // back is the one the review displays (withSubscriptionFeeCeiling).
      let feeBudgetLowered: PendingSubscription['feeBudgetLowered'] = null;
      if (!subForm.feeEdited) {
        // Finding 4 of the 2026-10-09 recurring-payments rehearsal: the
        // lowering used to be computed from the FIRST quote only, and the
        // re-quote after lowering came back higher, so the review's funding
        // warning fired for the app's own suggestion. fitFeeBudgetToInstall
        // re-checks the keep-back against every new quote and lowers again
        // when needed (at most SUBSCRIPTION_FEE_BUDGET_REFIT_ROUNDS times).
        const sub0 = subscription;
        const fit = await fitFeeBudgetToInstall({
          feeBudgetWei: sub0.feeBudgetWei,
          attempt: { install, quote, bundle: quotedOn },
          payments: subscriptionPeriodCount(sub0),
          maxFeePerGas: facts.maxFeePerGas,
          nativeAmountPerPayment: sub0.token === SUBSCRIPTION_NATIVE ? sub0.amountPerPeriod : 0n,
          requote: async (feeBudgetWei) => {
            const lowered = grantFor({ ...sub0, feeBudgetWei }, key.address, { account, now });
            const r = await quoteOnNode((b) => prepareSessionInstall(b, owner, account, lowered, { now }));
            return { install: r.value.install, quote: r.value.quote, bundle: r.bundle };
          },
        });
        setSubInstallKeepBack(fit.keptBack);
        if (fit.kind === 'cannot-fit') {
          key.privateKey.fill(0);
          const word = mode === 'recurring' ? 'payment' : 'pull';
          setFormError(
            fit.reason === 'too-small' && fit.fittedBudget !== null && fit.minViable !== null
              ? feeBudgetTooSmallBlock({ fittedBudget: fit.fittedBudget, minViable: fit.minViable, nativeSymbol: symbol, word })
              : fit.spare !== null && fit.uncapped !== null
                ? feeBudgetCapNote(
                    fit.spare,
                    fit.uncapped,
                    symbol,
                    fit.keptBack,
                    tokenNoteContext(
                      choice,
                      { balance: fit.attempt.quote.senderBalance, deposit: fit.attempt.quote.deposit ?? null },
                      subscriptionInstallFeeCeiling(fit.attempt.quote),
                    ),
                  )
                : 'The fee budget could not be suggested: the network fee is not known yet. Enter a budget by hand.',
          );
          setPhase('sub-form');
          return;
        }
        if (fit.lowered) {
          feeBudgetLowered = fit.lowered;
          subscription = { ...sub0, feeBudgetWei: fit.feeBudgetWei };
          grant = grantFor(subscription, key.address, { account, now });
          ({ install, quote, bundle: quotedOn } = fit.attempt);
        }
      }
      subPending.current = {
        privateKey: key.privateKey,
        grant,
        install,
        quote,
        bundle: quotedOn,
        subscription,
        choice,
        recordLabel: names.recordLabel,
        mode,
        feeBudgetLowered,
        feePricing: { maxFeePerGas: facts.maxFeePerGas, source: facts.feeSource, edited: subForm.feeEdited },
      };
      setSubPendingView(subPending.current);
      setPhase('sub-confirm');
    } catch (e) {
      key.privateKey.fill(0);
      const { title, detail } = describe(e, 'quote');
      setFormError(`${title}\n${detail}`);
      setPhase('sub-form');
    }
  };

  /**
   * Start (a subscription or a recurring payment), under the pre-prompt
   * guard (phase 28 item 1, as on the Lend screen): from the tap until the
   * handler returns a second tap starts nothing, and while the new quote and
   * the bundler check run (before the device prompt) the busy line shows
   * under the stage text.
   */
  const onSubInstallTap = () => void prePrompt.guard.run((step) => onSubInstall(step));
  const onSubInstall = async (step: PrePromptStep) => {
    const reviewed = subPending.current;
    if (!reviewed || !account || !owner || !resolution?.ok || !activeAccount) return;
    // Finding 1 of the rehearsal: the clock starts NOW, when Start was tapped,
    // not when Review opened. The restarted terms change the policy data and
    // the permission id, so the install is quoted again (same session key,
    // same calls and sizes); only a fee rise beyond the tolerance sends the
    // user back to the review. Done before the biometric gate, so the
    // approval prompt is followed directly by signing. The tolerance is part
    // of the worst case the review displayed (subscriptionInstallFeeCeiling),
    // so the signed fee never exceeds it.
    setSubSendStage('requote');
    setPhase('sub-sending');
    let p: PendingSubscription;
    try {
      const now = Math.floor(Date.now() / 1000);
      const restarted = restartSubscriptionAt(reviewed.subscription, now);
      const grantFor = reviewed.mode === 'recurring' ? recurringGrantFor : subscriptionGrantFor;
      const grant = grantFor(restarted, reviewed.grant.sessionKey, { account, now });
      const {
        value: { install, quote },
        bundle: quotedOn,
      } = await quoteOnNode((b) => prepareSessionInstall(b, owner, account, grant, { now }));
      p = { ...reviewed, subscription: restarted, grant, install, quote, bundle: quotedOn };
    } catch (e) {
      const { title, detail } = describe(e, 'quote');
      Alert.alert(title, detail);
      setPhase('sub-confirm');
      return;
    }
    // The review was left (Back) while the quote ran: nothing to install.
    if (subPending.current !== reviewed) return;
    subPending.current = p;
    setSubPendingView(p);
    if (subscriptionRequoteNeedsReview(reviewed.quote, p.quote)) {
      Alert.alert(SUBSCRIPTION_REQUOTE_TITLE, SUBSCRIPTION_REQUOTE_MESSAGE);
      setPhase('sub-confirm');
      return;
    }
    // Phase 28 item 1: the bundler's fee floor and its gas estimate of this
    // very install (aa.ts checkAaQuoteBeforeApproval: the quote above came
    // from prepareAaCalls, which registered the estimate), BEFORE the device
    // prompt, so an impossible (zero) estimate or a floor that rose is
    // refused here with nothing approved, signed or stored; the estimate
    // that passes stands in for an impossible answer at send time (sendAa).
    try {
      await checkAaQuoteBeforeApproval(p.bundle.bundler, p.quote);
    } catch (e) {
      const { title, detail } = describe(e, 'send');
      Alert.alert(title, detail);
      setPhase('sub-confirm');
      return;
    }
    step('final');
    const auth =
      p.mode === 'recurring'
        ? await requireLocalAuth('Approve this recurring payment')
        : await requireLocalAuth('Approve this subscription');
    if (!auth.ok) {
      Alert.alert(tx('Not granted'), auth.message);
      setPhase('sub-confirm');
      return;
    }
    await afterDeviceApproval(step);
    setSubSendStage('signing');
    const sendBundle = p.bundle;
    try {
      const { record, userOpHash } = await installSession({
        quote: p.quote,
        install: p.install,
        grant: p.grant,
        chain: evmChain.caip2,
        account,
        owner,
        accountIndex: activeAccount.index,
        accountKind: resolution.kind,
        label: p.recordLabel,
        ...(p.mode === 'recurring'
          ? // A recurring payment's key stays in the vault for its whole life
            // (never handed over); this wallet sends each payment with it.
            { source: 'recurring' as const, subscription: recurringMeta(p.subscription, p.choice) }
          : { source: 'subscription' as const, subscription: subscriptionMeta(p.subscription, p.choice) }),
        // A subscription's key is kept in the vault only until it is handed to the merchant.
        sessionPrivateKey: p.privateKey,
        store: AsyncStorage,
        vault: sessionKeyVault,
        // Same explicit, owner-signed install as every session.
        submit: (q) => signWith(EVM_CHAIN_ID, owner, (signer) => sendAa(sendBundle, signer, q, { kind: 'session-setup' })),
      });
      const finalTerms =
        p.mode === 'recurring' ? recurringFinalDatesLine(p.subscription) : subscriptionFinalDatesLine(p.subscription);
      discardPending();
      waitingFor.current.add(userOpHash);
      setProgress({
        kind: p.mode === 'recurring' ? 'recurring' : 'subscription',
        network: record.chain,
        userOpHash,
        state: 'pending',
        txHash: null,
        detail: null,
        finalTerms,
        permissionId: record.permissionId,
      });
      setPhase('progress');
      void finalizeSessionInstall(sendBundle, record, AsyncStorage).then(
        ({ receipt, status }) => {
          // Finding 1 of the development-build pass (2026-10-10): the
          // reminder for a recurring payment is armed as soon as its set-up
          // is confirmed, not only when the user leaves this screen (a
          // promise callback, so it runs even if the screen is gone).
          if (p.mode === 'recurring') requestReminderSync('full');
          setProgress((prev) =>
            prev && prev.userOpHash === userOpHash
              ? {
                  ...prev,
                  state: receipt.success === false ? 'failed' : 'done',
                  txHash: receipt.txHash,
                  detail: sessionStatusText(status),
                }
              : prev,
          );
        },
        () => setProgress((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, state: 'timeout' } : prev)),
      );
      reloadList();
    } catch (e) {
      const { title, detail } = describe(e, 'send');
      Alert.alert(title, detail);
      // The review stays: its next Start quotes the install again (the clock
      // restarts), so the used-up quote is never sent a second time.
      setPhase('sub-confirm');
      reloadList();
    }
  };

  // ------------------------------------------------------------ recurring swaps (phase 19 item 2)

  /** The amount typed on the recurring-swap form, in wei (0 when it does not parse). */
  const dcaAmountWei = safeParseNative(dcaForm.amount);
  let dcaFloorBps: number | null = null;
  try {
    dcaFloorBps = parseFloorPercent(dcaForm.floorPercent);
  } catch {
    dcaFloorBps = null;
  }
  const dcaCount = Number(dcaForm.count.trim());
  /**
   * The fee budget the form shows: the user's own figure once typed, else
   * the suggestion for the current number of swaps (DCA_SWAP_GAS_ALLOWANCE ×
   * the signed fee × 2), capped at what the account can spare after every
   * swap's amount and the set-up's own fee (kept back after the first
   * review), exactly as the subscription form does.
   */
  const dcaFeeSuggestion = suggestedFeeBudget({
    payments: dcaCount,
    maxFeePerGas: subFeeFacts.maxFeePerGas,
    balance: subFeeFacts.balance,
    nativeAmountPerPayment: dcaAmountWei,
    installFeeFromBalance: subInstallKeepBack,
    gasAllowance: DCA_SWAP_GAS_ALLOWANCE,
  });
  const dcaFeeBudgetText = dcaForm.feeEdited
    ? dcaForm.feeBudget
    : dcaFeeSuggestion.wei !== null
      ? formatUnits(dcaFeeSuggestion.wei, 18, 18)
      : '';

  /** A live quote for the amount typed (read-only: the pinned pool re-checked, then QuoterV2). */
  const onDcaQuote = async () => {
    setDcaQuoteError(null);
    if (dcaAmountWei <= 0n) {
      setDcaQuoteError(t('sessions.dca.enterAmountFirst', { symbol }));
      return;
    }
    setDcaQuoting(true);
    try {
      const market = await activeEvmNodeRunner((node) => readDcaMarket(node, BigInt(evmChain.chainIdDecimal), dcaAmountWei), {
        isFailure: isNodeEndpointFailure,
      });
      setDcaQuote({ amountIn: dcaAmountWei, amountOut: market.quote.amountOut });
    } catch (e) {
      const { title, detail } = describe(e, 'quote');
      setDcaQuoteError(detail ? `${title}\n${detail}` : title);
    } finally {
      setDcaQuoting(false);
    }
  };

  /**
   * Review: fresh fee facts, a fresh pool check and quote, the terms (the
   * engine's refusals verbatim), a new swap key, the install quoted through
   * the bundler, and an UNEDITED fee-budget pre-fill fitted beside the
   * set-up's own worst-case fee (fitFeeBudgetToInstall, with the swap gas
   * allowance and every swap's amount counted as committed).
   */
  const onDcaReview = async () => {
    if (!bundle || !account || !owner) return;
    setFormError(null);
    discardPending();
    const networkRefusal = dcaNetworkRefusal(evmChain.caip2);
    if (networkRefusal) {
      setFormError(networkRefusal);
      return;
    }
    let periodSeconds = dcaForm.periodSeconds;
    if (dcaForm.periodCustom) {
      const custom = customPeriodSeconds(dcaForm.customCount, dcaForm.customUnit, evmChain.testnet);
      if (!custom.ok) {
        setFormError(custom.error);
        return;
      }
      periodSeconds = custom.seconds;
    }
    setPhase('sub-quoting');
    const facts = (await refreshSubFeeFacts()) ?? subFeeFacts;
    const chainId = BigInt(evmChain.chainIdDecimal);
    let quotedOut: bigint;
    try {
      if (dcaAmountWei <= 0n) {
        // Nothing to quote: the terms refuse the amount in the engine's words below.
        quotedOut = 1n;
      } else {
        const market = await activeEvmNodeRunner((node) => readDcaMarket(node, chainId, dcaAmountWei), {
          isFailure: isNodeEndpointFailure,
        });
        quotedOut = market.quote.amountOut;
        setDcaQuote({ amountIn: dcaAmountWei, amountOut: quotedOut });
        setDcaQuoteError(null);
      }
    } catch (e) {
      const { title, detail } = describe(e, 'quote');
      setFormError(detail ? `${title}\n${detail}` : title);
      setPhase('sub-form');
      return;
    }
    let feeBudgetText = dcaForm.feeBudget;
    if (!dcaForm.feeEdited) {
      const fresh = suggestedFeeBudget({
        payments: dcaCount,
        maxFeePerGas: facts.maxFeePerGas,
        balance: facts.balance,
        nativeAmountPerPayment: dcaAmountWei,
        installFeeFromBalance: subInstallKeepBack,
        gasAllowance: DCA_SWAP_GAS_ALLOWANCE,
      });
      feeBudgetText = fresh.wei !== null ? formatUnits(fresh.wei, 18, 18) : '';
    }
    const key = newSessionKey();
    const now = Math.floor(Date.now() / 1000);
    let terms: DcaTerms;
    let floorBps: number;
    let grant: SessionKeyGrant;
    try {
      ({ terms, floorBps } = buildDcaTerms(
        { ...dcaForm, periodSeconds, feeBudget: feeBudgetText },
        { now, account, chainId, quotedOut, nativeSymbol: symbol },
      ));
      // The engine's refusal (validateDcaTerms / validateSessionKeyGrant) verbatim.
      grant = dcaGrantForTerms(terms, key.address, now);
    } catch (e) {
      key.privateKey.fill(0);
      setFormError(e instanceof Error ? e.message : String(e));
      setPhase('sub-form');
      return;
    }
    try {
      let {
        value: { install, quote },
        bundle: quotedOn,
      } = await quoteOnNode((b) => prepareSessionInstall(b, owner, account, grant, { now }));
      let feeBudgetLowered: PendingDca['feeBudgetLowered'] = null;
      if (!dcaForm.feeEdited) {
        const terms0 = terms;
        const fit = await fitFeeBudgetToInstall({
          feeBudgetWei: terms0.feeBudgetWei,
          attempt: { install, quote, bundle: quotedOn },
          payments: terms0.count,
          maxFeePerGas: facts.maxFeePerGas,
          nativeAmountPerPayment: terms0.amountIn,
          gasAllowance: DCA_SWAP_GAS_ALLOWANCE,
          requote: async (feeBudgetWei) => {
            const lowered = dcaGrantForTerms({ ...terms0, feeBudgetWei }, key.address, now);
            const r = await quoteOnNode((b) => prepareSessionInstall(b, owner, account, lowered, { now }));
            return { install: r.value.install, quote: r.value.quote, bundle: r.bundle };
          },
        });
        setSubInstallKeepBack(fit.keptBack);
        if (fit.kind === 'cannot-fit') {
          key.privateKey.fill(0);
          setFormError(
            fit.reason === 'too-small' && fit.fittedBudget !== null && fit.minViable !== null
              ? feeBudgetTooSmallBlock({ fittedBudget: fit.fittedBudget, minViable: fit.minViable, nativeSymbol: symbol, word: 'swap' })
              : fit.spare !== null && fit.uncapped !== null
                ? dcaFeeBudgetCapNote(fit.spare, fit.uncapped, symbol, fit.keptBack)
                : 'The fee budget could not be suggested: the network fee is not known yet. Enter a budget by hand.',
          );
          setPhase('sub-form');
          return;
        }
        if (fit.lowered) {
          feeBudgetLowered = fit.lowered;
          terms = { ...terms0, feeBudgetWei: fit.feeBudgetWei };
          grant = dcaGrantForTerms(terms, key.address, now);
          ({ install, quote, bundle: quotedOn } = fit.attempt);
        }
      }
      dcaPending.current = {
        privateKey: key.privateKey,
        grant,
        install,
        quote,
        bundle: quotedOn,
        terms,
        recordLabel: `Recurring swap: ${terms.label}`,
        floorBps,
        quoteAtReview: quotedOut,
        feeBudgetLowered,
        feePricing: { maxFeePerGas: facts.maxFeePerGas, source: facts.feeSource, edited: dcaForm.feeEdited },
      };
      setDcaPendingView(dcaPending.current);
      setPhase('sub-confirm');
    } catch (e) {
      key.privateKey.fill(0);
      const { title, detail } = describe(e, 'quote');
      const raw = e instanceof Error ? e.message : String(e);
      // An AA21 while estimating a recurring swap's set-up: say why it is so large.
      const extra = /aa21|prefund/i.test(`${raw} ${detail}`) ? `\n\n${DCA_ESTIMATE_RESERVATION_NOTE}` : '';
      setFormError(`${title}\n${detail}${extra}`);
      setPhase('sub-form');
    }
  };

  /** Start: the clock restarts now (same floor, amount and key), the set-up is quoted again, then the device check. */
  const onDcaInstallTap = () => void prePrompt.guard.run((step) => onDcaInstall(step));
  const onDcaInstall = async (step: PrePromptStep) => {
    const reviewed = dcaPending.current;
    if (!reviewed || !account || !owner || !resolution?.ok || !activeAccount) return;
    setSubSendStage('requote');
    setPhase('sub-sending');
    let p: PendingDca;
    try {
      const now = Math.floor(Date.now() / 1000);
      const restarted = restartDcaAt(reviewed.terms, now);
      const grant = dcaGrantForTerms(restarted, reviewed.grant.sessionKey, now);
      const {
        value: { install, quote },
        bundle: quotedOn,
      } = await quoteOnNode((b) => prepareSessionInstall(b, owner, account, grant, { now }));
      p = { ...reviewed, terms: restarted, grant, install, quote, bundle: quotedOn };
    } catch (e) {
      const { title, detail } = describe(e, 'quote');
      Alert.alert(title, detail);
      setPhase('sub-confirm');
      return;
    }
    if (dcaPending.current !== reviewed) return;
    dcaPending.current = p;
    setDcaPendingView(p);
    if (subscriptionRequoteNeedsReview(reviewed.quote, p.quote)) {
      Alert.alert(SUBSCRIPTION_REQUOTE_TITLE, SUBSCRIPTION_REQUOTE_MESSAGE);
      setPhase('sub-confirm');
      return;
    }
    // Phase 28 item 1: the bundler's fee floor and its gas estimate of this
    // very install (aa.ts checkAaQuoteBeforeApproval: the quote above came
    // from prepareAaCalls, which registered the estimate), BEFORE the device
    // prompt, so an impossible (zero) estimate or a floor that rose is
    // refused here with nothing approved, signed or stored; the estimate
    // that passes stands in for an impossible answer at send time (sendAa).
    try {
      await checkAaQuoteBeforeApproval(p.bundle.bundler, p.quote);
    } catch (e) {
      const { title, detail } = describe(e, 'send');
      Alert.alert(title, detail);
      setPhase('sub-confirm');
      return;
    }
    step('final');
    const auth = await requireLocalAuth('Approve this recurring swap');
    if (!auth.ok) {
      Alert.alert(tx('Not granted'), auth.message);
      setPhase('sub-confirm');
      return;
    }
    await afterDeviceApproval(step);
    setSubSendStage('signing');
    const sendBundle = p.bundle;
    try {
      const { record, userOpHash } = await installSession({
        quote: p.quote,
        install: p.install,
        grant: p.grant,
        chain: evmChain.caip2,
        account,
        owner,
        accountIndex: activeAccount.index,
        accountKind: resolution.kind,
        label: p.recordLabel,
        // The swap key stays in the vault for its whole life (never handed
        // over); this wallet sends each swap with it after a confirmation.
        source: DCA_SOURCE,
        dca: dcaMeta(p.terms, { nativeSymbol: symbol, floorBps: p.floorBps, quoteAtReview: p.quoteAtReview }),
        sessionPrivateKey: p.privateKey,
        store: AsyncStorage,
        vault: sessionKeyVault,
        submit: (q) => signWith(EVM_CHAIN_ID, owner, (signer) => sendAa(sendBundle, signer, q, { kind: 'session-setup' })),
      });
      const finalTerms = dcaFinalDatesLine(p.terms);
      discardPending();
      waitingFor.current.add(userOpHash);
      setProgress({
        kind: 'dca',
        network: record.chain,
        userOpHash,
        state: 'pending',
        txHash: null,
        detail: null,
        finalTerms,
        permissionId: record.permissionId,
      });
      setPhase('progress');
      void finalizeSessionInstall(sendBundle, record, AsyncStorage).then(
        ({ receipt, status }) => {
          // Reminders for recurring swaps are armed like recurring payments'.
          requestReminderSync('full');
          setProgress((prev) =>
            prev && prev.userOpHash === userOpHash
              ? {
                  ...prev,
                  state: receipt.success === false ? 'failed' : 'done',
                  txHash: receipt.txHash,
                  detail: sessionStatusText(status),
                }
              : prev,
          );
        },
        () => setProgress((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, state: 'timeout' } : prev)),
      );
      reloadList();
    } catch (e) {
      const { title, detail } = describe(e, 'send');
      Alert.alert(title, detail);
      setPhase('sub-confirm');
      reloadList();
    }
  };

  /** A refused or failed swap attempt in plain words, kept on the card. */
  const showSwapRefusal = (record: SessionRecord, e: unknown) => {
    const key = sessionRecordKey(record.chain, record.account, record.permissionId);
    const { title, detail, outcome, cause } = describeDcaSwapError(
      e,
      { accountType: bundle?.accountType ?? 'kernel-v3.3', symbol },
      describeSendError,
    );
    Alert.alert(title, detail);
    setPayRefusals((prev) => ({ ...prev, [key]: dcaAttemptLine(outcome, detail, cause) }));
    refreshRecord(record);
  };

  /** The confirmation dialog of a swap: true ONLY for "Swap now"; Cancel, back and outside resolve false. */
  const confirmSwapDialog = (plan: DcaSwapPlan) =>
    new Promise<boolean>((resolve) => {
      Alert.alert(
        tx('Swap now?'),
        dcaConfirmMessage(plan, { nativeSymbol: symbol }),
        [
          { text: tx('Cancel'), style: 'cancel', onPress: () => resolve(false) },
          { text: tx('Swap now'), onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
    });

  /**
   * A due recurring swap. NEVER automatic: the plan re-reads the chain, the
   * pool and a fresh quote (no key, no bundler), the dialog opens, and only
   * "Swap now" sends, signed by the swap key alone (no requireLocalAuth: that
   * gate opens the recovery phrase when it is protected). The outcome is
   * decoded from the receipt and kept on the card.
   */
  const onSwapNow = async (record: SessionRecord) => {
    if (!bundle) return;
    const key = sessionRecordKey(record.chain, record.account, record.permissionId);
    setPayingKey(key);
    try {
      const run = await runDcaSwap({
        plan: () => activeEvmNodeRunner((node) => planDcaSwap({ node, record }), { isFailure: isRecurringNodeFailure }),
        confirm: (plan) => {
          setPayingKey(null);
          return confirmSwapDialog(plan);
        },
        pay: (plan) => {
          setPayingKey(key);
          return quoteOnNode((b) => payDcaSwap({ bundle: b, plan, vault: sessionKeyVault })).then(({ value }) => value);
        },
      });
      if (run.outcome !== 'sent') return;
      const { userOpHash, client } = run.result;
      const plan = run.plan;
      const at = plan.plannedAt;
      const settle = (raw: unknown | null, txHash: string | null, success: boolean | null) =>
        dcaLastSwapFrom({
          terms: plan.terms,
          quotedOut: plan.quote.amountOut,
          minimumOut: plan.minimumOut,
          userOpHash,
          at,
          receipt: raw,
          txHash,
          success,
        });
      // Kept on the card at once ('pending'), so the hash survives a closed screen.
      void saveDcaLastSwap(record, settle(null, null, null), AsyncStorage).catch(() => undefined);
      setPayRefusals((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setProgress({ kind: 'dca-swap', network: record.chain, userOpHash, state: 'pending', txHash: null, detail: null });
      setPhase('progress');
      void client.waitForReceipt(userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }).then(
        (raw) => {
          requestReminderSync('full');
          const summary = summarizeAaReceipt(raw);
          const last = settle(raw, summary.txHash, summary.success);
          void saveDcaLastSwap(record, last, AsyncStorage).then(() => reloadList(), () => undefined);
          setProgress((prev) =>
            prev && prev.userOpHash === userOpHash
              ? {
                  ...prev,
                  state: summary.success === false || last.outcome === 'reverted' ? 'failed' : 'done',
                  txHash: summary.txHash,
                  outcomeLine: dcaOutcomeLine(last, plan.terms, symbol),
                }
              : prev,
          );
        },
        () => setProgress((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, state: 'timeout' } : prev)),
      );
    } catch (e) {
      showSwapRefusal(record, e);
    } finally {
      setPayingKey(null);
    }
  };

  const onShowKey = async (record: SessionRecord) => {
    const auth = await requireLocalAuth('Show the subscription key for the merchant');
    if (!auth.ok) {
      Alert.alert(tx('Not shown'), auth.message);
      return;
    }
    try {
      const payload = await buildSubscriptionKeyExport(record, sessionKeyVault);
      setKeyExport({ record, text: JSON.stringify(payload), fileName: subscriptionKeyFileName(payload) });
      setPhase('key-export');
    } catch (e) {
      Alert.alert(tx('Key not available'), e instanceof Error ? e.message : String(e));
    }
  };

  const onKeyHandedOver = () => {
    const current = keyExport;
    if (!current) return;
    Alert.alert(
      tx('Delete the key from this device?'),
      t('sessions.handover.body'),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('The merchant has it'),
          style: 'destructive',
          onPress: () => {
            markSubscriptionKeyExported(current.record, AsyncStorage, sessionKeyVault).then(
              () => {
                setKeyExport(null);
                setPhase('list');
                reloadList();
              },
              (e: unknown) => Alert.alert(tx('Not changed'), e instanceof Error ? e.message : String(e)),
            );
          },
        },
      ],
    );
  };

  const onTest = async (record: SessionRecord, callIndex: number) => {
    if (!bundle) return;
    const grant = parseSessionKeyGrant(record.grant);
    const allowed = grant.calls[callIndex];
    if (!allowed) return;
    const call = sessionTestCall(allowed);
    Alert.alert(
      tx('Test this session?'),
      t('sessions.test.body', {
        target: call.to,
        data: call.data.length === 0 ? tx('no data') : t('sessions.test.selector', { selector: toHex(call.data) }),
        symbol,
        account: record.account,
      }),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Send test'),
          onPress: () => {
            void (async () => {
              const auth = await requireLocalAuth('Approve a session-key test operation');
              if (!auth.ok) {
                Alert.alert(tx('Not sent'), auth.message);
                return;
              }
              try {
                const { userOpHash, client } = await sendSessionCalls({
                  bundle,
                  record,
                  calls: [call],
                  vault: sessionKeyVault,
                });
                setProgress({ kind: 'test', network: record.chain, userOpHash, state: 'pending', txHash: null, detail: null });
                setPhase('progress');
                void client.waitForReceipt(userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }).then(
                  (raw) => {
                    const s = summarizeAaReceipt(raw);
                    setProgress((prev) =>
                      prev && prev.userOpHash === userOpHash
                        ? { ...prev, state: s.success === false ? 'failed' : 'done', txHash: s.txHash }
                        : prev,
                    );
                  },
                  () => setProgress((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, state: 'timeout' } : prev)),
                );
              } catch (e) {
                const { title, detail } = describe(e, 'send');
                Alert.alert(title === 'The transaction could not be sent.' ? tx('Session test refused') : localize(title), localize(detail));
                refreshRecord(record);
              }
            })();
          },
        },
      ],
    );
  };

  // ------------------------------------------------------------ recurring payments

  /** Shows a refused payment in plain words and keeps it on the card (the card stays). */
  const showPayRefusal = (record: SessionRecord, e: unknown) => {
    const key = sessionRecordKey(record.chain, record.account, record.permissionId);
    const { title, detail, outcome, cause } = describeRecurringPaymentError(
      e,
      { accountType: bundle?.accountType ?? 'kernel-v3.3', symbol },
      describeSendError,
    );
    Alert.alert(title, detail);
    // Only an actual refusal is called "refused" on the card (finding 1 of the 2026-10-09 rehearsal).
    setPayRefusals((prev) => ({ ...prev, [key]: recurringAttemptLine(outcome, detail, cause) }));
    refreshRecord(record);
  };

  /**
   * The confirmation dialog of a payment: resolves true ONLY when the user
   * taps "Send payment"; Cancel, the back button or tapping outside resolve
   * false.
   */
  const confirmPaymentDialog = (plan: RecurringPaymentPlan) =>
    new Promise<boolean>((resolve) => {
      Alert.alert(
        tx('Send this payment now?'),
        recurringConfirmMessage(plan, { nativeSymbol: symbol, payeeName: nameFor(plan.terms.merchant) }),
        [
          { text: tx('Cancel'), style: 'cancel', onPress: () => resolve(false) },
          { text: tx('Send payment'), onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
    });

  /**
   * A due recurring payment (phase 15 item 1). NEVER automatic: through
   * runRecurringPayment, the plan re-reads the chain (no key, no bundler),
   * then the confirmation dialog opens, and only "Send payment" sends.
   * There is deliberately no requireLocalAuth here: that gate opens the
   * recovery phrase when it is protected, and a payment must never read the
   * phrase. The payment key's own vault read shows the system prompt "Use
   * the session key" when that key is stored with biometric protection.
   */
  const onPayNow = async (record: SessionRecord) => {
    if (!bundle) return;
    const key = sessionRecordKey(record.chain, record.account, record.permissionId);
    setPayingKey(key);
    try {
      // Endpoint failover (finding 1 of the 2026-10-09 rehearsal): the plan's
      // status read and the payment's node requests run on the RPC endpoint
      // in use now and move ONCE to the next healthy default when that node
      // does not answer (isRecurringNodeFailure / quoteOnNode's
      // isNodeEndpointFailure) — the rule of the session and subscription
      // quotes. Every node request of a payment precedes its submission
      // (sessions.ts sendSessionCalls), so repeating it cannot send twice; a
      // bundler failure is never failed over. When the node fails after the
      // payment key was read, the retry reads the key again (one more system
      // prompt when the key is protected).
      const run = await runRecurringPayment({
        plan: () => activeEvmNodeRunner((node) => planRecurringPayment({ node, record }), { isFailure: isRecurringNodeFailure }),
        confirm: (plan) => {
          setPayingKey(null);
          return confirmPaymentDialog(plan);
        },
        pay: (plan) => {
          setPayingKey(key);
          return quoteOnNode((b) => payRecurringPayment({ bundle: b, plan, vault: sessionKeyVault })).then(({ value }) => value);
        },
      });
      if (run.outcome !== 'sent') return;
      const { userOpHash, client } = run.result;
      setPayRefusals((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setProgress({ kind: 'recurring-payment', network: record.chain, userOpHash, state: 'pending', txHash: null, detail: null });
      setPhase('progress');
      void client.waitForReceipt(userOpHash, { timeoutMs: 120_000, pollMs: 3_000 }).then(
        (raw) => {
          // The shown reminder for this payment is stale now, and the next
          // one moves (or none is left): full reminder sync.
          requestReminderSync('full');
          const summary = summarizeAaReceipt(raw);
          setProgress((prev) =>
            prev && prev.userOpHash === userOpHash
              ? { ...prev, state: summary.success === false ? 'failed' : 'done', txHash: summary.txHash }
              : prev,
          );
        },
        () => setProgress((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, state: 'timeout' } : prev)),
      );
    } catch (e) {
      showPayRefusal(record, e);
    } finally {
      setPayingKey(null);
    }
  };

  const onRevokeQuote = async (record: SessionRecord, options: { forgetAfter?: boolean } = {}) => {
    if (!owner) return;
    try {
      const { value: quote, bundle: quotedOn } = await quoteOnNode((b) => prepareSessionRevoke(b, owner, record));
      setRevokeTarget({ record, quote, bundle: quotedOn, ...(options.forgetAfter ? { forgetAfter: true } : {}) });
      setPhase('revoke-confirm');
    } catch (e) {
      const { title, detail } = describe(e, 'quote');
      Alert.alert(title, detail);
      // Finding 8: the card re-reads its status after any failed action.
      refreshRecord(record);
      // Slice p31-3b: when the bundler is the obstacle, the card offers the direct transaction.
      void getAaConfig(evmChain.caip2).then(
        (config) => {
          const trigger = directRevokeTriggerOfQuoteError(e, { bundlerConfigured: config.bundlerUrl !== null });
          const key = sessionRecordKey(record.chain, record.account, record.permissionId);
          if (trigger) setDirectOffers((prev) => ({ ...prev, [key]: trigger }));
        },
        () => undefined,
      );
    }
  };

  /**
   * Slice p31-3b: prepares the revocation as an ordinary transaction from the regular account (sessions.ts
   * prepareDirectSessionRevoke: every refusal of the design first, then the ordinary send path's quote and
   * simulation), on the endpoint in use now, and shows it on the revoke confirm. A refusal is shown and nothing is
   * signed.
   */
  const onDirectQuote = async (record: SessionRecord, trigger: DirectRevokeTrigger) => {
    if (!owner || !activeAccount || directBusy) return;
    setDirectBusy(true);
    try {
      const config = await getAaConfig(evmChain.caip2);
      const registry = await loadPendingRegistry().catch(() => null);
      const { value } = await withEndpoint(EVM_CHAIN_ID, (endpoint) =>
        prepareDirectSessionRevoke({
          url: endpoint.url,
          record,
          trigger,
          checks: {
            node: httpTransport(endpoint.url),
            bundler: config.bundlerUrl ? httpTransport(config.bundlerUrl) : null,
            accountType: bundle?.accountType ?? config.accountType,
            ecdsaValidator: bundle?.kernel?.ecdsaValidator ?? config.kernelValidator ?? undefined,
            signer: { address: owner, watchOnly: activeAccount.watchOnly, multisig: activeAccount.multisig },
            pendingRecords: registry?.records ?? [],
          },
        }),
      );
      setDirectTarget(value);
      setPhase('revoke-confirm');
    } catch (e) {
      if (isDirectRevokeRefusedError(e)) {
        Alert.alert(t('sessions.direct.refusedTitle'), e.message);
      } else {
        const { title, detail } = describeSendError(e, symbol, symbol);
        Alert.alert(title, detail);
      }
      refreshRecord(record);
    } finally {
      setDirectBusy(false);
    }
  };

  /**
   * Slice p31-3b: signs and sends the direct revocation through the ordinary send path (signWith → sendEvm), after
   * the device prompt and only on the endpoint it was quoted on. Once the endpoint accepted it, the phone-held key is
   * deleted and the card says "being revoked" (sessions.ts revokeSessionDirect).
   */
  const onDirectSend = async () => {
    const target = directTarget;
    if (!target || target.kind !== 'ready' || directBusy || directSending.current) return;
    directSending.current = true;
    try {
      await sendDirect(target);
    } finally {
      directSending.current = false;
    }
  };
  const sendDirect = async (target: Extract<DirectRevokeQuote, { kind: 'ready' }>) => {
    let currentUrl: string | null = null;
    try {
      currentUrl = (await getEndpoint(EVM_CHAIN_ID))?.url ?? null;
    } catch {
      currentUrl = null;
    }
    const changed = quoteEndpointChange(target.url, currentUrl);
    if (changed) {
      Alert.alert(QUOTE_ENDPOINT_CHANGED_TITLE, changed);
      setDirectTarget(null);
      setPhase('list');
      return;
    }
    const auth = await requireLocalAuth(t('sessions.direct.prompt'));
    if (!auth.ok) {
      Alert.alert(tx('Not revoked'), auth.message);
      return;
    }
    setDirectBusy(true);
    setPhase('sending');
    try {
      const { record, txHash } = await revokeSessionDirect({
        prepared: target,
        store: AsyncStorage,
        vault: sessionKeyVault,
        send: (quote) => signWith(EVM_CHAIN_ID, target.record.owner, (signer) => sendEvm(target.url, signer, quote, evmChain.explorerTxBase)),
      });
      requestReminderSync('local');
      Alert.alert(t('sessions.direct.sentTitle'), t('sessions.direct.sent', { hash: txHash }));
      setDirectTarget(null);
      setPhase('list');
      resumeDirect(record);
      reloadList();
      reloadNoBundler();
    } catch (e) {
      const { title, detail } = describeSendError(e, symbol, symbol);
      Alert.alert(title, detail);
      setDirectTarget(null);
      setPhase('list');
      refreshRecord(target.record);
    } finally {
      setDirectBusy(false);
    }
  };

  /** Slice p31-3b: the card's offer (its reason and its button), or nothing when the card has no reason to offer it. */
  const directOffer = (r: SessionRecord, status: SessionChainStatus | 'loading' | undefined) => {
    const key = sessionRecordKey(r.chain, r.account, r.permissionId);
    const trigger = directOffers[key];
    if (!trigger || status === undefined || status === 'loading' || status.kind !== 'active') return null;
    return (
      <>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{directRevokeTriggerSentence(trigger, r)}</Text>
        <Button title={t('sessions.direct.offer')} variant="destructive" onPress={() => void onDirectQuote(r, trigger)} disabled={directBusy} />
      </>
    );
  };

  /**
   * Revoking a session key or a subscription, under the pre-prompt guard (phase 27 item 2, as on the Lend
   * screen): from the tap until the handler returns the confirm's buttons
   * are disabled and a second tap starts nothing; the busy line shows while
   * the bundler check ('bundler') and then the checks after it ('final') run, before
   * the device prompt.
   */
  const onRevokeTap = () => void prePrompt.guard.run((step) => onRevoke(step));
  const onRevoke = async (step: PrePromptStep) => {
    if (!revokeTarget || !owner) return;
    const target = revokeTarget;
    const sendBundle = target.bundle;
    // The bundler's fee floor, BEFORE the device check (see onInstall): back
    // to the list, where Revoke quotes again.
    try {
      await checkAaQuoteBeforeApproval(sendBundle.bundler, target.quote);
    } catch (e) {
      const { title, detail } = describe(e, 'send');
      Alert.alert(title, detail);
      setRevokeTarget(null);
      setPhase('list');
      return;
    }
    step('final');
    const auth = await requireLocalAuth(revokeApprovalPrompt(target.record));
    if (!auth.ok) {
      Alert.alert(tx('Not revoked'), auth.message);
      return;
    }
    await afterDeviceApproval(step);
    setPhase('sending');
    try {
      const { record, userOpHash } = await revokeSession({
        record: target.record,
        quote: target.quote,
        store: AsyncStorage,
        vault: sessionKeyVault,
        submit: (q) => signWith(EVM_CHAIN_ID, owner, (signer) => sendAa(sendBundle, signer, q, { kind: 'session-setup' })),
      });
      // Finding 3 of the development-build pass: the bundler accepted the
      // revocation and the record is now 'revoking', so its reminder is
      // cancelled and a shown one dismissed at once (local pass, no network).
      requestReminderSync('local');
      setRevokeTarget(null);
      waitingFor.current.add(userOpHash);
      setProgress({
        kind:
          target.record.source === 'subscription'
            ? 'subscription-revoke'
            : target.record.source === 'recurring'
              ? 'recurring-revoke'
              : target.record.source === DCA_SOURCE
                ? 'dca-revoke'
                : 'revoke',
        network: record.chain,
        userOpHash,
        state: 'pending',
        txHash: null,
        detail: null,
      });
      setPhase('progress');
      void finalizeSessionRevoke(sendBundle, record, AsyncStorage).then(
        ({ record: settled, receipt, status }) => {
          requestReminderSync('full');
          setProgress((prev) =>
            prev && prev.userOpHash === userOpHash
              ? {
                  ...prev,
                  state: receipt.success === false ? 'failed' : 'done',
                  txHash: receipt.txHash,
                  detail: sessionStatusText(status),
                }
              : prev,
          );
          // "Revoke and forget" (a completed recurring payment): forgotten only
          // once the chain shows the permission removed (forgetSession checks
          // again and refuses otherwise).
          if (target.forgetAfter && receipt.success !== false && status.kind === 'revoked') {
            forgetSession({ record: settled, node: sendBundle.node, store: AsyncStorage, vault: sessionKeyVault }).then(
              () => {
                requestReminderSync('local');
                setProgress((prev) =>
                  prev && prev.userOpHash === userOpHash ? { ...prev, detail: tx('Revoked and forgotten') } : prev,
                );
                reloadList();
              },
              () => reloadList(),
            );
          }
        },
        () => setProgress((prev) => (prev && prev.userOpHash === userOpHash ? { ...prev, state: 'timeout' } : prev)),
      );
      reloadList();
    } catch (e) {
      const { title, detail } = describe(e, 'send');
      Alert.alert(title, detail);
      // The quote went out once and is used up (aa.ts
      // claimQuoteForSubmission): back to the list, where Revoke quotes
      // again with fresh fees, and the card re-reads its status so its
      // "Next payment" line is current (finding 8).
      setRevokeTarget(null);
      setPhase('list');
      refreshRecord(target.record);
    }
  };

  const onForget = (record: SessionRecord) => {
    if (!bundle) return;
    Alert.alert(tx('Forget this session?'), tx('It is removed from this list (and its key from this device).'), [
      { text: tx('Cancel'), style: 'cancel' },
      {
        text: tx('Forget'),
        style: 'destructive',
        onPress: () => {
          forgetSession({ record, node: bundle.node, store: AsyncStorage, vault: sessionKeyVault }).then(
            () => {
              requestReminderSync('local');
              reloadList();
            },
            (e: unknown) => {
              Alert.alert(tx('Kept'), e instanceof Error ? e.message : String(e));
              // A failed action re-reads the card (finding 8).
              refreshRecord(record);
            },
          );
        },
      },
    ]);
  };

  const onResetList = () => {
    Alert.alert(
      tx('Reset the session list?'),
      t('sessions.reset.body'),
      [
        { text: tx('Cancel'), style: 'cancel' },
        {
          text: tx('Reset'),
          style: 'destructive',
          onPress: () =>
            void resetSessions()
              .then(() => requestReminderSync('local'), () => undefined)
              .then(reloadList),
        },
      ],
    );
  };

  const draftMatches = useMemo(
    () =>
      drafts.map((d) =>
        contactsNetworkId && d.target.trim() ? matchRecipient(contactsNetworkId, d.target, contacts) : null,
      ),
    [drafts, contacts, contactsNetworkId],
  );

  // ------------------------------------------------------------ render

  const header = (
    <>
      <Text style={[styles.networkLine, { color: theme.textMuted }]}>
        {evmChain.label}
        {evmChain.testnet ? ` · ${tx('TESTNET')}` : ''} · {t('sessions.chainId', { chainId: evmChain.chainIdDecimal })}
      </Text>
      <Row label="Owner account (installs and revokes)" value={activeAccount?.name ?? 'Account'} sub={owner} theme={theme} />
      <ImportedKeyNotice show={activeAccount?.imported === true} />
      {resolution?.ok ? (
        <Row
          label={resolution.kind === 'kernel-7702' ? 'Kernel account (your upgraded address)' : 'Kernel smart account'}
          value={resolution.account}
          mono
          theme={theme}
        />
      ) : null}
    </>
  );

  // Every phase's ScrollView carries its own key, so React mounts a fresh
  // one (scrolled to the top) instead of reusing the previous phase's
  // native view with its scroll offset — the subscription review opened
  // scrolled to the middle in the rehearsal (finding 2).
  if (phase === 'progress' && progress) {
    return (
      <ScrollView key="progress" style={screenStyle(theme)} contentContainerStyle={styles.content} {...NOTE_VIEW_SCROLL_PROPS}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.success }]}>{sessionProgressTitle(progress.kind)}</Text>
        <Text style={[styles.label, { color: theme.textMuted }]}><T>UserOperation hash</T></Text>
        <Text selectable style={[styles.monoText, { color: theme.text }]}>
          {progress.userOpHash}
        </Text>
        {/* Pass p28-emu2: one sentence, only when the gas limits came from the estimate checked before approval. */}
        <GasStandInNote userOpHash={progress.userOpHash} />
        {progress.kind === 'test' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}><T>Signed by the session key only.</T></Text>
        ) : null}
        {progress.kind === 'recurring-payment' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Signed by this recurring payment’s own key only, not by your account key.</T>
          </Text>
        ) : null}
        {progress.kind === 'dca-swap' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Signed by this recurring swap’s own key only, not by your account key.</T>
          </Text>
        ) : null}
        {progress.outcomeLine ? <Text style={[styles.hint, { color: theme.text }]}>{progress.outcomeLine}</Text> : null}
        {progress.finalTerms ? <Text style={[styles.hint, { color: theme.text }]}>{progress.finalTerms}</Text> : null}
        {progress.permissionId ? (
          <Row label={INSTALLED_PERMISSION_ID_LABEL} value={progress.permissionId} mono theme={theme} />
        ) : null}
        {progress.state === 'pending' ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>Bundling… waiting for the receipt.</T></Text>
          </View>
        ) : null}
        {progress.state === 'done' ? (
          <Text style={[styles.ok, { color: theme.success }]}>
            {tx('Included on-chain — succeeded.')}{progress.detail ? ` ${t('sessions.statusDetail', { detail: localize(progress.detail) })}` : ''}
          </Text>
        ) : null}
        {progress.state === 'failed' ? (
          <WarningBox>
            {tx('Included, but the operation reverted.')}{progress.detail ? ` ${t('sessions.statusDetail', { detail: localize(progress.detail) })}` : ''}
          </WarningBox>
        ) : null}
        {progress.state === 'timeout' ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Not included within two minutes. It may still be included; the list reads the status from the chain.</T>
          </Text>
        ) : null}
        {progress.txHash && evmChain.explorerTxBase ? (
          <Button
            title="View bundle transaction"
            variant="secondary"
            onPress={() => void Linking.openURL(`${evmChain.explorerTxBase}${progress.txHash}`)}
          />
        ) : null}
        <TransactionNoteField
          key={progress.userOpHash}
          network={progress.network}
          txid={progress.txHash}
          userOpHash={progress.userOpHash}
        />
        <Button
          title="Done"
          onPress={() =>
            dismissKeyboardThenClose(() => {
              setProgress(null);
              setPhase('list');
              reloadList();
            })
          }
        />
      </ScrollView>
    );
  }

  if ((phase === 'confirm' || phase === 'sending') && pendingView && account) {
    const q = pendingView.quote;
    return (
      <ScrollView key="confirm" style={screenStyle(theme)} contentContainerStyle={styles.content}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Grant this session?</T></Text>
        {header}
        <GrantReview
          grant={pendingView.grant}
          account={account}
          symbol={symbol}
          nameFor={nameFor}
          sessionKeyHolder="this device (secure storage)"
          permissionId={toHex(pendingView.install.permissionId)}
        />
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(SESSIONS_INSTALL_MODE_NOTE)}</Text>
        {!evmChain.testnet ? <WarningBox>{SESSIONS_AUDIT_NOTE}</WarningBox> : null}
        <Row
          label="Install operation"
          value={t('sessions.install.twoCalls', { symbol })}
          sub="Signed by your account key as the account's root validator."
          theme={theme}
        />
        <Row
          label={q.sponsored ? 'Network fee' : 'Max network fee (bundler estimate)'}
          value={q.sponsored ? 'Sponsored — the account pays 0' : `${formatUnits(q.fee, 18, 18)} ${symbol}`}
          theme={theme}
        />
        <Row label="Account balance" value={`${formatUnits(q.senderBalance, 18, 18)} ${symbol}`} theme={theme} />
        <AaDepositNote fee={q.fee} deposit={q.deposit} sponsored={q.sponsored} symbol={symbol} />
        <Text style={[styles.ok, { color: theme.success }]}>
          <T>Bundler gas estimate passed (eth_estimateUserOperationGas simulated the install).</T>
        </Text>
        {phase === 'sending' ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>Signing and sending…</T></Text>
          </View>
        ) : (
          <>
            <Button title="Grant session" onPress={onInstallTap} disabled={prePrompt.stage !== 'idle'} />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button
              title="Back"
              variant="secondary"
              disabled={prePrompt.stage !== 'idle'}
              onPress={() => {
                discardPending();
                setPhase('form');
              }}
            />
          </>
        )}
      </ScrollView>
    );
  }

  if (phase === 'key-export' && keyExport) {
    const terms = termsOf(keyExport.record);
    return (
      <ScrollView key="key-export" style={screenStyle(theme)} contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Hand the key to the merchant</T></Text>
        <WarningBox>{SUBSCRIPTION_KEY_WARNING}</WarningBox>
        <Row label="Subscription" value={subscriptionSummary(keyExport.record, nameFor(terms.merchant))} theme={theme} />
        <PayloadQr value={keyExport.text} caption={tx('Subscription key and terms (JSON) for the merchant\'s keeper.')} />
        <Text selectable style={[styles.monoText, { color: theme.text }]}>
          {keyExport.text}
        </Text>
        <SubscriptionKeyHandoverActions text={keyExport.text} fileName={keyExport.fileName} />
        <Button title="The merchant has the key — delete it here" variant="destructive" onPress={onKeyHandedOver} />
        <Button
          title="Not now (keep it on this device)"
          variant="secondary"
          onPress={() => {
            setKeyExport(null);
            setPhase('list');
          }}
        />
      </ScrollView>
    );
  }

  if ((phase === 'sub-confirm' || phase === 'sub-sending') && subMode === 'dca' && dcaPendingView && account) {
    return (
      <ScrollView key="dca-confirm" style={screenStyle(theme)} contentContainerStyle={styles.content}>
        <DcaReviewView
          badge={<NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />}
          header={header}
          terms={dcaPendingView.terms}
          grant={dcaPendingView.grant}
          quote={dcaPendingView.quote}
          quoteAtReview={dcaPendingView.quoteAtReview}
          floorBps={dcaPendingView.floorBps}
          account={account}
          symbol={symbol}
          nameFor={nameFor}
          feeBudgetLowered={dcaPendingView.feeBudgetLowered}
          feePricing={dcaPendingView.feePricing}
          sending={phase === 'sub-sending'}
          sendStage={subSendStage}
          // Phase 28 item 1: the busy line, only while the new quote and the
          // bundler check run (never during "Signing and sending…"). Pass
          // p28-emu2: drawn directly under Start, which stays where it was
          // tapped, disabled with Back while the guard runs (as on Send).
          prePromptNote={subSendStage === 'requote' ? <PrePromptCheckNote stage={prePrompt.stage} /> : null}
          guardBusy={prePrompt.stage !== 'idle'}
          approved={prePrompt.stage === 'approved'}
          onStart={onDcaInstallTap}
          onBack={() => {
            discardPending();
            setPhase('sub-form');
          }}
          row={(label, value, sub = null, monoFont = false) => (
            <Row label={label} value={value} sub={sub} mono={monoFont} theme={theme} />
          )}
        />
      </ScrollView>
    );
  }

  if ((phase === 'sub-confirm' || phase === 'sub-sending') && subPendingView && account) {
    const q = subPendingView.quote;
    const sub = subPendingView.subscription;
    // A recurring payment (phase 15 item 1) shares the grant, the install
    // and every funding rule with a subscription; only its words differ.
    const recurring = subPendingView.mode === 'recurring';
    const review = recurring
      ? recurringReview(sub, {
          tokenSymbol: subPendingView.choice.symbol,
          tokenDecimals: subPendingView.choice.decimals,
          nativeSymbol: symbol,
          payeeName: nameFor(sub.merchant),
        })
      : subscriptionReview(sub, {
          tokenSymbol: subPendingView.choice.symbol,
          tokenDecimals: subPendingView.choice.decimals,
          nativeSymbol: symbol,
          merchantName: nameFor(sub.merchant),
        });
    const [batchCaveat, ...otherCaveats] = review.caveats;
    const shortWindow = recurring ? recurringShortWindowWarning(sub) : subscriptionShortWindowWarning(sub);
    const startButton = recurring ? 'Start recurring payment' : 'Start subscription';
    // The displayed worst case includes the re-quote tolerance of Start
    // (subscriptionInstallFeeCeiling), and the funding lines use it too.
    const shown = withSubscriptionFeeCeiling(q);
    const funding = subscriptionInstallFunding(shown, sub, symbol, recurring ? 'recurring' : 'subscription');
    const lowered = subPendingView.feeBudgetLowered;
    return (
      <ScrollView key="sub-confirm" style={screenStyle(theme)} contentContainerStyle={styles.content}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>
          {recurring ? tx('Start this recurring payment?') : tx('Start this subscription?')}
        </Text>
        {header}
        {/* Order as recorded for phase 12 item 2 and DEMO step 10: the batch
            warning FIRST, then the plain sentence, then the on-chain lines. */}
        {batchCaveat ? <WarningBox>{batchCaveat}</WarningBox> : null}
        <Text style={[styles.ok, { color: theme.text }]}>{review.sentence}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>{recurring ? RECURRING_START_NOTE : SUBSCRIPTION_START_NOTE}</T></Text>
        {recurring ? (
          <>
            <Text style={[styles.hint, { color: theme.text }]}>{localize(RECURRING_WHILE_OPEN_NOTE)}</Text>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(RECURRING_PAY_PROMPT_NOTE)}</Text>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(RECURRING_SPENDING_NOTE)}</Text>
          </>
        ) : null}
        {shortWindow ? <WarningBox>{shortWindow}</WarningBox> : null}
        <Text style={[styles.label, { color: theme.textMuted }]}><T>Your account enforces on-chain:</T></Text>
        {review.enforced.map((line) => (
          <Text key={line} style={[styles.hint, { color: theme.text }]}>
            • {line}
          </Text>
        ))}
        {otherCaveats.map((line) => (
          <Text key={line} style={[styles.hint, { color: theme.textMuted }]}>
            {line}
          </Text>
        ))}
        <Text style={[styles.hint, { color: theme.textMuted }]}><T>{recurring ? RECURRING_AUDIT_NOTE : SUBSCRIPTION_AUDIT_NOTE}</T></Text>
        <Text style={[styles.label, { color: theme.textMuted }]}><T>Technical details (the grant as installed)</T></Text>
        <GrantReview
          grant={subPendingView.grant}
          account={account}
          symbol={symbol}
          nameFor={nameFor}
          sessionKeyHolder={recurring ? RECURRING_KEY_HOLDER_TEXT : SUBSCRIPTION_KEY_HOLDER_TEXT}
          permissionId={null}
        />
        <Text style={[styles.hint, { color: theme.textMuted }]}>{permissionIdAtStartNote(startButton)}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(SESSIONS_INSTALL_MODE_NOTE)}</Text>
        <Row
          label="Install operation"
          value={t('sessions.install.twoCalls', { symbol })}
          sub="Signed by your account key as the account's root validator."
          theme={theme}
        />
        <Row
          label={q.sponsored ? 'Network fee' : 'Max network fee'}
          value={q.sponsored ? 'Sponsored — the account pays 0' : `${formatUnits(shown.fee, 18, 18)} ${symbol}`}
          sub={
            q.sponsored
              ? null
              : t('sessions.fee.toleranceSub', {
                  fee: formatUnits(q.fee, 18, 18),
                  symbol,
                  percent: String(SUBSCRIPTION_REQUOTE_FEE_TOLERANCE_PERCENT),
                  button: localize(startButton),
                })
          }
          theme={theme}
        />
        <Row label="Account balance" value={`${formatUnits(q.senderBalance, 18, 18)} ${symbol}`} theme={theme} />
        {q.deposit !== undefined && q.deposit > 0n ? (
          <Row label="EntryPoint deposit (pays fees first)" value={`${formatUnits(q.deposit, 18, 18)} ${symbol}`} theme={theme} />
        ) : null}
        {funding.depositNote ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{funding.depositNote}</Text>
        ) : null}
        {lowered ? (
          <WarningBox>
            {t('sessions.feeBudget.lowered', {
              from: formatUnits(lowered.from, 18, 18),
              to: formatUnits(lowered.to, 18, 18),
              symbol,
              keptBack: formatUnits(lowered.keptBack, 18, 18),
            })}
          </WarningBox>
        ) : null}
        {funding.shortfall ? <WarningBox>{funding.shortfall}</WarningBox> : null}
        {funding.block ? <WarningBox>{funding.block}</WarningBox> : null}
        {(() => {
          const tooSmall = feeBudgetTooSmallWarning({
            feeBudgetWei: sub.feeBudgetWei,
            edited: subPendingView.feePricing.edited,
            maxFeePerGas: subPendingView.feePricing.maxFeePerGas,
            nativeSymbol: symbol,
            word: recurring ? 'payment' : 'pull',
          });
          return tooSmall ? <WarningBox>{tooSmall}</WarningBox> : null;
        })()}
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          {feeBudgetPricingNote({
            budgetWei: sub.feeBudgetWei,
            payments: subscriptionPeriodCount(sub),
            maxFeePerGas: subPendingView.feePricing.maxFeePerGas,
            source: subPendingView.feePricing.source,
            edited: subPendingView.feePricing.edited,
            nativeSymbol: symbol,
          })}
        </Text>
        <Text style={[styles.ok, { color: theme.success }]}>
          <T>Bundler gas estimate passed (eth_estimateUserOperationGas simulated the install).</T>
        </Text>
        {phase === 'sub-sending' && subSendStage === 'signing' ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}>{tx('Signing and sending…')}</Text>
          </View>
        ) : (
          <>
            {/* Pass p28-emu2: while the re-quote and the checks before the device prompt run, the screen keeps
                Start where it was tapped (disabled) and draws the busy line directly under it, as Send's
                smart-account confirm does; the stage text and Back (disabled) follow. Until then the buttons
                were replaced by a taller block whose busy line, drawn last, fell below the fold. */}
            {funding.canStart ? <Button title={startButton} onPress={onSubInstallTap} disabled={prePrompt.stage !== 'idle'} /> : null}
            {phase === 'sub-sending' ? (
              <>
                <PrePromptCheckNote stage={prePrompt.stage} />
                {/* Pass p28-emu5 finding 2: once the device prompt has approved, the bundler is no longer being
                    asked; the 'approved' line above says what runs, so the re-quote line is not drawn then. */}
                {prePrompt.stage === 'approved' ? null : (
                  <Text style={[styles.hint, { color: theme.textMuted }]}>{tx('Starting the clock now and asking the bundler again…')}</Text>
                )}
              </>
            ) : null}
            <Button
              title="Back"
              variant="secondary"
              onPress={() => {
                discardPending();
                setPhase('sub-form');
              }}
              disabled={prePrompt.stage !== 'idle'}
            />
          </>
        )}
      </ScrollView>
    );
  }

  if ((phase === 'sub-form' || phase === 'sub-quoting') && subMode === 'dca' && account) {
    return (
      <ScrollView key="dca-form" style={screenStyle(theme)} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <DcaFormView
          header={header}
          form={dcaForm}
          setForm={setDcaForm}
          testnet={evmChain.testnet}
          symbol={symbol}
          account={account}
          feeBudgetText={dcaFeeBudgetText}
          feeSuggestion={dcaFeeSuggestion}
          installKeptBack={subInstallKeepBack}
          feeFacts={subFeeFacts}
          quote={dcaQuote && dcaQuote.amountIn === dcaAmountWei ? dcaQuote : null}
          quoteError={dcaQuoteError}
          quoting={dcaQuoting}
          floorBps={dcaFloorBps}
          error={formError}
          busy={phase === 'sub-quoting'}
          onQuote={() => void onDcaQuote()}
          onReview={() => void onDcaReview()}
          onCancel={() => setPhase('list')}
        />
      </ScrollView>
    );
  }

  if ((phase === 'sub-form' || phase === 'sub-quoting') && account) {
    const customPeriod = customPeriodSeconds(subForm.customCount, subForm.customUnit, evmChain.testnet);
    const customPeriodHint = customPeriod.ok
      ? // Through the string table (slice p29-P); periodText is the engine's describePeriod in English.
        t('subscriptions.customPeriod.onePaymentEvery', { period: periodText(customPeriod.seconds) })
      : subForm.customCount.trim() === ''
        ? t('sessions.customPeriod.fromMinToMax', { min: periodText(subscriptionMinPeriodSeconds(evmChain.testnet)), max: periodText(SUBSCRIPTION_MAX_PERIOD_SECONDS) })
        : customPeriod.error;
    const merchantMatch =
      contactsNetworkId && subForm.merchant.trim() ? matchRecipient(contactsNetworkId, subForm.merchant, contacts) : null;
    const choice = tokenChoices[subForm.choiceIndex];
    const recurringForm = subMode === 'recurring';
    return (
      <ScrollView key="sub-form" style={screenStyle(theme)} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{recurringForm ? tx('New recurring payment') : tx('New subscription')}</Text>
        {header}
        {recurringForm ? (
          <>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(RECURRING_FORM_INTRO)}</Text>
            <WarningBox>{RECURRING_WHILE_OPEN_NOTE}</WarningBox>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(RECURRING_LATER_SLICE_NOTE)}</Text>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(RECURRING_SPENDING_NOTE)}</Text>
          </>
        ) : (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            <T>Lets one merchant take up to a fixed amount once per period, until the payments run out or you
            revoke. A new key is created for the merchant; your account enforces the limits on-chain.</T>
          </Text>
        )}
        <Text {...fieldLabel('merchant', recurringForm ? 'Pay to (receives the payments)' : 'Merchant (receives the payments)').label} style={[styles.label, { color: theme.textMuted }]}>
          {localize(recurringForm ? 'Pay to (receives the payments)' : 'Merchant (receives the payments)')}
        </Text>
        <TextInput
          {...fieldLabel('merchant', recurringForm ? 'Pay to (receives the payments)' : 'Merchant (receives the payments)').input}
          value={subForm.merchant}
          onChangeText={(t) => setSubForm((prev) => ({ ...prev, merchant: t }))}
          placeholder={recurringForm ? tx('Recipient address (0x…)') : tx('Merchant address (0x…)')}
          placeholderTextColor={theme.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
        />
        {merchantMatch && merchantMatch.kind !== 'none' ? (
          <RecipientContactNotice match={merchantMatch} address={subForm.merchant.trim()} />
        ) : null}
        <Button title="Pick from contacts" variant="secondary" onPress={() => setSubPickerOpen(true)} />
        <Text style={[styles.label, { color: theme.textMuted }]}><T>Paid in</T></Text>
        <View style={styles.rowButtons}>
          {tokenChoices.map((c, i) => (
            <Button
              key={c.token}
              title={`${subForm.choiceIndex === i ? '✓ ' : ''}${c.symbol}${c.token.startsWith('0x') ? ` (${c.token.slice(0, 6)}…${c.token.slice(-4)})` : ''}`}
              variant={subForm.choiceIndex === i ? 'primary' : 'secondary'}
              onPress={() => setSubForm((prev) => ({ ...prev, choiceIndex: i }))}
            />
          ))}
        </View>
        <Text {...fieldLabel('most', 'Most per payment').label} style={[styles.label, { color: theme.textMuted }]}><T>Most per payment</T></Text>
        <TextInput
          {...fieldLabel('most', 'Most per payment').input}
          value={subForm.amount}
          onChangeText={(t) => setSubForm((prev) => ({ ...prev, amount: t }))}
          placeholder={t('multisig.field.amountIn', { symbol: choice?.symbol ?? '' })}
          placeholderTextColor={theme.textMuted}
          keyboardType="decimal-pad"
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
        />
        <Text style={[styles.label, { color: theme.textMuted }]}><T>Once every</T></Text>
        <View style={styles.rowButtons}>
          {subscriptionPeriodPresets(evmChain.testnet).map((p) => {
            const chosen = !subForm.periodCustom && subForm.periodSeconds === p.seconds;
            return (
              <Button
                key={p.seconds}
                title={chosen ? `✓ ${p.label}` : p.label}
                variant={chosen ? 'primary' : 'secondary'}
                selected={chosen}
                onPress={() => setSubForm((prev) => ({ ...prev, periodSeconds: p.seconds, periodCustom: false }))}
              />
            );
          })}
          <Button
            title={subForm.periodCustom ? '✓ Custom' : 'Custom'}
            variant={subForm.periodCustom ? 'primary' : 'secondary'}
            selected={subForm.periodCustom}
            onPress={() => setSubForm((prev) => ({ ...prev, periodCustom: true }))}
          />
        </View>
        {subForm.periodCustom ? (
          <>
            <Text {...fieldLabel('custom-period', 'Custom period length').label} style={[styles.label, { color: theme.textMuted }]}>{fieldLabel('custom-period', 'Custom period length').text}</Text>
            <TextInput
              {...fieldLabel('custom-period', 'Custom period length').input}
              value={subForm.customCount}
              onChangeText={(t) => setSubForm((prev) => ({ ...prev, customCount: t }))}
              placeholder={tx('How many')}
              placeholderTextColor={theme.textMuted}
              keyboardType="number-pad"
              style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
            />
            <View style={styles.rowButtons}>
              {SUBSCRIPTION_PERIOD_UNITS.map((u) => (
                <Button
                  key={u.seconds}
                  title={subForm.customUnit === u.seconds ? `✓ ${u.label}` : u.label}
                  variant={subForm.customUnit === u.seconds ? 'primary' : 'secondary'}
                  selected={subForm.customUnit === u.seconds}
                  onPress={() => setSubForm((prev) => ({ ...prev, customUnit: u.seconds }))}
                />
              ))}
            </View>
            <Text style={[styles.hint, { color: theme.textMuted }]}>{customPeriodHint}</Text>
          </>
        ) : null}
        <Text {...fieldLabel('payments', t('sessions.field.payments', { max: SUBSCRIPTION_MAX_PAYMENTS })).label} style={[styles.label, { color: theme.textMuted }]}>{t('sessions.field.payments', { max: SUBSCRIPTION_MAX_PAYMENTS })}</Text>
        <TextInput
          {...fieldLabel('payments', t('sessions.field.payments', { max: SUBSCRIPTION_MAX_PAYMENTS })).input}
          value={subForm.payments}
          onChangeText={(t) => setSubForm((prev) => ({ ...prev, payments: t }))}
          keyboardType="number-pad"
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
        />
        <Text {...fieldLabel('fee-budget', t('sessions.field.feeBudget', { symbol })).label} style={[styles.label, { color: theme.textMuted }]}>{t('sessions.field.feeBudget', { symbol })}</Text>
        <TextInput
          {...fieldLabel('fee-budget', t('sessions.field.feeBudget', { symbol })).input}
          value={subFeeBudgetText}
          // Typing makes the figure the user's own; clearing the field goes
          // back to the suggestion that follows the payment count.
          onChangeText={(t) => setSubForm((prev) => ({ ...prev, feeBudget: t, feeEdited: t.trim() !== '' }))}
          placeholder={feeBudgetPlaceholder(symbol)}
          placeholderTextColor={theme.textMuted}
          keyboardType="decimal-pad"
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
        />
        {recurringForm ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{recurringFeeBudgetHint(symbol)}</Text>
        ) : (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {t('sessions.feeBudget.merchantNote', { symbol })}
          </Text>
        )}
        {/* Hidden while Review's refusal is on screen, so a shortfall is
            stated once, by the announced refusal (pass p20c finding 8). */}
        {formFeeHintShown({ feeEdited: subForm.feeEdited, formError }) ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>{feeBudgetSuggestionHint(subFeeFacts.feeSource)}</Text>
        ) : null}
        {formFeeHintShown({ feeEdited: subForm.feeEdited, formError }) && feeSuggestion.capped && feeSuggestion.spare !== null && feeSuggestion.uncapped !== null ? (
          <WarningBox>
            {feeBudgetCapNote(
              feeSuggestion.spare,
              feeSuggestion.uncapped,
              symbol,
              0n,
              tokenNoteContext(choice, subFeeFacts, null),
            )}
          </WarningBox>
        ) : null}
        {subFeeFacts.balance !== null ? (
          <Text style={[styles.hint, { color: theme.textMuted }]}>
            {subFeeFacts.deposit !== null && subFeeFacts.deposit > 0n
              ? t('sessions.balance.withDeposit', {
                  balance: formatUnits(subFeeFacts.balance, 18, 18),
                  deposit: formatUnits(subFeeFacts.deposit, 18, 18),
                  symbol,
                })
              : t('sessions.balance', { balance: formatUnits(subFeeFacts.balance, 18, 18), symbol })}
          </Text>
        ) : null}
        <Text {...fieldLabel('name', 'Name (optional)').label} style={[styles.label, { color: theme.textMuted }]}><T>Name (optional)</T></Text>
        <TextInput
          {...fieldLabel('name', 'Name (optional)').input}
          value={subForm.label}
          onChangeText={(t) => setSubForm((prev) => ({ ...prev, label: t }))}
          placeholder={recurringForm ? tx('e.g. rent') : tx('e.g. the service’s name')}
          placeholderTextColor={theme.textMuted}
          maxLength={64}
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
        />
        {formError ? <WarningBox announce>{formError}</WarningBox> : null}
        {phase === 'sub-quoting' ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>Reading the account and asking the bundler…</T></Text>
          </View>
        ) : (
          <>
            <Button title="Review" onPress={() => void onSubReview()} />
            <Button title="Cancel" variant="secondary" onPress={() => setPhase('list')} />
          </>
        )}
        <ContactPicker
          visible={subPickerOpen}
          contacts={contacts}
          networkLabel={evmChain.label}
          onPick={(c) => {
            setSubPickerOpen(false);
            setSubForm((prev) => ({ ...prev, merchant: c.address }));
          }}
          onClose={() => setSubPickerOpen(false)}
        />
      </ScrollView>
    );
  }

  // Slice p31-3b: the revoke confirm for a revocation by the regular account's own transaction.
  if ((phase === 'revoke-confirm' || phase === 'sending') && directTarget) {
    const d = directTarget;
    const directCopy = revokeConfirmCopy(d.record, d.record.label);
    const earlier = directRevokeEarlierNotice(d.facts);
    return (
      <ScrollView key="direct-revoke-confirm" style={screenStyle(theme)} contentContainerStyle={styles.content}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{directCopy.heading}</Text>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{t('sessions.direct.offer')}</Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>{directRevokeTriggerSentence(d.trigger, d.record)}</Text>
        <Text style={[styles.hint, { color: theme.text }]}>{t('sessions.direct.what', { owner: d.facts.owner, account: d.record.account })}</Text>
        <Row label={t('sessions.direct.row.from')} value={d.facts.owner} mono theme={theme} />
        <Row label={t('sessions.direct.row.to')} value={d.record.account} mono theme={theme} />
        <Row label="Permission id" value={d.record.permissionId} mono theme={theme} />
        <Text style={[styles.hint, { color: theme.text }]}>{t('sessions.direct.effect')}</Text>
        <Text style={[styles.hint, { color: theme.text }]}>{directRevokeKeySentence(d.record)}</Text>
        {earlier ? <WarningBox>{earlier}</WarningBox> : null}
        {d.kind === 'ready' ? (
          <>
            <Row
              label={t('send.row.maxFee')}
              value={`${formatUnits(d.quote.fee, 18, 18)} ${symbol}`}
              sub={t('sessions.direct.payer')}
              theme={theme}
            />
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              {t('sessions.direct.balance', { balance: formatUnits(d.quote.balance, 18, 18), symbol })}
            </Text>
          </>
        ) : null}
        {d.kind === 'balance-too-small' ? (
          <>
            <Row
              label={t('send.row.maxFee')}
              value={`${formatUnits(d.fee, 18, 18)} ${symbol}`}
              sub={t('sessions.direct.payer')}
              theme={theme}
            />
            <WarningBox>
              {t('sessions.direct.balanceTooSmall', {
                owner: d.facts.owner,
                balance: formatUnits(d.balance, 18, 18),
                fee: formatUnits(d.fee, 18, 18),
                symbol,
              })}
            </WarningBox>
          </>
        ) : null}
        {d.kind === 'simulation-failed' ? <WarningBox>{t('sessions.direct.simulationFailed', { reason: d.reason })}</WarningBox> : null}
        {phase === 'sending' ? (
          <ActivityIndicator size="large" color={theme.accent} />
        ) : (
          <>
            {d.kind === 'ready' ? (
              <Button title={t('sessions.direct.button')} variant="destructive" onPress={() => void onDirectSend()} disabled={directBusy} />
            ) : null}
            <Button
              title="Back"
              variant="secondary"
              disabled={directBusy}
              onPress={() => {
                setDirectTarget(null);
                setPhase('list');
              }}
            />
          </>
        )}
      </ScrollView>
    );
  }

  if ((phase === 'revoke-confirm' || phase === 'sending') && revokeTarget) {
    const q = revokeTarget.quote;
    let revokeTitle = revokeTarget.record.label;
    if (revokeTarget.record.source === 'subscription' && revokeTarget.record.subscription) {
      try {
        revokeTitle = subscriptionDisplayTitle(revokeTarget.record, nameFor(termsOf(revokeTarget.record).merchant));
      } catch {
        // Unreadable terms: the stored label stays.
      }
    }
    const revokeCopy = revokeConfirmCopy(revokeTarget.record, revokeTitle);
    // Slice p31-3: where the revocation goes in the account's order.
    const followsNotice = revokeFollowsNotice(revokeTarget.record, q);
    const alongsideNotice = followsNotice ? null : aaQuoteAlongsideNotice(q);
    const droppedNotice = revokeDroppedNotice(q);
    return (
      <ScrollView key="revoke-confirm" style={screenStyle(theme)} contentContainerStyle={styles.content}>
        <NetworkBadge label={evmChain.label} testnet={evmChain.testnet} theme={theme} />
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}>{revokeCopy.heading}</Text>
        {header}
        <Row label="Permission id" value={revokeTarget.record.permissionId} mono theme={theme} />
        <Row
          label="Operation"
          value="One call to your own account: uninstallValidation for this permission"
          sub={sessionRevokeKeySentence(revokeTarget.record)}
          theme={theme}
        />
        <Row
          label={q.sponsored ? 'Network fee' : 'Max network fee (bundler estimate)'}
          value={q.sponsored ? 'Sponsored — the account pays 0' : `${formatUnits(q.fee, 18, 18)} ${symbol}`}
          theme={theme}
        />
        <AaDepositNote fee={q.fee} deposit={q.deposit} sponsored={q.sponsored} symbol={symbol} />
        <Text style={[styles.ok, { color: theme.success }]}><T>Bundler gas estimate passed.</T></Text>
        {/* Slice p31-3: behind an earlier operation of the same permission, else the guard's early notice. */}
        {followsNotice ? (
          <WarningBox>{followsNotice}</WarningBox>
        ) : revokeLaneNotice && revokeLaneNotice.quote === q ? (
          <WarningBox>{revokeLaneNotice.text}</WarningBox>
        ) : null}
        {/* Slice p31-3: the revocation goes out beside an earlier operation that is still waiting on another lane. */}
        {alongsideNotice ? <Text style={[styles.hint, { color: theme.textMuted }]}>{alongsideNotice}</Text> : null}
        {/* Slice p31-3: the revocation takes the place of a dropped operation of this phone. */}
        {droppedNotice ? <WarningBox>{droppedNotice}</WarningBox> : null}
        {phase === 'sending' ? (
          <ActivityIndicator size="large" color={theme.accent} />
        ) : (
          <>
            <Button title={revokeCopy.button} variant="destructive" onPress={onRevokeTap} disabled={prePrompt.stage !== 'idle'} />
            <PrePromptCheckNote stage={prePrompt.stage} />
            <Button
              title="Back"
              variant="secondary"
              disabled={prePrompt.stage !== 'idle'}
              onPress={() => {
                setRevokeTarget(null);
                setPhase('list');
              }}
            />
          </>
        )}
      </ScrollView>
    );
  }

  if ((phase === 'form' || phase === 'quoting') && account) {
    return (
      <ScrollView key="form" style={screenStyle(theme)} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Grant a session</T></Text>
        {header}
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>A session key is a new key on this device that may make ONLY the calls you list, until it
          expires. Your account enforces the limits on-chain. Each value cap is per call, not a total.</T>
        </Text>
        {drafts.map((d, i) => (
          <View key={i} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text {...fieldLabel(`call-${i}`, t('sessions.call.targetLabel', { n: i + 1 })).label} style={[styles.label, { color: theme.textMuted }]}>{t('sessions.call.heading', { n: i + 1 })}</Text>
            <TextInput
              {...fieldLabel(`call-${i}`, t('sessions.call.targetLabel', { n: i + 1 })).input}
              value={d.target}
              onChangeText={(t) => setDrafts((prev) => prev.map((x, j) => (j === i ? { ...x, target: t } : x)))}
              placeholder={tx('Target address (0x…)')}
              placeholderTextColor={theme.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
            />
            {draftMatches[i] && draftMatches[i]!.kind !== 'none' ? (
              <RecipientContactNotice match={draftMatches[i]!} address={d.target.trim()} />
            ) : null}
            <Button title="Pick from contacts" variant="secondary" onPress={() => setPickerFor(i)} />
            <Text {...fieldLabel(`call-${i}-function`, t('sessions.call.function', { n: i + 1 })).label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel(`call-${i}-function`, t('sessions.call.function', { n: i + 1 })).text}</Text>
            <TextInput
              {...fieldLabel(`call-${i}-function`, t('sessions.call.function', { n: i + 1 })).input}
              value={d.selector}
              onChangeText={(t) => setDrafts((prev) => prev.map((x, j) => (j === i ? { ...x, selector: t } : x)))}
              placeholder={tx('0xa9059cbb or transfer(address,uint256)')}
              placeholderTextColor={theme.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
            />
            <Text {...fieldLabel(`call-${i}-cap`, t('sessions.call.cap', { n: i + 1, symbol })).label} style={[styles.hint, { color: theme.textMuted }]}>{fieldLabel(`call-${i}-cap`, t('sessions.call.cap', { n: i + 1, symbol })).text}</Text>
            <TextInput
              {...fieldLabel(`call-${i}-cap`, t('sessions.call.cap', { n: i + 1, symbol })).input}
              value={d.valueCapEth}
              onChangeText={(t) => setDrafts((prev) => prev.map((x, j) => (j === i ? { ...x, valueCapEth: t } : x)))}
              placeholder={tx('Empty means 0')}
              placeholderTextColor={theme.textMuted}
              keyboardType="decimal-pad"
              style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
            />
            {drafts.length > 1 ? (
              <Button
                title="Remove this call"
                variant="secondary"
                onPress={() => setDrafts((prev) => prev.filter((_, j) => j !== i))}
              />
            ) : null}
          </View>
        ))}
        <Button title="Add another allowed call" variant="secondary" onPress={() => setDrafts((p) => [...p, { ...EMPTY_DRAFT }])} />
        <Text style={[styles.label, { color: theme.textMuted }]}><T>Expires after (required)</T></Text>
        <View style={styles.rowButtons}>
          {SESSION_EXPIRY_PRESETS.map((p) => (
            <Button
              key={p.seconds}
              title={expirySeconds === p.seconds ? `✓ ${p.label}` : p.label}
              variant={expirySeconds === p.seconds ? 'primary' : 'secondary'}
              onPress={() => setExpirySeconds(p.seconds)}
            />
          ))}
        </View>
        <Text {...fieldLabel('gas-budget', 'Gas budget (optional)').label} style={[styles.label, { color: theme.textMuted }]}><T>Gas budget (optional)</T></Text>
        <TextInput
          {...fieldLabel('gas-budget', 'Gas budget (optional)').input}
          value={gasBudgetEth}
          onChangeText={setGasBudgetEth}
          placeholder={feeBudgetPlaceholder(symbol)}
          placeholderTextColor={theme.textMuted}
          keyboardType="decimal-pad"
          style={[styles.input, { color: theme.text, borderColor: theme.controlBorder }]}
        />
        {formError ? <WarningBox announce>{formError}</WarningBox> : null}
        {phase === 'quoting' ? (
          <View style={styles.center}>
            <ActivityIndicator color={theme.accent} />
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>Reading the account and asking the bundler…</T></Text>
          </View>
        ) : (
          <>
            <Button title="Review" onPress={() => void onReview()} />
            <Button title="Cancel" variant="secondary" onPress={() => setPhase('list')} />
          </>
        )}
        <ContactPicker
          visible={pickerFor !== null}
          contacts={contacts}
          networkLabel={evmChain.label}
          onPick={(c) => {
            const index = pickerFor;
            setPickerFor(null);
            if (index !== null) setDrafts((prev) => prev.map((x, j) => (j === index ? { ...x, target: c.address } : x)));
          }}
          onClose={() => setPickerFor(null)}
        />
      </ScrollView>
    );
  }

  // ------------------------------------------------------------ list
  // Recurring payments (phase 15 item 1): their due state comes from the
  // on-chain reads refreshRecord makes on every focus; a due one is only
  // OFFERED (the card's button, then a confirmation), never sent here.
  const recurringList = sortSubscriptionRecords(records.filter((r) => r.source === 'recurring' && r.subscription)).map(
    (record) => {
      const key = sessionRecordKey(record.chain, record.account, record.permissionId);
      const subStatus = subStatuses[key];
      return {
        record,
        key,
        // nowTick (above) re-evaluates this every 30 seconds while the screen is focused.
        due: subStatus === undefined || subStatus === 'loading' ? null : recurringDueState(record, subStatus, nowTick),
      };
    },
  );
  // Recurring swaps (phase 19 item 2): the same due rules and the same
  // confirm-before-send flow as recurring payments.
  const dcaList = records
    .filter((r) => r.source === DCA_SOURCE && r.dca)
    .map((record) => {
      const key = sessionRecordKey(record.chain, record.account, record.permissionId);
      const subStatus = subStatuses[key];
      return {
        record,
        key,
        due: subStatus === undefined || subStatus === 'loading' ? null : dcaDueState(record, subStatus, nowTick),
      };
    });
  const dueHeadline = scheduledDueHeadline(
    recurringList.filter((x) => x.due?.kind === 'due').length,
    dcaList.filter((x) => x.due?.kind === 'due').length,
  );
  // Recurring swaps are offered only where the engine pins a router and pool
  // (Ethereum Sepolia) and only where the 'dca' readiness row allows them.
  const dcaReadiness = readinessGate('dca', evmChain.caip2);
  const dcaNetworkNote = dcaNetworkRefusal(evmChain.caip2);
  return (
    <ScrollView key="list" style={screenStyle(theme)} contentContainerStyle={styles.content}>
      {readiness ? <TestNetworksOnlyCard feature={readiness.feature} hint={readiness.hint} /> : null}
      {header}
      <WarningBox>{SESSIONS_WIPE_WARNING}</WarningBox>
      {!owner ? <Text style={[styles.error, { color: theme.danger }]}><T>No Ethereum address for this account.</T></Text> : null}
      {setupError ? <Text style={[styles.error, { color: theme.danger }]}>{setupError}</Text> : null}
      {resolution === null && !setupError && owner ? <ActivityIndicator color={theme.accent} /> : null}
      {resolution && !resolution.ok ? <WarningBox>{resolution.reason}</WarningBox> : null}
      {/* Slice p31-3b: with no bundler set, this account's permissions on this network, for the direct revocation only. */}
      {noBundler && noBundlerRecords.length > 0 ? (
        <>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>{t('sessions.direct.noBundler.heading')}</Text>
          <Text style={[styles.hint, { color: theme.textMuted }]}>{t('sessions.direct.noBundler.hint')}</Text>
          {noBundlerRecords.map((r) => {
            const key = sessionRecordKey(r.chain, r.account, r.permissionId);
            const status = statuses[key];
            return (
              <View key={key} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>{r.label}</Text>
                <Text style={[styles.status, { color: theme.text }]}>
                  {status === undefined || status === 'loading' ? tx('Reading status…') : localize(sessionStatusText(status))}
                </Text>
                <Text style={[styles.hint, { color: theme.textMuted }]}>{sessionLocalStatusText(r)}</Text>
                <Row label="Permission id" value={r.permissionId} mono theme={theme} />
                {r.revokeTxHash ? <Row label={t('sessions.direct.row.txHash')} value={r.revokeTxHash} mono theme={theme} /> : null}
                {directOffer(r, status)}
              </View>
            );
          })}
          <Button title="Refresh status" variant="secondary" onPress={() => reloadNoBundler()} />
        </>
      ) : null}
      {resolution?.ok ? (
        <>
          {!evmChain.testnet ? <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(SESSIONS_AUDIT_NOTE)}</Text> : null}
          <Button
            title="Grant a new session"
            onPress={() => {
              setFormError(null);
              setPhase('form');
            }}
            disabled={listFlags.unreadable || readiness !== null}
          />
          <Button
            title="New subscription"
            variant="secondary"
            onPress={() => onSubOpen('subscription')}
            disabled={listFlags.unreadable || readiness !== null}
          />
          <Button
            title="New recurring payment"
            variant="secondary"
            onPress={() => onSubOpen('recurring')}
            disabled={listFlags.unreadable || readiness !== null}
          />
          <Button
            title="New recurring swap"
            variant="secondary"
            accessibilityHint={t('sessions.dca.hint', { symbol })}
            onPress={() => onSubOpen('dca')}
            disabled={listFlags.unreadable || readiness !== null || dcaReadiness !== null || dcaNetworkNote !== null}
          />
          {dcaReadiness ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(readinessRefusal('dca'))}</Text>
          ) : dcaNetworkNote ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{dcaNetworkNote}</Text>
          ) : null}
          {dueHeadline ? <WarningBox>{dueHeadline}</WarningBox> : null}
          {listFlags.unreadable ? (
            <>
              <WarningBox>
                The saved session list could not be read. Nothing was changed. Grants on-chain are not
                affected.
              </WarningBox>
              <Button title="Reset session list" variant="destructive" onPress={onResetList} />
            </>
          ) : listFlags.corrupt ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}>
              <T>Some saved sessions could not be read and are not shown.</T>
            </Text>
          ) : null}
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Recurring payments</T></Text>
          {recurringList.length === 0 ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>None on this device.</T></Text>
          ) : (
            <Text style={[styles.hint, { color: theme.textMuted }]}>{localize(RECURRING_CARD_NOTE)}</Text>
          )}
          {recurringList.map(({ record: r, key, due }) => {
            const status = statuses[key];
            const settled = status !== undefined && status !== 'loading';
            const terms = termsOf(r);
            const review = recurringReview(terms, {
              tokenSymbol: r.subscription!.tokenSymbol,
              tokenDecimals: r.subscription!.tokenDecimals,
              nativeSymbol: symbol,
              payeeName: nameFor(terms.merchant),
              endsAt: recurringEndsAt(r),
            });
            const busy = payingKey !== null;
            const statusLine = settled ? sessionStatusText(status) : 'Reading status…';
            return (
              <View key={key} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>{r.label}</Text>
                <Text style={[styles.hint, { color: theme.text }]}>{recurringSummary(r, nameFor(terms.merchant))}</Text>
                <Text style={[styles.status, { color: settled && status.kind === 'active' ? theme.success : theme.text }]}>
                  {statusLine}
                </Text>
                {due
                  ? recurringStatusLines(r, due, symbol, statusLine).map((line) => (
                      <Text key={line} style={[styles.hint, { color: theme.text }]}>
                        {line}
                      </Text>
                    ))
                  : null}
                <Text style={[styles.hint, { color: theme.textMuted }]}>{recurringKeyStatusText(r)}</Text>
                <Text style={[styles.hint, { color: theme.textMuted }]}>{sessionLocalStatusText(r)}</Text>
                {pendingSessionOperation(r) || payingKey === key ? <ActivityIndicator color={theme.accent} /> : null}
                {payRefusals[key] ? <WarningBox>{payRefusals[key]}</WarningBox> : null}
                {due?.kind === 'due' ? (
                  <Button
                    title="Send the payment now"
                    accessibilityHint="Checks the payment with the network, then asks you to confirm before anything is sent."
                    onPress={() => void onPayNow(r)}
                    disabled={busy || readiness !== null}
                  />
                ) : null}
                <Button
                  title="Refresh status"
                  variant="secondary"
                  accessibilityLabel={t('sessions.refreshStatusOf', { name: r.label })}
                  onPress={() => refreshRecord(r)}
                />
                {review.caveats[0] && cardShowsBatchingWarning(r, status, due?.kind === 'completed') ? (
                  <WarningBox>{review.caveats[0]}</WarningBox>
                ) : null}
                <Text style={[styles.hint, { color: theme.text }]}>{review.sentence}</Text>
                <Row label="Permission id" value={r.permissionId} mono theme={theme} />
                {r.installUserOpHash ? (
                  <Row label="Set-up UserOperation hash" value={r.installUserOpHash} mono theme={theme} />
                ) : null}
                {r.revokeUserOpHash ? (
                  <Row label="Revocation UserOperation hash" value={r.revokeUserOpHash} mono theme={theme} />
                ) : null}
                {r.revokeTxHash ? <Row label={t('sessions.direct.row.txHash')} value={r.revokeTxHash} mono theme={theme} /> : null}
                {due?.kind === 'completed' && settled && status.kind === 'active' ? (
                  <>
                    <WarningBox>{RECURRING_COMPLETED_TEXT}</WarningBox>
                    <Button
                      title="Revoke and forget"
                      variant="destructive"
                      onPress={() => void onRevokeQuote(r, { forgetAfter: true })}
                      disabled={busy}
                    />
                  </>
                ) : settled && (status.kind === 'active' || status.kind === 'unknown') ? (
                  <Button
                    title="Revoke (stop the recurring payment)"
                    variant="destructive"
                    onPress={() => void onRevokeQuote(r)}
                    disabled={busy}
                  />
                ) : null}
                {directOffer(r, status)}
                {settled && (status.kind === 'revoked' || status.kind === 'not-installed') ? (
                  <Button title="Forget" variant="secondary" onPress={() => onForget(r)} />
                ) : null}
              </View>
            );
          })}
          <DcaListHeading count={dcaList.length} />
          {dcaList.map(({ record: r, key, due }) => (
            <DcaCard
              key={key}
              record={r}
              status={statuses[key]}
              due={due}
              symbol={symbol}
              attemptLine={payRefusals[key] ?? null}
              swapping={payingKey === key}
              busy={payingKey !== null}
              readinessBlocked={readiness !== null || dcaReadiness !== null}
              onSwapNow={() => void onSwapNow(r)}
              onRefresh={() => refreshRecord(r)}
              onRevoke={(options) => void onRevokeQuote(r, options)}
              directRevoke={directOffer(r, statuses[key])}
              onForget={() => onForget(r)}
              row={(label, value, sub = null, monoFont = false) => (
                <Row label={label} value={value} sub={sub} mono={monoFont} theme={theme} />
              )}
            />
          ))}
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Subscriptions</T></Text>
          {records.filter((r) => r.source === 'subscription').length === 0 ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>None on this device.</T></Text>
          ) : null}
          {sortSubscriptionRecords(records.filter((r) => r.source === 'subscription' && r.subscription)).map(
            (r) => {
              const key = sessionRecordKey(r.chain, r.account, r.permissionId);
              const status = statuses[key];
              const subStatus = subStatuses[key];
              const terms = termsOf(r);
              const review = subscriptionReview(terms, {
                tokenSymbol: r.subscription!.tokenSymbol,
                tokenDecimals: r.subscription!.tokenDecimals,
                nativeSymbol: symbol,
                merchantName: nameFor(terms.merchant),
              });
              const settled = status !== undefined && status !== 'loading';
              // Old records keep their stored label; the title is derived here.
              const title = subscriptionDisplayTitle(r, nameFor(terms.merchant));
              const handover = subscriptionHandoverOffer(r, status);
              return (
                <View key={key} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                  <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>{title}</Text>
                  <Text style={[styles.hint, { color: theme.text }]}>{subscriptionSummary(r, nameFor(terms.merchant))}</Text>
                  <Text style={[styles.status, { color: settled && status.kind === 'active' ? theme.success : theme.text }]}>
                    {settled ? localize(sessionStatusText(status)) : tx('Reading status…')}
                  </Text>
                  {subStatus === undefined || subStatus === 'loading'
                    ? null
                    : subscriptionStatusLines(r, subStatus, symbol).map((line) => (
                        <Text key={line} style={[styles.hint, { color: theme.text }]}>
                          {line}
                        </Text>
                      ))}
                  <Text style={[styles.hint, { color: theme.textMuted }]}>{subscriptionKeyStatusText(r, handover)}</Text>
                  <Text style={[styles.hint, { color: theme.textMuted }]}>{sessionLocalStatusText(r)}</Text>
                  {pendingSessionOperation(r) ? <ActivityIndicator color={theme.accent} /> : null}
                  <Button
                    title="Refresh status"
                    variant="secondary"
                    accessibilityLabel={t('sessions.refreshStatusOf', { name: title })}
                    onPress={() => refreshRecord(r)}
                  />
                  {review.caveats[0] &&
                  cardShowsBatchingWarning(
                    r,
                    status,
                    subStatus !== undefined &&
                      subStatus !== 'loading' &&
                      subStatus.kind === 'ok' &&
                      (subStatus.next.kind === 'used-up' || subStatus.next.kind === 'ended'),
                  ) ? (
                    <WarningBox>{review.caveats[0]}</WarningBox>
                  ) : null}
                  <Text style={[styles.hint, { color: theme.text }]}>{review.sentence}</Text>
                  <Row label="Permission id" value={r.permissionId} mono theme={theme} />
                  {r.installUserOpHash ? (
                    <Row label="Install UserOperation hash" value={r.installUserOpHash} mono theme={theme} />
                  ) : null}
                  {r.revokeUserOpHash ? (
                    <Row label="Revocation UserOperation hash" value={r.revokeUserOpHash} mono theme={theme} />
                  ) : null}
                  {r.revokeTxHash ? <Row label={t('sessions.direct.row.txHash')} value={r.revokeTxHash} mono theme={theme} /> : null}
                  {handover === 'offer' ? (
                    <Button title="Hand the key to the merchant (shown once)" onPress={() => void onShowKey(r)} />
                  ) : null}
                  {handover === 'expired' ? <WarningBox>{SUBSCRIPTION_EXPIRED_UNHANDED_TEXT}</WarningBox> : null}
                  {settled && (status.kind === 'active' || status.kind === 'unknown') ? (
                    <Button title="Revoke (stop the subscription)" variant="destructive" onPress={() => void onRevokeQuote(r)} />
                  ) : null}
                  {directOffer(r, status)}
                  {settled && (status.kind === 'revoked' || status.kind === 'not-installed') ? (
                    <Button title="Forget" variant="secondary" onPress={() => onForget(r)} />
                  ) : null}
                </View>
              );
            },
          )}
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}><T>Sessions on this account</T></Text>
          {records.filter((r) => !sessionIsScheduled(r.source)).length === 0 ? (
            <Text style={[styles.hint, { color: theme.textMuted }]}><T>None on this device.</T></Text>
          ) : null}
          {records.filter((r) => !sessionIsScheduled(r.source)).map((r) => {
            const key = sessionRecordKey(r.chain, r.account, r.permissionId);
            const status = statuses[key];
            const grant = parseSessionKeyGrant(r.grant);
            const active = status !== undefined && status !== 'loading' && status.kind === 'active';
            const usable = active && !(status as { expired: boolean }).expired;
            return (
              <View key={key} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
                <Text accessibilityRole="header" style={[styles.cardTitle, { color: theme.text }]}>
                  {r.label}
                  {r.source === 'erc7715' ? ` · ${tx('requested over WalletConnect (ERC-7715)')}` : ''}
                </Text>
                <Text style={[styles.hint, { color: theme.textMuted }]}>
                  {t('sessions.card.created', {
                    date: new Date(r.createdAt).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC'),
                    key: r.keyHeld ? tx('on this device') : r.source === 'erc7715' ? tx('held by the dApp') : tx('deleted'),
                  })}
                </Text>
                <Text
                  style={[
                    styles.status,
                    { color: active ? theme.success : status === 'loading' || status === undefined ? theme.textMuted : theme.text },
                  ]}
                >
                  {status === undefined || status === 'loading' ? tx('Reading status…') : localize(sessionStatusText(status))}
                </Text>
                <Text style={[styles.hint, { color: theme.textMuted }]}>{sessionLocalStatusText(r)}</Text>
                {pendingSessionOperation(r) ? <ActivityIndicator color={theme.accent} /> : null}
                {r.installUserOpHash ? (
                  <Row label="Install UserOperation hash" value={r.installUserOpHash} mono theme={theme} />
                ) : null}
                {r.revokeUserOpHash ? (
                  <Row label="Revocation UserOperation hash" value={r.revokeUserOpHash} mono theme={theme} />
                ) : null}
                {r.revokeTxHash ? <Row label={t('sessions.direct.row.txHash')} value={r.revokeTxHash} mono theme={theme} /> : null}
                <GrantReview
                  grant={grant}
                  account={r.account}
                  symbol={symbol}
                  nameFor={nameFor}
                  sessionKeyHolder={r.keyHeld ? 'this device' : r.source === 'erc7715' ? r.label : 'nobody (deleted)'}
                  permissionId={r.permissionId}
                />
                {usable && sessionCanBeTested(r)
                  ? grant.calls.map((c, i) => (
                      <Button
                        key={`t${i}`}
                        title={t('sessions.test.button', { n: i + 1 })}
                        variant="secondary"
                        onPress={() => void onTest(r, i)}
                        disabled={readiness !== null}
                      />
                    ))
                  : null}
                {status !== undefined && status !== 'loading' && (status.kind === 'active' || status.kind === 'unknown') ? (
                  <Button title="Revoke" variant="destructive" onPress={() => void onRevokeQuote(r)} />
                ) : null}
                {directOffer(r, status)}
                {status !== undefined && status !== 'loading' && (status.kind === 'revoked' || status.kind === 'not-installed') ? (
                  <Button title="Forget" variant="secondary" onPress={() => onForget(r)} />
                ) : null}
              </View>
            );
          })}
          <Button title="Refresh status" variant="secondary" onPress={() => reloadList()} />
        </>
      ) : null}
    </ScrollView>
  );
}

/**
 * The active account's session context: its AA bundle (from the verified
 * configuration, with the owner so an EIP-7702-upgraded account gets the
 * kernel-7702 bundle), whether a session can live there, and the contacts
 * network id for name lookups.
 */
async function loadSessionContext(
  owner: string,
  accountIndex: number,
  caip2: string,
  chainId: bigint,
): Promise<{ bundle: AaClientBundle | null; resolution: SessionAccountResolution; contactsNetworkId: string; noBundler: boolean }> {
  const endpoint = await getEndpoint(EVM_CHAIN_ID);
  if (!endpoint?.url) throw new Error('No RPC endpoint is configured for this network.');
  const config = await getAaConfig(caip2);
  let bundle: AaClientBundle;
  try {
    bundle = createAaClientFromConfig(config, { nodeUrl: endpoint.url, chainId, accountIndex, ownerAddress: owner });
  } catch (e) {
    return {
      bundle: null,
      resolution: {
        ok: false,
        reason: `${e instanceof Error ? e.message : String(e)} Sessions need a verified bundler and a Kernel v3.3 account.`,
      },
      contactsNetworkId: endpoint.network.chainId,
      // Slice p31-3b: with no bundler set, the screen still lists this account's stored permissions on this network,
      // for the revocation by a direct transaction only.
      noBundler: config.bundlerUrl === null,
    };
  }
  return {
    bundle,
    resolution: await resolveSessionAccount(bundle, owner),
    contactsNetworkId: endpoint.network.chainId,
    noBundler: false,
  };
}

function NetworkBadge({ label, testnet, theme }: { label: string; testnet: boolean; theme: Theme }) {
  if (testnet) {
    return (
      <View style={[styles.badge, { backgroundColor: theme.testnetFill, borderColor: theme.testnetFill }]}>
        <Text style={[styles.badgeText, { color: theme.onTestnetFill }]}>{t('send.badge.testnet', { label })}</Text>
      </View>
    );
  }
  return (
    <View style={[styles.badge, { backgroundColor: theme.dangerSurface, borderColor: theme.danger }]}>
      <Text style={[styles.badgeText, { color: theme.danger }]}>{t('send.badge.mainnet', { label })}</Text>
    </View>
  );
}

function Row({
  label,
  value,
  sub = null,
  mono: monoFont,
  theme,
}: {
  label: string;
  value: string;
  sub?: string | null;
  mono?: boolean;
  theme: Theme;
}) {
  // A label, value or note that is an English table entry is shown in the
  // chosen language (phase 23 item 8); addresses and amounts pass unchanged.
  const { localize: localized } = useI18n();
  return (
    <View style={[styles.row, { borderColor: theme.border }]}>
      <Text style={[styles.rowLabel, { color: theme.textMuted }]}>{localized(label)}</Text>
      <Text selectable style={[styles.rowValue, { color: theme.text }, monoFont ? { fontFamily: mono, fontSize: typeScale.footnote.fontSize } : null]}>
        {localized(value)}
      </Text>
      {sub ? (
        <Text selectable style={[styles.rowSub, { color: theme.textMuted }]}>
          {localized(sub)}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 24, gap: 14 },
  center: { alignItems: 'center', justifyContent: 'center', gap: 10, padding: 12 },
  title: { fontSize: typeScale.title3.fontSize, fontWeight: typeScale.title3.fontWeight },
  sectionTitle: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight, marginTop: 8 },
  networkLine: { fontSize: typeScale.footnote.fontSize },
  label: { fontSize: typeScale.footnote.fontSize, fontWeight: '600', marginTop: 4 },
  hint: { fontSize: typeScale.footnote.fontSize, lineHeight: 19 },
  ok: { fontSize: typeScale.body.fontSize, fontWeight: '600' },
  status: { fontSize: typeScale.body.fontSize, fontWeight: '600' },
  error: { fontSize: typeScale.callout.fontSize, lineHeight: 20 },
  monoText: { fontFamily: mono, fontSize: typeScale.footnote.fontSize },
  card: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  cardTitle: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: typeScale.body.fontSize },
  rowButtons: { gap: 8 },
  badge: { borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  badgeText: { fontSize: typeScale.footnote.fontSize, fontWeight: '700', textAlign: 'center' },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, paddingBottom: 8, gap: 2 },
  rowLabel: { fontSize: typeScale.caption.fontSize, fontWeight: '600' },
  rowValue: { fontSize: typeScale.body.fontSize },
  rowSub: { fontSize: typeScale.caption.fontSize, lineHeight: 17 },
});

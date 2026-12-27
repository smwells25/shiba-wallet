import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation';
import type { SendRequestPrefill } from '../wallet/payment-request';
import { Button } from '../components';
import { withShortAddresses } from '../a11y';
import { useTheme } from '../theme';
import { typeScale } from '../theme-tokens';
import { httpTransport } from '@shiba-wallet/chains-evm';
import { getEndpoint } from '../config/networks';
import { requireLocalAuth } from '../wallet/biometric';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { aaGasStandInSentence, getAaConfig, readLaneSequence } from '../wallet/aa';
import { MAX_WAITING_PER_ACCOUNT, placeUsedByAnother, recordLaneNonce } from '../wallet/lanes';
import { listTokens } from '../wallet/tokens';
import { formatUnits } from '../wallet/balances';
import { TechnicalDetail } from '../wallet/connectivity';
import { evaluateBeforeSigning, recordAcceptedSpend } from '../wallet/spending-policy';
import { confirmSpendingCheck } from './SpendingPolicyViews';
import { RiskWarnings } from './RiskWarnings';
import { appInbox, replacementNoticeInboxEvent, replacementSentInboxEvent } from '../wallet/inbox';
import {
  EVM_CHAIN_ID,
  ReplacementRefusedError,
  checkReplacementBeforeApproval,
  describeSendError,
  prepareEvmReplacement,
  quoteEndpointChange,
  sendEvmReplacement,
  type EvmReplacementQuote,
} from '../wallet/send';
import {
  CANCEL_EXPLAINER,
  PENDING_POLL_MS,
  PENDING_READ_ONLY_MESSAGE,
  REPLACEMENT_SPENDING_NOTE,
  SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE,
  SPEED_UP_EXPLAINER,
  USEROP_RESEND_LINE,
  cancelRiskLine,
  checkUserOperation,
  createPendingSectionRefresher,
  dismissResolvedNotice,
  feeLine,
  forgetUserOperation,
  groupForHash,
  loadPendingRegistry,
  minedNotRecordedSentence,
  nodeReader,
  nonceGroups,
  pendingGroupSentence,
  poolSentence,
  replacementPromptTitle,
  replacementSpendingInput,
  replacementWaitingSentence,
  resetPendingRegistry,
  resolvedSentence,
  settleNonce,
  shortHash,
  userOpCanBeSentAgain,
  userOpCardTitle,
  userOpShowsNoReplacementSentence,
  userOpStatusSentence,
  userOpsFor,
  type NonceGroup,
  type PendingGroupView,
  type PendingLineToken,
  type PendingRegistry,
  type PendingSectionView,
  type PendingUserOpRecord,
  type ReplacementAction,
  type ResolvedRecord,
  type UserOpStatus,
  SOLANA_NO_REPLACEMENT_SENTENCE,
  createSolanaPendingRefresher,
  forgetSolanaTransfer,
  solanaCardTitle,
  solanaShowsNoReplacementSentence,
  solanaStatusSentence,
  type PendingSolanaRecord,
  type SolanaPendingView,
  type SolanaTransferStatus,
} from '../wallet/pending-transactions';
import { SOLANA_SLOT_CHAIN_ID, solanaClient } from '../wallet/spl-tokens';
import { localize, t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';

/**
 * Pending transactions on this phone (feature 95, wallet/pending-transactions.ts):
 * the regular account's transactions that are not yet included, with
 * "Speed up" and "Cancel"; what happened to a nonce that had a replacement;
 * and the smart-account operations the bundler accepted from any screen
 * (phase 20 item 3: Send, Swap, Staking, Sessions, WalletConnect, the in-app
 * browser, multisig submits), which the wallet cannot replace ("Check
 * status" for all; "Send again" once the bundler has had no record of one
 * for 10 minutes, only for the Send screen's own operations — the others'
 * status line says where to try again).
 *
 * Shown at the top of Activity (EVM slot, regular accounts) and on the Send
 * success view for the transaction just sent (`onlyHash`). Re-read on focus
 * and every PENDING_POLL_MS while shown.
 *
 * A replacement goes through the same steps as every send, in the same
 * order: a quote on the endpoint the wallet uses now (fees, gas, balance,
 * the eth_call pre-flight), the confirm block with the new worst case and
 * the risk card, then on Approve: the endpoint is still the quoted one
 * (quote pinning), the nonce is still pending and the fees still clear the
 * bump (checkReplacementBeforeApproval), the spending limits (the fee
 * counts, the value does not), the device check titled with the action,
 * signing and broadcast (a quote goes out at most once).
 */


interface ReplacementDraft {
  group: NonceGroup;
  action: ReplacementAction;
  state:
    | { kind: 'quoting' }
    | { kind: 'ready'; quote: EvmReplacementQuote; url: string }
    | { kind: 'sending'; quote: EvmReplacementQuote; url: string }
    | { kind: 'failed'; title: string; detail: string; technical: string | null };
}

function describeReplacementError(e: unknown, symbol: string): { title: string; detail: string; technical: string | null } {
  if (e instanceof ReplacementRefusedError || (e as { name?: unknown } | null)?.name === 'ReplacementRefusedError') {
    const err = e as ReplacementRefusedError;
    return { title: tx('Not replaced'), detail: err.message, technical: err.technical ?? null };
  }
  const d = describeSendError(e, symbol, symbol);
  return { title: d.title, detail: d.detail, technical: d.technical ?? null };
}

/**
 * Phase 29 item 2 (slice p29-G): true only for a record that stores its
 * nonce whose lane's EntryPoint sequence, read now through the network
 * endpoint in use (the one the replacement checks read), is above the
 * record's (wallet/lanes.ts placeUsedByAnother). Asked by
 * checkUserOperation only after the bundler returned neither a receipt nor
 * the operation; a failed read rejects, which counts as false there.
 */
async function placeUsedRead(record: Pick<PendingUserOpRecord, 'sender' | 'nonceKey' | 'nonce'>): Promise<boolean> {
  const own = recordLaneNonce(record);
  if (!own) return false;
  const url = (await getEndpoint(EVM_CHAIN_ID))?.url ?? null;
  if (!url) return false;
  return placeUsedByAnother(record, await readLaneSequence(httpTransport(url), record.sender, own.key));
}

export function PendingTransactionsSection({
  from,
  onlyHash,
  onSendAgain,
  onChanged,
}: {
  /** Called after a re-read that may have settled a nonce (Activity re-reads its replacement lines). */
  onChanged?: () => void;
  /** The regular account's own EVM address (the sender of the transactions). */
  from: string;
  /** Show only the nonce this hash belongs to (the Send success view). */
  onlyHash?: string | null;
  /** Opens Send pre-filled for a dropped smart-account operation (Activity only). */
  onSendAgain?: (record: PendingUserOpRecord) => void;
}) {
  useI18n();
  const theme = useTheme();
  const { evmChain } = usePrefs();
  const { signWith, activeAccount } = useWallet();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  // A watch-only account has no key in this wallet: its speed-up or
  // cancellation is signed by its off-line signer on the cold-signing screen
  // (phase 22 item 3), never here (signWith would refuse it anyway).
  const coldReplace = activeAccount?.watchOnly === true;
  const chain = evmChain.caip2;
  const symbol = evmChain.displaySymbol;
  const [registry, setRegistry] = useState<PendingRegistry | null>(null);
  const [groups, setGroups] = useState<PendingGroupView[]>([]);
  const [notices, setNotices] = useState<ResolvedRecord[]>([]);
  const [userOps, setUserOps] = useState<{ record: PendingUserOpRecord; status: UserOpStatus | null; checking: boolean; error: string | null }[]>([]);
  const [draft, setDraft] = useState<ReplacementDraft | null>(null);
  const draftOpen = useRef(false);
  draftOpen.current = draft !== null;
  const [nowMs, setNowMs] = useState(Date.now());
  // The network's tracked tokens, so a pending token send reads as its
  // transfer ("sends 1 USDC to 0x…") rather than "calls <the contract>"
  // (pass p22b; pendingGroupSentence decodes the transfer from the record).
  const [lineTokens, setLineTokens] = useState<PendingLineToken[]>([]);
  useEffect(() => {
    let cancelled = false;
    listTokens(chain).then(
      (list) => {
        if (!cancelled) setLineTokens(list.map((t) => ({ contract: t.assetId.reference, symbol: t.symbol, decimals: t.decimals })));
      },
      () => {
        if (!cancelled) setLineTokens([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [chain]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Pass p21g: every re-read draws from ONE registry snapshot (a card leaves
  // only when its notice is stored), draws at once from the registry before
  // asking the network (a replacement just sent shows with both hashes), and
  // never draws an older answer over a newer one (pending-transactions.ts
  // createPendingSectionRefresher).
  const refresher = useMemo(
    () =>
      createPendingSectionRefresher({
        chain,
        from,
        reader: async () => {
          const url = (await getEndpoint(EVM_CHAIN_ID))?.url ?? null;
          return url ? nodeReader(httpTransport(url)) : null;
        },
        // The bundler "Check status" asks, read again at each re-read (pass
        // p24-solhist finding 6: an included operation used to stay listed
        // until its button was tapped).
        bundler: async () => {
          const aa = await getAaConfig(chain);
          return aa.bundlerUrl ? httpTransport(aa.bundlerUrl) : null;
        },
        // Phase 29 item 2 (slice p29-G): "its place was used by another
        // operation", only from a read of the account's EntryPoint sequence.
        placeUsed: placeUsedRead,
        apply: (view: PendingSectionView) => {
          if (!mounted.current) return;
          setRegistry(view.registry);
          setNowMs(Date.now());
          setGroups(view.groups);
          setNotices(view.notices);
          setUserOps((prev) => {
            const listed = userOpsFor(view.registry.records, chain, from);
            const settled = (view.settledUserOps ?? []).filter((r) => !listed.some((l) => l.userOpHash === r.userOpHash));
            return [...listed, ...settled].map((record) => {
              const old = prev.find((p) => p.record.userOpHash === record.userOpHash);
              const fresh = view.userOpStatuses?.[record.userOpHash];
              return { record, status: fresh ?? old?.status ?? null, checking: false, error: fresh ? null : old?.error ?? null };
            });
          });
        },
        onSettled: () => onChanged?.(),
      }),
    [chain, from, onChanged],
  );
  const refresh = useCallback(() => refresher.refresh(), [refresher]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
      const timer = setInterval(() => {
        // Not while a replacement is priced or confirmed: the confirm block
        // stays as quoted (Approve re-reads everything it relies on).
        if (!draftOpen.current) void refresh();
      }, PENDING_POLL_MS);
      return () => clearInterval(timer);
    }, [refresh]),
  );

  const startReplacement = async (group: NonceGroup, action: ReplacementAction) => {
    setDraft({ group, action, state: { kind: 'quoting' } });
    try {
      const url = (await getEndpoint(EVM_CHAIN_ID))?.url ?? null;
      if (!url) throw new Error('No network endpoint is configured for this network.');
      const quote = await prepareEvmReplacement(url, group, action, chain);
      if (mounted.current) setDraft({ group, action, state: { kind: 'ready', quote, url } });
    } catch (e) {
      const d = describeReplacementError(e, symbol);
      if (mounted.current) setDraft({ group, action, state: { kind: 'failed', ...d } });
    }
  };

  const approve = async () => {
    if (!draft || draft.state.kind !== 'ready') return;
    const { quote, url } = draft.state;
    const action = draft.action;
    const fail = (e: unknown) => {
      const d = describeReplacementError(e, symbol);
      if (mounted.current) setDraft((prev) => (prev ? { ...prev, state: { kind: 'failed', ...d } } : prev));
    };
    // Quote pinning, as on the Send screen: the quote is one endpoint's answer.
    let currentUrl: string | null = null;
    try {
      currentUrl = (await getEndpoint(EVM_CHAIN_ID))?.url ?? null;
    } catch {
      currentUrl = null;
    }
    const changed = quoteEndpointChange(url, currentUrl);
    if (changed) {
      fail(new ReplacementRefusedError(changed));
      return;
    }
    // Still pending, nonce unused, fees still above every broadcast for this
    // nonce (re-read from the registry now), quote not used: before any prompt.
    try {
      const reg = await loadPendingRegistry();
      const fresh = groupForHash(nonceGroups(reg.records, chain, from), quote.replacement.replaces) ?? draft.group;
      await checkReplacementBeforeApproval(url, quote, fresh);
    } catch (e) {
      fail(e);
      return;
    }
    // Spending limits: the fee counts, the value does not (already counted).
    const input = replacementSpendingInput({ fee: quote.fee, from: quote.replacement.from });
    let allowed = false;
    try {
      const check = await evaluateBeforeSigning({
        scope: { chain, owner: from },
        spender: input.spender,
        calls: input.calls,
        fee: input.fee,
        url: null,
      });
      allowed = await confirmSpendingCheck(check);
    } catch (e) {
      Alert.alert(tx('Spending limits could not be checked'), `${tx('Nothing was signed.')} ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (!allowed) return;
    const auth = await requireLocalAuth(replacementPromptTitle(action));
    if (!auth.ok) {
      Alert.alert(tx('Not sent'), auth.message);
      return;
    }
    setDraft((prev) => (prev ? { ...prev, state: { kind: 'sending', quote, url } } : prev));
    try {
      const sent = await signWith(EVM_CHAIN_ID, from, (signer) =>
        sendEvmReplacement(url, signer, quote, evmChain.explorerTxBase),
      );
      void recordAcceptedSpend({
        scope: { chain, owner: from },
        spender: input.spender,
        calls: input.calls,
        fee: input.fee,
        ref: sent.txid,
      });
      if (mounted.current) setDraft(null);
      const sentTitle = action === 'speed-up' ? 'Speed-up sent' : 'Cancellation sent';
      const sentText =
        `Replacement ${shortHash(sent.txid)} was accepted by the network endpoint. Activity shows which transaction ` +
        'is included once a block includes one of them.';
      Alert.alert(sentTitle, sentText);
      // The inbox (wallet/inbox.ts) lists the alert once.
      void appInbox().record(replacementSentInboxEvent({ chain, txid: sent.txid, title: sentTitle, text: sentText, nowMs: Date.now() }));
      void refresh();
    } catch (e) {
      fail(e);
    }
  };

  const checkOp = async (record: PendingUserOpRecord) => {
    setUserOps((prev) => prev.map((p) => (p.record.userOpHash === record.userOpHash ? { ...p, checking: true, error: null } : p)));
    try {
      const aa = await getAaConfig(chain);
      if (!aa.bundlerUrl) throw new Error('No bundler is configured for this network, so the status cannot be read.');
      const status = await checkUserOperation(httpTransport(aa.bundlerUrl), record, Date.now(), { placeUsed: () => placeUsedRead(record) });
      if (status.state === 'included') {
        // Activity lists the bundle transaction from now on.
        await forgetUserOperation({ chain, userOpHash: record.userOpHash }).catch(() => undefined);
      }
      if (mounted.current) {
        setUserOps((prev) =>
          prev.map((p) => (p.record.userOpHash === record.userOpHash ? { ...p, status, checking: false } : p)),
        );
      }
    } catch (e) {
      if (mounted.current) {
        setUserOps((prev) =>
          prev.map((p) =>
            p.record.userOpHash === record.userOpHash
              ? { ...p, checking: false, error: e instanceof Error ? e.message : String(e) }
              : p,
          ),
        );
      }
    }
  };

  const sendAgain = async (record: PendingUserOpRecord) => {
    // One more look first: an operation that was included after all must
    // not be sent twice.
    try {
      const aa = await getAaConfig(chain);
      if (aa.bundlerUrl) {
        // Slice p29-G: with the lane read too, an operation whose place was
        // used is never filled in again from here.
        const status = await checkUserOperation(httpTransport(aa.bundlerUrl), record, Date.now(), { placeUsed: () => placeUsedRead(record) });
        if (status.state !== 'unknown' || !status.resendOffered) {
          setUserOps((prev) => prev.map((p) => (p.record.userOpHash === record.userOpHash ? { ...p, status } : p)));
          return;
        }
      }
    } catch {
      Alert.alert(tx('Not opened'), tx('The bundler could not be asked about the operation just now, so it was not sent again. Try again in a moment.'));
      return;
    }
    // Slice p29-H: a dropped operation on a root lane above 0 stays listed,
    // so the Send screen's lane allocation still sees it and offers its place
    // first (./lanes.ts allocateRootLane); "Send again" also pins the new
    // operation to that place (resendPrefill). Any other record is forgotten
    // here, as before.
    const own = recordLaneNonce(record);
    if (own === null || own.key <= 0n || own.key >= BigInt(MAX_WAITING_PER_ACCOUNT)) {
      await forgetUserOperation({ chain, userOpHash: record.userOpHash }).catch(() => undefined);
    }
    onSendAgain?.(record);
  };

  const shownGroups = onlyHash
    ? groups.filter((g) => g.group.txs.some((t) => t.hash === onlyHash.toLowerCase()))
    : groups;
  const shownNotices = onlyHash ? notices.filter((n) => n.hashes.includes(onlyHash.toLowerCase())) : notices;
  // Each notice is listed in the inbox once (wallet/inbox.ts: a notice shown
  // again on the next re-read, or on Activity and the Send success view,
  // finds its entry and writes nothing).
  useEffect(() => {
    const listed = onlyHash ? notices.filter((n) => n.hashes.includes(onlyHash.toLowerCase())) : notices;
    for (const n of listed) {
      void appInbox().record(
        replacementNoticeInboxEvent({
          chain: n.chain,
          from: n.from,
          nonce: n.nonce,
          minedHash: n.minedHash,
          outcome: n.outcome,
          resolvedAt: n.resolvedAt,
          text: resolvedSentence(n),
        }),
      );
    }
  }, [notices, onlyHash]);
  const shownOps = onlyHash ? [] : userOps;
  if (!registry) return null;
  if (!registry.readOnly && shownGroups.length === 0 && shownNotices.length === 0 && shownOps.length === 0) return null;

  const card = [styles.card, { backgroundColor: theme.card, borderColor: theme.border }];
  return (
    <View style={styles.section}>
      {onlyHash ? null : (
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
          <T>Pending on this phone</T>
        </Text>
      )}
      {registry.readOnly && !onlyHash ? (
        <View style={card}>
          <Text style={[styles.text, { color: theme.warningText }]}><T>{PENDING_READ_ONLY_MESSAGE}</T></Text>
          <Button
            title="Reset the pending list"
            variant="secondary"
            onPress={() =>
              Alert.alert(
                tx('Reset the pending list?'),
                tx('This forgets every pending transaction this phone remembers, on every network. Nothing on the network changes; you can no longer speed them up from here.'),
                [
                  { text: tx('Cancel'), style: 'cancel' },
                  { text: tx('Reset'), style: 'destructive', onPress: () => void resetPendingRegistry().then(refresh) },
                ],
              )
            }
          />
        </View>
      ) : null}
      {shownGroups.map(({ group, status }) => {
        const editing = draft && draft.group.nonce === group.nonce ? draft : null;
        const latestIsCancel = group.latest.action === 'cancel';
        return (
          <View key={`${group.chain}:${group.nonce}`} style={card}>
            <Text
              accessibilityLabel={withShortAddresses(pendingGroupSentence(group, { nativeSymbol: symbol, nowMs, tokens: lineTokens }))}
              style={[styles.text, { color: theme.text }]}
            >
              {pendingGroupSentence(group, { nativeSymbol: symbol, nowMs, tokens: lineTokens })}
            </Text>
            <Text style={[styles.muted, { color: theme.textMuted }]}>
              {t('pending.newestVersion', { hash: shortHash(group.latest.hash) })}
              {latestIsCancel ? tx(' (a cancellation)') : ''}: {feeLine(BigInt(group.latest.maxFeePerGas), BigInt(group.latest.maxPriorityFeePerGas))}.
            </Text>
            {replacementWaitingSentence(group) && status?.state !== 'mined' ? (
              <Text style={[styles.text, { color: theme.text }]}>{replacementWaitingSentence(group)}</Text>
            ) : null}
            {status === null ? (
              <Text style={[styles.muted, { color: theme.textMuted }]}><T>Checking with the network endpoint…</T></Text>
            ) : status.state === 'mined' ? (
              <Text style={[styles.muted, { color: theme.textMuted }]}>{minedNotRecordedSentence(status)}</Text>
            ) : status.state === 'pending' ? (
              <Text style={[styles.muted, { color: theme.textMuted }]}>{poolSentence(status, group)}</Text>
            ) : status.state === 'nonce-used' ? (
              <>
                <Text style={[styles.text, { color: theme.warningText }]}>
                  {t('pending.nonceUsed', { nonce: group.nonce })}
                </Text>
                <Button
                  title="Remove from this list"
                  variant="secondary"
                  onPress={() => void settleNonce(group, null).then(refresh, refresh)}
                />
              </>
            ) : status.state === 'error' ? (
              <>
                <Text style={[styles.muted, { color: theme.textMuted }]}>
                  <T>Its status could not be read right now. Pull down to refresh.</T>
                </Text>
                <TechnicalDetail text={status.message} />
              </>
            ) : null}
            {status?.state === 'pending' && !editing ? (
              <View style={styles.actions}>
                <Button
                  title={latestIsCancel ? 'Speed up the cancellation' : 'Speed up'}
                  variant="secondary"
                  accessibilityHint="Prices the same transaction again with higher fees; nothing is signed until you approve"
                  onPress={() =>
                    coldReplace
                      ? navigation.navigate('ColdSign', { replace: { hash: group.latest.hash, action: 'speed-up' } })
                      : void startReplacement(group, 'speed-up')
                  }
                />
                {latestIsCancel ? null : (
                  <Button
                    title="Cancel"
                    variant="secondary"
                    accessibilityLabel="Cancel this transaction"
                    accessibilityHint="Prices a zero-value transfer to yourself with the same nonce; nothing is signed until you approve"
                    onPress={() =>
                    coldReplace
                      ? navigation.navigate('ColdSign', { replace: { hash: group.latest.hash, action: 'cancel' } })
                      : void startReplacement(group, 'cancel')
                  }
                  />
                )}
              </View>
            ) : null}
            {editing ? <ReplacementConfirm draft={editing} from={from} onApprove={() => void approve()} onBack={() => setDraft(null)} /> : null}
          </View>
        );
      })}
      {shownNotices.map((n) => (
        <View key={`resolved:${n.nonce}:${n.minedHash}`} style={card}>
          <Text style={[styles.text, { color: theme.text }]}>{resolvedSentence(n)}</Text>
          <Button
            title="Dismiss"
            variant="secondary"
            onPress={() => void dismissResolvedNotice(n).then(refresh, refresh)}
          />
        </View>
      ))}
      {shownOps.map(({ record, status, checking, error }) => (
        <View key={record.userOpHash} style={card}>
          {/* The title can carry a full recipient address (a multisig's, for
              one); it is spoken short (pass p20d finding 7). */}
          <Text accessibilityLabel={withShortAddresses(userOpCardTitle(record))} style={[styles.text, { color: theme.text }]}>
            {userOpCardTitle(record)}
          </Text>
          {userOpShowsNoReplacementSentence(status) ? (
            <Text style={[styles.muted, { color: theme.textMuted }]}>{SMART_ACCOUNT_NO_REPLACEMENT_SENTENCE}</Text>
          ) : null}
          {/* Pass p28-emu2: only when the gas limits came from the estimate checked before approval. */}
          {record.gasEstimate === 'pre-checked' ? (
            <Text style={[styles.muted, { color: theme.textMuted }]}>{aaGasStandInSentence()}</Text>
          ) : null}
          {status ? <Text style={[styles.text, { color: theme.text }]}>{userOpStatusSentence(status, record)}</Text> : null}
          <TechnicalDetail text={error} />
          <View style={styles.actions}>
            {checking ? (
              <ActivityIndicator color={theme.accent} accessibilityLabel={tx('Checking the operation\'s status')} />
            ) : (
              <Button title="Check status" variant="secondary" onPress={() => void checkOp(record)} />
            )}
            {status?.state === 'unknown' && status.resendOffered && userOpCanBeSentAgain(record) && onSendAgain ? (
              <Button title="Send again" variant="secondary" onPress={() => void sendAgain(record)} />
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * The Solana token transfers this wallet broadcast (phase 25 item 0b;
 * wallet/pending-transactions.ts PendingSolanaRecord), for the network that
 * serves the Solana slot now. Re-read on focus and every PENDING_POLL_MS
 * with one getSignatureStatuses request; a transfer a block included is
 * removed from the list and shown once more as "Included …". No Speed up or
 * Cancel: Solana has no account nonce to replace a transaction under
 * (SOLANA_NO_REPLACEMENT_SENTENCE). A transfer the endpoint has not known
 * for ten minutes reads "most likely dropped" and can be removed from the
 * list; nothing is ever resent from here.
 *
 * Shown on the Solana token send's success view and, after a send whose
 * outcome is unknown, on its form (`onlySignature`); Activity's Solana slot
 * mounts it without `onlySignature`.
 */
export function SolanaPendingTransactionsSection({
  owner,
  onlySignature,
}: {
  /** The active account's Solana address (the sender). */
  owner: string;
  /** Show only this transfer (the send screen). */
  onlySignature?: string | null;
}) {
  useI18n();
  const theme = useTheme();
  const [view, setView] = useState<SolanaPendingView | null>(null);
  // The focused refresher's re-read, for "Remove from this list".
  const refreshNow = useRef<(() => void) | null>(null);
  useFocusEffect(
    useCallback(() => {
      // One refresher per focus; its draws stop when the screen loses focus
      // or unmounts (`active`), so a late answer never draws on a gone view.
      let active = true;
      const refresher = createSolanaPendingRefresher({
        sender: owner,
        reader: async () => {
          const ep = await getEndpoint(SOLANA_SLOT_CHAIN_ID);
          if (!ep || !ep.url) return null;
          return { chain: ep.network.chainId, reader: solanaClient(ep.url) };
        },
        apply: (next) => {
          if (active) setView(next);
        },
      });
      refreshNow.current = () => void refresher.refresh();
      void refresher.refresh();
      const timer = setInterval(() => void refresher.refresh(), PENDING_POLL_MS);
      return () => {
        active = false;
        refreshNow.current = null;
        clearInterval(timer);
      };
    }, [owner]),
  );
  if (!view) return null;
  const all: { record: PendingSolanaRecord; status: SolanaTransferStatus | null }[] = [
    ...view.transfers.map((record) => ({ record, status: view.statuses[record.signature] ?? null })),
    ...view.settled
      .filter((r) => !view.transfers.some((t) => t.signature === r.signature))
      .map((record) => ({ record, status: view.statuses[record.signature] ?? null })),
  ];
  const shown = onlySignature ? all.filter((x) => x.record.signature === onlySignature) : all;
  if (shown.length === 0 && !(view.registry.readOnly && !onlySignature)) return null;
  const card = [styles.card, { backgroundColor: theme.card, borderColor: theme.border }];
  return (
    <View style={styles.section}>
      {onlySignature ? null : (
        <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>
          <T>Pending on this phone</T>
        </Text>
      )}
      {view.registry.readOnly && !onlySignature ? (
        <View style={card}>
          <Text style={[styles.text, { color: theme.warningText }]}><T>{PENDING_READ_ONLY_MESSAGE}</T></Text>
        </View>
      ) : null}
      {shown.map(({ record, status }) => (
        <View key={record.signature} style={card}>
          <Text style={[styles.text, { color: theme.text }]}>{solanaCardTitle(record, view.nowMs)}</Text>
          {solanaShowsNoReplacementSentence(status) ? (
            <Text style={[styles.muted, { color: theme.textMuted }]}><T>{SOLANA_NO_REPLACEMENT_SENTENCE}</T></Text>
          ) : null}
          {status === null ? (
            <Text style={[styles.muted, { color: theme.textMuted }]}><T>Checking with the network endpoint…</T></Text>
          ) : (
            <Text style={[styles.text, { color: theme.text }]}>{solanaStatusSentence(status)}</Text>
          )}
          {status?.state === 'not-seen' && status.dropped ? (
            <View style={styles.actions}>
              <Button
                title="Remove from this list"
                variant="secondary"
                onPress={() => {
                  const again = () => refreshNow.current?.();
                  void forgetSolanaTransfer({ chain: record.chain, signature: record.signature }).then(again, again);
                }}
              />
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}

function ReplacementConfirm({
  draft,
  from,
  onApprove,
  onBack,
}: {
  draft: ReplacementDraft;
  from: string;
  onApprove: () => void;
  onBack: () => void;
}) {
  const theme = useTheme();
  const { evmChain } = usePrefs();
  const symbol = evmChain.displaySymbol;
  const s = draft.state;
  if (s.kind === 'quoting') {
    return <ActivityIndicator color={theme.accent} accessibilityLabel={tx('Pricing the replacement')} />;
  }
  if (s.kind === 'failed') {
    return (
      <View style={styles.confirm}>
        <Text accessibilityLiveRegion="polite" style={[styles.text, { color: theme.danger }]}>
          {s.title}
        </Text>
        <Text style={[styles.text, { color: theme.text }]}>{s.detail}</Text>
        <TechnicalDetail text={s.technical} />
        <Button title="Back" variant="secondary" onPress={onBack} />
      </View>
    );
  }
  const q = s.quote;
  const r = q.replacement;
  const cancel = r.recordedAction === 'cancel';
  const fmt = (wei: bigint) => formatUnits(wei, 18, 18);
  return (
    <View style={styles.confirm}>
      <Text accessibilityRole="header" style={[styles.heading, { color: theme.text }]}>{draft.action === 'speed-up' ? tx('Speed up') : tx('Cancel the transaction')}</Text>
      <Text style={[styles.muted, { color: theme.textMuted }]}>{cancel ? localize(CANCEL_EXPLAINER) : localize(SPEED_UP_EXPLAINER)}</Text>
      <Text style={[styles.text, { color: theme.text }]}>
        {t('pending.replace.replaces', { hash: shortHash(r.replaces), nonce: q.nonce.toString() })}
      </Text>
      <Text style={[styles.text, { color: theme.text }]}>
        {cancel ? t('pending.replace.sendsZero', { symbol, to: q.to }) : t('pending.replace.sends', { amount: fmt(q.amount), symbol, to: q.to })}
        {q.data && q.data.length > 0 ? t('pending.replace.calldata', { count: q.data.length }) : ''}{t('pending.replace.gasLimit', { limit: q.gasLimit.toString() })}
      </Text>
      <Text style={[styles.text, { color: theme.text }]}>
        {t('pending.replace.newFees', { fees: feeLine(q.maxFeePerGas, q.maxPriorityFeePerGas), was: feeLine(r.pooled.maxFeePerGas, r.pooled.maxPriorityFeePerGas), minimum: feeLine(r.fees.minimum.maxFeePerGas, r.fees.minimum.maxPriorityFeePerGas) })}
      </Text>
      <Text style={[styles.text, { color: theme.text }]}>
        {t('pending.replace.fee', { fee: fmt(q.fee), symbol })}
        {q.opStack ? tx(' (including the layer 1 data fee)') : ''}{t('pending.replace.total', { total: fmt(q.total), symbol })}
      </Text>
      {cancel ? (
        <Text style={[styles.text, { color: theme.text }]}>{cancelRiskLine(from)}</Text>
      ) : (
        <RiskWarnings url={s.url} wallet={from} to={q.to} data={q.data} transfersSubmittedByOthers={false} />
      )}
      {q.simulation.ok ? (
        <Text style={[styles.text, { color: theme.success }]}><T>Pre-flight simulation passed (eth_call).</T></Text>
      ) : (
        <Text style={[styles.text, { color: theme.danger }]}>
          {t('pending.replace.simFailed', { reason: q.simulation.reason })}
        </Text>
      )}
      <Text style={[styles.muted, { color: theme.textMuted }]}><T>{REPLACEMENT_SPENDING_NOTE}</T></Text>
      {s.kind === 'sending' ? (
        <ActivityIndicator color={theme.accent} accessibilityLabel={tx('Sending the replacement')} />
      ) : (
        <View style={styles.actions}>
          <Button
            title={draft.action === 'speed-up' ? 'Approve speed-up' : 'Approve cancellation'}
            disabled={!q.simulation.ok}
            onPress={onApprove}
          />
          <Button title="Back" variant="secondary" onPress={onBack} />
        </View>
      )}
    </View>
  );
}

/**
 * The Send screen's "Send again" pre-fill for a dropped smart-account
 * operation. Slice p29-H: with the record's own nonce, when it stores one
 * (`resendOf`), so the new operation is pinned to the dropped one's place.
 */
export function resendPrefill(record: PendingUserOpRecord): {
  recipient: string;
  amountText: string;
  lines: string[];
  tokenId: string | null;
  resendOf: SendRequestPrefill['resendOf'] | null;
} | null {
  if (!record.resend) return null;
  const own = recordLaneNonce(record);
  return {
    recipient: record.resend.recipient,
    amountText: formatUnits(BigInt(record.resend.amount), record.resend.decimals, record.resend.decimals),
    lines: [USEROP_RESEND_LINE],
    tokenId: record.resend.tokenId,
    resendOf:
      own !== null && typeof record.nonceKey === 'string' && typeof record.nonce === 'string'
        ? { chain: record.chain, owner: record.owner, sender: record.sender, nonceKey: record.nonceKey, nonce: record.nonce, userOpHash: record.userOpHash }
        : null,
  };
}

const styles = StyleSheet.create({
  section: { gap: 10, marginBottom: 12 },
  heading: { fontSize: typeScale.headline.fontSize, fontWeight: typeScale.headline.fontWeight },
  card: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  text: { fontSize: typeScale.callout.fontSize, lineHeight: 20 },
  muted: { fontSize: typeScale.footnote.fontSize, lineHeight: 18 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  confirm: { gap: 8, marginTop: 4 },
});

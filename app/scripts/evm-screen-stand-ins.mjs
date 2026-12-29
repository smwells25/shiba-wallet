// A helper for the tables of flow-trace.mjs (not a suite): the stand-ins that
// the Staking and Lend screens' tables (staking-trace.mjs, lend-trace.mjs)
// share, because the two screens load the same modules for the same things.
//
// What is here is only what is the same in both tables:
//
//   - The theme and the shared confirm stylesheet, whose every value is its
//     own name, and the network profiles the wallet's preferences give.
//   - The stand-ins of the views' pieces that the screens draw but whose
//     insides the trace does not follow (React Native's elements, the shared
//     components, the previews, the risk card, the spending-limit notice, the
//     note field, the pre-prompt check's note, the screen container and the
//     text field): each is an element drawn by its name with the props the
//     screen hands it. The pre-prompt guard records `guard.run` and each stage
//     a handler reports (['call', 'step', [stage]]); the spending-limit check
//     and the "approved" stage are recorded calls.
//   - The wallet's and the preferences' contexts, the signature the wallet
//     gives (recorded as ['call', 'signWith', [chain id, expected address]]),
//     and the step that changes either context (env.changeWallet).
//   - `drawnOf`, the digest of what a view draws, and `withDrawn`, which adds
//     that digest to a table's trace after every view.
//
// Everything that answers from a screen's own world (the network, the wallet's
// modules for sending and for the smart account, the screen's own engine
// module, the string table) stays in the screen's table.

import { shown, textOf } from './flow-trace.mjs';
import { APP_ROOT } from './source-query.mjs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const appModule = (rel) => import(pathToFileURL(join(APP_ROOT, rel)).href);
const BALANCES = await appModule('src/wallet/balances.ts');
const EVM_CHAINS = await appModule('src/config/evm-chain.ts');
const A11Y = await appModule('src/a11y.ts');
const SOURCE_PHRASE = await appModule('src/wallet/source-phrase.ts');
const ROW_DETAIL_ITEM = await appModule('src/ui/row-detail-item.ts');

/** The theme: every colour is its own name. */
export const THEME = new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? `theme.${key}` : undefined) });
/** The shared confirm stylesheet: every style is its own name. */
export const STYLES = new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? `styles.${key}` : undefined) });

/** The network profile the wallet's preferences give for `caip2` (the app's own profiles); `who` names the table in an error. */
export function profileOf(caip2, who) {
  const p = EVM_CHAINS.evmProfileByCaip2(caip2);
  if (!p) throw new Error(`${who}: no network profile for ${caip2}`);
  return Object.freeze({ caip2: p.caip2, chainIdDecimal: p.chainIdDecimal, displaySymbol: p.displaySymbol, label: p.label, testnet: p.testnet, explorerTxBase: p.explorerTxBase });
}

/**
 * The stand-ins of the views' pieces, for one world (`kit` is that world's
 * standInKit): React and React Native, the shared components, the previews and
 * cards, the note field, the pre-prompt guard and its note, the screen
 * container, the text field and their looks.
 */
export function viewStandIns(env, kit) {
  const { push, sync, async_ } = kit;
  const tag = (name) => name;
  const fieldLabel = (id, text) => ({ id, text, label: { nativeID: `label-${id}` }, input: { accessibilityLabelledBy: `label-${id}` } });
  return {
    react: env.React.react,
    'react/jsx-runtime': env.React.jsxRuntime,
    'react-native': {
      ActivityIndicator: tag('ActivityIndicator'),
      Alert: { alert: sync('Alert.alert') },
      Linking: { openURL: async_('Linking.openURL') },
      Switch: tag('Switch'),
      Text: tag('Text'),
      View: tag('View'),
    },
    'src/a11y.ts': { spokenShortAddress: A11Y.spokenShortAddress },
    'src/components.tsx': {
      Button: tag('Button'),
      ImportedKeyNotice: tag('ImportedKeyNotice'),
      TestNetworksOnlyCard: tag('TestNetworksOnlyCard'),
      WarningBox: tag('WarningBox'),
      screenStyle: () => ({ flex: 1 }),
      switchColors: () => ({}),
      useFieldLabels: () => fieldLabel,
    },
    'src/components/BalanceChangePreview.tsx': { BalanceChangePreview: tag('BalanceChangePreview') },
    'src/components/RiskWarnings.tsx': { RiskWarnings: tag('RiskWarnings') },
    'src/components/SpendingPolicyViews.tsx': {
      SpendingPolicyNotice: tag('SpendingPolicyNotice'),
      spendingGateForQuote: async_('spendingGateForQuote', () => true),
    },
    'src/components/AaDepositNote.tsx': { AaDepositNote: tag('AaDepositNote') },
    'src/components/TransactionNoteField.tsx': {
      NOTE_VIEW_SCROLL_PROPS: { keyboardShouldPersistTaps: 'handled' },
      TransactionNoteField: tag('TransactionNoteField'),
      dismissKeyboardThenClose: (close) => {
        push(['call', 'dismissKeyboardThenClose', []]);
        close();
      },
    },
    'src/components/PrePromptCheckNote.tsx': {
      GasStandInNote: tag('GasStandInNote'),
      PrePromptCheckNote: tag('PrePromptCheckNote'),
      usePrePromptGuard: () => ({
        guard: {
          run: (guardedTask) => {
            push(['call', 'guard.run', []]);
            return guardedTask((stageName) => push(['call', 'step', [stageName]]));
          },
        },
        stage: 'idle',
      }),
    },
    'src/wallet/pre-prompt-guard.ts': { afterDeviceApproval: async_('afterDeviceApproval') },
    'src/wallet/balances.ts': { formatUnits: BALANCES.formatUnits, parseUnits: BALANCES.parseUnits },
    'src/ui/confirm-styles.ts': { confirmStyles: STYLES, confirmContent: { __tag: 'confirmContent' } },
    'src/ui/Screen.tsx': { Screen: tag('Screen') },
    'src/ui/TextField.tsx': { TextField: tag('TextField') },
    'src/ui/text-field-looks.ts': { confirmFieldLook: { __tag: 'confirmFieldLook' } },
    ...confirmLayoutStandIns(),
  };
}

/**
 * The pieces of the one confirm layout, as the confirms of Staking, Lend, the
 * Bridge and the wallet handle use them. The three pieces are elements drawn
 * by name with the props a screen hands them (the summary sentence; the items
 * folded under "Details", as data; the fee or total in base units with its
 * decimals and symbol), so a trace holds what each confirm hands them and
 * neither the disclosure nor a shortened figure needs a press. The phrase
 * for the paying account and the folded form of a confirm row are the app's
 * own pure functions, unrecorded. A look is its own name.
 */
function confirmLayoutStandIns() {
  const tag = (name) => name;
  return {
    'src/ui/ConfirmSummary.tsx': { ConfirmSummary: tag('ConfirmSummary') },
    'src/ui/ConfirmDetails.tsx': { ConfirmDetails: tag('ConfirmDetails') },
    'src/ui/FeeTotalRow.tsx': { FeeTotalRow: tag('FeeTotalRow') },
    'src/ui/detail-row-looks.ts': { detailRowLooks: new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? { __tag: `detailRowLooks.${key}` } : undefined) }) },
    'src/ui/row-detail-item.ts': { rowDetailItem: ROW_DETAIL_ITEM.rowDetailItem },
    'src/wallet/source-phrase.ts': { sourcePhrase: SOURCE_PHRASE.sourcePhrase, smartAccountSource: SOURCE_PHRASE.smartAccountSource },
  };
}

/**
 * The wallet's and the preferences' contexts, for one world: `wallet` is the
 * context's first value (its accounts and active account), to which the
 * wallet's signature is added (it records the chain id and the expected
 * address, fails when the world says so, then hands `signer` to the use);
 * `chain` is the active network the preferences start on. Sets
 * env.changeWallet: a new value of the wallet's context, as its provider would
 * give one, so the screen renders again; `changes.prefs`, when given, is laid
 * over the preferences instead (`prefs.chain` names the new active network by
 * its id), as a change made in Settings would give a new value of that
 * context.
 */
export function contextStandIns(env, kit, { wallet: first, chain, signer, who }) {
  const { push, failure } = kit;
  let wallet = first;
  wallet.signWith = async (chainId, expect, fn) => {
    push(['call', 'signWith', [shown(chainId), shown(expect)]]);
    const err = failure('signWith');
    if (err) throw err;
    return fn(signer);
  };
  let prefs = { evmChain: profileOf(chain, who), hideAmounts: false };
  env.changeWallet = (changes) => {
    push(['wallet', shown(changes)]);
    const { prefs: prefChanges, ...walletChanges } = changes;
    if (prefChanges) {
      const { chain: next, ...rest } = prefChanges;
      prefs = { ...prefs, ...(next ? { evmChain: profileOf(next, who) } : {}), ...rest };
    }
    if (Object.keys(walletChanges).length > 0) wallet = { ...wallet, ...walletChanges };
    env.requestRender();
  };
  // A context's value is the same object from render to render, as the
  // providers keep it (a new object per render would re-run every effect
  // that depends on it).
  return {
    'src/wallet/WalletContext.tsx': { useWallet: () => wallet },
    'src/wallet/PrefsContext.tsx': { usePrefs: () => prefs },
  };
}

/** Props left out of a drawn element: how it looks, not what it is given. */
const LOOK_PROPS = new Set(['style', 'theme', 'look', 'placeholderTextColor', 'children']);

/**
 * What a view draws, as plain data: one entry per element, depth first, with
 * its type, its key when it has one, every prop but the looks above (shown as
 * flow-trace's `shown` shows a value), and the text of a Text, a T or a
 * WarningBox.
 */
export function drawnOf(els) {
  return els.map((e) => {
    const props = Object.fromEntries(Object.keys(e.props ?? {}).filter((k) => !LOOK_PROPS.has(k)).sort().map((k) => [k, shown(e.props[k])]));
    const entry = [String(e.type)];
    if (e.key !== undefined && e.key !== null) entry.push({ key: e.key });
    if (Object.keys(props).length > 0) entry.push(props);
    if (['Text', 'T', 'WarningBox'].includes(e.type)) entry.push(textOf(e));
    return entry;
  });
}

/**
 * Runs one scenario of a table's flow trace (`flow`, from flowTrace) with,
 * right after each ['view', …] event, a ['drawn', drawnOf(view)] event that
 * holds what the view draws. `overlay` gives texts by path in place of the
 * screen's files.
 */
export async function runWithDrawn(flow, scenario, { overlay = null, onView = null } = {}) {
  const drawn = [];
  const trace = await flow.runScenario(scenario, {
    overlay,
    onView: (els) => {
      drawn.push(drawnOf(els));
      if (onView) onView(els);
    },
  });
  const out = [];
  let k = 0;
  for (const e of trace) {
    out.push(e);
    if (e[0] === 'view') out.push(['drawn', drawn[k++]]);
  }
  return out;
}

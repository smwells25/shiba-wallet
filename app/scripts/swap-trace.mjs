// A helper for check-swap-flow.mjs (not a suite): the Swap screen run under
// Node, its handlers pressed as a person would press them, and everything it
// does recorded as a trace.
//
// Node cannot render a React Native screen, so this helper runs the screen's
// own code with everything around it replaced:
//
//   - The screen's files are compiled from source with the app's TypeScript:
//     src/screens/SwapScreen.tsx and every file under src/screens/swap/. Every
//     other module the screen loads is a stand-in, chosen by the module's
//     resolved path (so the same stand-in serves the screen and any file split
//     out of it). An import this helper has no stand-in for is refused when
//     the files are loaded, never guessed.
//   - React is a small stand-in of its own: useState, useRef, useEffect,
//     useCallback and useMemo with React's rules for the parts a screen can
//     observe (state kept per hook in call order, a state set during a render
//     renders the component again before anything else, a set outside a
//     render asks for one render later, effects run after the render when
//     their dependencies changed, the old cleanup first). Renders happen on a
//     macrotask, after every promise already settled has run, which is where
//     React Native's scheduler puts the render of a set made after an await.
//     A component of the screen's files met in the tree is called, as React
//     would, with hooks of its own.
//   - Every `const [x, setX] = useState(...)` of the screen's files is named
//     by its state variable, so each set is recorded as ['set', 'x', value].
//   - The stand-ins of the wallet, the network, the device prompt, the
//     signature, the alerts and the clock record each call with its arguments
//     (['call', name, args]) and answer from the scenario's world: a list of
//     answers per function, consumed in order, or a failure per call.
//
// A scenario mounts the screen and then does what a person does: types into a
// field, presses a button by its title, turns a switch. A step may also change
// the world (what the stand-ins answer from then on) or the wallet's context
// (['wallet', changes] in the trace: a new context value, so the screen
// renders again, as React renders a context's consumers when its provider
// gives a new value). After each step the trace gets
// ['view', { headers, buttons, renders }]: the headers and the buttons (with
// their disabled state) of the view the person lands on, and how many renders
// the step took.
//
// What the trace cannot show: pixels, the native side, React's own timing
// beyond the rules above, and the stand-ins' modules themselves (each is
// checked by its own suite).

import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { APP_ROOT } from './source-query.mjs';

const appRequire = createRequire(join(APP_ROOT, 'package.json'));
const appModule = (rel) => import(pathToFileURL(join(APP_ROOT, rel)).href);
const I18N = await appModule('src/i18n/index.ts');
const TOKENS = await appModule('src/theme-tokens.ts');
const SEND = await appModule('src/wallet/send.ts');
const SWAP = await appModule('src/wallet/swap.ts');
const BALANCES = await appModule('src/wallet/balances.ts');
const CORE = await import(pathToFileURL(appRequire.resolve('@shiba-wallet/core')).href);

/** The screen's own files: compiled from source; every other module is a stand-in. */
export const SCREEN_FILE = 'src/screens/SwapScreen.tsx';
export const SCREEN_FOLDER = 'src/screens/swap/';
const isScreenFile = (rel) => rel === SCREEN_FILE || rel.startsWith(SCREEN_FOLDER);

// ---------------------------------------------------------------------------
// Values as the trace shows them
// ---------------------------------------------------------------------------

/** A value as plain data: a bigint as "<n>n", a function as "ƒ", a tagged stand-in object as "#<tag>", an error by its message. */
export function shown(v, depth = 0) {
  if (v === undefined) return '‹undefined›';
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'bigint') return `${v}n`;
  if (typeof v === 'function') return 'ƒ';
  if (v instanceof Error) return { error: v.message };
  if (depth > 5) return '…';
  if (Array.isArray(v)) return v.map((x) => shown(x, depth + 1));
  if (typeof v === 'object') {
    if (typeof v.__tag === 'string') return `#${v.__tag}`;
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, shown(v[k], depth + 1)]));
  }
  return String(v);
}

// ---------------------------------------------------------------------------
// The React stand-in
// ---------------------------------------------------------------------------

const FRAGMENT = Symbol.for('swap-trace.fragment');

function createReact(env) {
  let current = null;
  const hookOf = (init) => {
    const inst = current;
    if (!inst) throw new Error('a hook was called outside a render');
    const i = inst.cursor;
    inst.cursor += 1;
    if (!(i in inst.hooks)) inst.hooks[i] = init();
    return inst.hooks[i];
  };
  const depsChanged = (a, b) => a === undefined || b === undefined || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));
  const react = {
    Fragment: FRAGMENT,
    useState(initial) {
      const inst = current;
      const slot = hookOf(() => ({ value: typeof initial === 'function' ? initial() : initial }));
      if (!slot.set) {
        slot.set = (next) => {
          slot.value = typeof next === 'function' ? next(slot.value) : next;
          env.stateChanged(inst);
        };
        slot.set.__slot = slot;
      }
      return [slot.value, slot.set];
    },
    useRef(initial) {
      return hookOf(() => ({ current: initial }));
    },
    useEffect(fn, deps) {
      const inst = current;
      const slot = hookOf(() => ({ deps: undefined, cleanup: undefined, ran: false }));
      if (!slot.ran || deps === undefined || depsChanged(slot.deps, deps)) inst.pendingEffects.push(() => {
        if (typeof slot.cleanup === 'function') slot.cleanup();
        slot.cleanup = fn();
        slot.deps = deps;
        slot.ran = true;
      });
    },
    useCallback(fn, deps) {
      const slot = hookOf(() => ({ deps: undefined, value: undefined, ran: false }));
      if (!slot.ran || depsChanged(slot.deps, deps)) Object.assign(slot, { deps, value: fn, ran: true });
      return slot.value;
    },
    useMemo(make, deps) {
      const slot = hookOf(() => ({ deps: undefined, value: undefined, ran: false }));
      if (!slot.ran || depsChanged(slot.deps, deps)) Object.assign(slot, { deps, value: make(), ran: true });
      return slot.value;
    },
  };
  react.default = react;
  const jsxRuntime = {
    Fragment: FRAGMENT,
    jsx: (type, props, key) => ({ type, props: props ?? {}, key }),
    jsxs: (type, props, key) => ({ type, props: props ?? {}, key }),
  };
  /** Renders one instance's function: again at once while it sets its own state during the render. */
  function renderInstance(inst, fn, props) {
    for (let round = 0; ; round += 1) {
      if (round > 50) throw new Error('a component set its state during every render (more than 50 in a row)');
      inst.cursor = 0;
      inst.pendingEffects = [];
      inst.renderAgain = false;
      const previous = current;
      current = inst;
      let out;
      try {
        out = fn(props);
      } finally {
        current = previous;
      }
      if (!inst.renderAgain) return out;
    }
  }
  return { react, jsxRuntime, renderInstance, isRendering: (inst) => current === inst };
}

// ---------------------------------------------------------------------------
// Loading the screen's files
// ---------------------------------------------------------------------------

/** The file a relative specifier names from `rel`, or null. */
function resolveRel(rel, spec, exists) {
  const base = posix.normalize(posix.join(posix.dirname(rel), spec));
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) if (exists(c)) return c;
  return null;
}

/**
 * The text of a screen file with each `const [x, setX] = useState(...)` named
 * for the trace: the initializer becomes `__traceNamed("x", useState(...))`.
 */
export function namedStateText(rel, text) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  const visit = (n) => {
    if (ts.isVariableDeclaration(n) && ts.isArrayBindingPattern(n.name) && n.initializer && ts.isCallExpression(n.initializer)) {
      const callee = n.initializer.expression;
      const isUseState = (ts.isIdentifier(callee) && callee.text === 'useState') || (ts.isPropertyAccessExpression(callee) && callee.name.text === 'useState');
      const [first, second] = n.name.elements;
      if (isUseState && first && second && !ts.isOmittedExpression(first) && !ts.isOmittedExpression(second) && ts.isIdentifier(first.name)) {
        edits.push([n.initializer.getStart(sf), n.initializer.getEnd(), first.name.text]);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  let out = text;
  for (const [start, end, name] of edits.sort((a, b) => b[0] - a[0])) {
    out = `${out.slice(0, start)}__traceNamed(${JSON.stringify(name)}, ${out.slice(start, end)})${out.slice(end)}`;
  }
  return out;
}

/** The value imports of a file: [{ module, names: [imported name], default, namespace }]. */
function valueImportsOf(rel, text) {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.ES2022, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteralLike(st.moduleSpecifier)) continue;
    const clause = st.importClause;
    if (clause?.isTypeOnly) continue;
    const entry = { spec: st.moduleSpecifier.text, names: [], default: false, namespace: false };
    if (clause?.name) entry.default = true;
    const nb = clause?.namedBindings;
    if (nb && ts.isNamespaceImport(nb)) entry.namespace = true;
    if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) if (!el.isTypeOnly) entry.names.push((el.propertyName ?? el.name).text);
    out.push(entry);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The stand-ins
// ---------------------------------------------------------------------------

const OWNER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const SMART = '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359';
const ZEROX = '0xDef1C0ded9bec7F1a1670819833240f027b25EfF';
const OTHER_ZEROX = '0x0000000000001fF3684f28c67538d4D072C22734';
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const CAIP2 = 'eip155:11155111';
const NODE_URL = 'https://node.example/rpc';
export const WORLD_CONSTANTS = Object.freeze({ OWNER, SMART, ZEROX, OTHER_ZEROX, USDC, CAIP2, NODE_URL });

const TOKEN = Object.freeze({ assetId: { chainId: CAIP2, namespace: 'erc20', reference: USDC }, symbol: 'USDC', decimals: 6, name: 'USD Coin' });
const EVM_CHAIN = Object.freeze({
  caip2: CAIP2, chainIdDecimal: '11155111', displaySymbol: 'ETH', label: 'Ethereum Sepolia', testnet: true, explorerTxBase: 'https://explorer.example/tx/',
});

/** The theme: every colour is its own name. */
const THEME = new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? `theme.${key}` : undefined) });

/**
 * A run's world: the trace, the answers of the stand-ins and their counters.
 * `world.returns[name]` is a list of answers consumed one per call (an
 * answer that is a function is called with the arguments); `world.fails[name]`
 * a list of booleans or messages consumed one per call (truthy: the call
 * fails with that message, or "<name> failed"). `world.url` is the URL of the
 * wallet's Ethereum endpoint and `world.network` the CAIP-2 id of the network
 * that endpoint serves (the active network when absent); a step may change
 * either, as a Settings change made elsewhere would.
 */
function createWorld(scenarioWorld) {
  const world = {
    trace: [],
    returns: {},
    fails: {},
    count: 0,
    url: NODE_URL,
    aa: false,
    ...structuredClone(scenarioWorld ?? {}),
  };
  return world;
}

function makeStandIns(world, env) {
  const push = (e) => world.trace.push(e);
  const answer = (name, fallback, args) => {
    const list = world.returns[name];
    if (Array.isArray(list) && list.length > 0) {
      const a = list.shift();
      return typeof a === 'function' ? a(...args) : a;
    }
    return fallback(...args);
  };
  const failure = (name) => {
    const list = world.fails[name];
    if (Array.isArray(list) && list.length > 0) {
      const f = list.shift();
      if (f) return new Error(typeof f === 'string' ? f : `${name} failed`);
    }
    return null;
  };
  /** A recorded synchronous stand-in. */
  const sync = (name, fallback = () => undefined) => (...args) => {
    push(['call', name, args.map((a) => shown(a))]);
    const err = failure(name);
    if (err) throw err;
    return answer(name, fallback, args);
  };
  /** A recorded asynchronous stand-in (the answer may itself be a promise). */
  const async_ = (name, fallback = () => undefined) => async (...args) => {
    push(['call', name, args.map((a) => shown(a))]);
    const err = failure(name);
    if (err) throw err;
    return answer(name, fallback, args);
  };
  const next = (prefix) => `${prefix}${(world.count += 1)}`;
  const evmQuote = (kind) => ({
    __tag: next(kind),
    to: kind === 'approve' ? USDC : ZEROX,
    amount: 0n,
    data: '0xdata',
    fee: 21n,
    maxFeePerGas: 3n,
    gasLimit: 7n,
    total: 28n,
    simulation: { ok: true },
  });
  const signer = { __tag: 'signer', address: OWNER };
  const bundle = () => ({ __tag: 'bundle', accountType: 'kernel-v3.3', bundler: { __tag: 'bundler' } });
  const endpoint = () => ({ url: world.url, network: { chainId: world.network ?? CAIP2 } });

  let wallet = {
    accounts: [{ chainId: SEND.EVM_CHAIN_ID, address: OWNER }],
    activeAccount: { index: 0, name: 'Main account', imported: false },
    signWith: async (chainId, expect, fn) => {
      push(['call', 'signWith', [shown(chainId), shown(expect)]]);
      const err = failure('signWith');
      if (err) throw err;
      return fn(signer);
    },
  };
  const prefs = { evmChain: EVM_CHAIN, hideAmounts: false };
  const tag = (name) => name;
  const fieldLabel = (id, text) => ({ id, text, label: { nativeID: `label-${id}` }, input: { accessibilityLabelledBy: `label-${id}` } });

  const modules = {
    react: env.React.react,
    'react/jsx-runtime': env.React.jsxRuntime,
    'react-native': {
      ActivityIndicator: tag('ActivityIndicator'),
      Alert: { alert: sync('Alert.alert') },
      Linking: { openURL: async_('Linking.openURL') },
      Platform: { OS: 'android', select: (c) => c.android ?? c.default },
      Pressable: tag('Pressable'),
      StyleSheet: { create: (s) => s, hairlineWidth: 1 },
      Switch: tag('Switch'),
      Text: tag('Text'),
      View: tag('View'),
    },
    '@shiba-wallet/core': { formatAssetId: CORE.formatAssetId },
    'src/theme-tokens.ts': { layout: TOKENS.layout, typeScale: TOKENS.typeScale },
    'src/components.tsx': {
      Button: tag('Button'),
      ImportedKeyNotice: tag('ImportedKeyNotice'),
      WarningBox: tag('WarningBox'),
      screenStyle: () => ({ flex: 1 }),
      switchColors: () => ({}),
      useFieldLabels: () => fieldLabel,
    },
    'src/i18n/T.tsx': { T: tag('T') },
    'src/i18n/useI18n.ts': { useI18n: () => ({ language: 'en', t: I18N.t, tx: I18N.tx, localize: I18N.localize }) },
    'src/i18n/index.ts': { localize: I18N.localize, t: I18N.t, tx: I18N.tx },
    'src/config/networks.ts': {
      getEndpoint: async_('getEndpoint', endpoint),
      withEndpoint: async (chain, op) => {
        push(['call', 'withEndpoint', [shown(chain)]]);
        const err = failure('withEndpoint');
        if (err) throw err;
        return { value: await op(endpoint()), endpoint: endpoint() };
      },
      callWithFailover: async (start, op) => {
        push(['call', 'callWithFailover', [shown(start)]]);
        const err = failure('callWithFailover');
        if (err) throw err;
        return { value: await op(start), endpoint: start, switched: false };
      },
      reportEndpointFailure: sync('reportEndpointFailure'),
    },
    'src/wallet/connectivity.ts': { OfflineNotice: tag('OfflineNotice'), TechnicalDetail: tag('TechnicalDetail') },
    'src/config/endpoint-probe.ts': { sanitizeEndpointMessage: (s) => s },
    'src/theme.ts': { useTheme: () => THEME },
    'src/a11y.ts': { maskedSpokenProps: () => ({}) },
    'src/ui/DetailRow.tsx': { DetailRow: tag('DetailRow') },
    'src/ui/detail-row-looks.ts': { detailRowLooks: { strong: 'look.strong', plain: 'look.plain' } },
    'src/ui/NetworkBadge.tsx': { NetworkBadge: tag('NetworkBadge') },
    'src/ui/network-badge-looks.ts': { networkBadgeLooks: { banner: 'look.banner' } },
    'src/ui/SimulationOverride.tsx': { SimulationOverride: tag('SimulationOverride') },
    'src/ui/consent-switch-looks.ts': { consentSwitchLooks: { standard: 'look.standard' } },
    'src/ui/Screen.tsx': { Screen: tag('Screen') },
    'src/ui/TextField.tsx': { TextField: tag('TextField') },
    'src/components/BalanceChangePreview.tsx': { BalanceChangePreview: tag('BalanceChangePreview') },
    'src/components/RiskWarnings.tsx': { RiskWarnings: tag('RiskWarnings') },
    'src/components/SpendingPolicyViews.tsx': {
      SpendingPolicyNotice: tag('SpendingPolicyNotice'),
      spendingGateForQuote: async_('spendingGateForQuote', () => true),
    },
    'src/components/DelegationViews.tsx': { Eip7702QuoteNotice: tag('Eip7702QuoteNotice') },
    'src/components/AaDepositNote.tsx': { AaDepositNote: tag('AaDepositNote') },
    'src/components/TransactionNoteField.tsx': {
      NOTE_VIEW_SCROLL_PROPS: {},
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
    // A context's value is the same object from render to render, as the
    // providers keep it (a new object per render would re-run every effect
    // that depends on it).
    'src/wallet/WalletContext.tsx': { useWallet: () => wallet },
    'src/wallet/PrefsContext.tsx': { usePrefs: () => prefs },
    'src/wallet/biometric.ts': { requireLocalAuth: async_('requireLocalAuth', () => ({ ok: true, gated: true })) },
    'src/wallet/balances.ts': {
      fetchNativeBalance: async_('fetchNativeBalance', () => 5n * 10n ** 18n),
      formatBalanceDisplay: BALANCES.formatBalanceDisplay,
      formatUnits: BALANCES.formatUnits,
      parseUnits: BALANCES.parseUnits,
      spokenAmount: BALANCES.spokenAmount,
    },
    'src/wallet/erc20.ts': { fetchErc20Balance: async_('fetchErc20Balance', () => 1000n * 10n ** 6n) },
    'src/wallet/tokens.ts': { listTokens: async_('listTokens', () => [TOKEN]) },
    'src/wallet/send.ts': {
      EVM_CHAIN_ID: SEND.EVM_CHAIN_ID,
      QUOTE_ENDPOINT_CHANGED_TITLE: SEND.QUOTE_ENDPOINT_CHANGED_TITLE,
      describeSendError: sync('describeSendError', (e) => ({ title: `title of ${e instanceof Error ? e.message : String(e)}`, detail: `detail of ${e instanceof Error ? e.message : String(e)}` })),
      quoteEndpointChange: sync('quoteEndpointChange', () => null),
      sendEvm: async_('sendEvm', () => ({ __tag: next('sent'), txid: `0x${'ab'.repeat(32)}`, explorerUrl: 'https://explorer.example/tx/0xab' })),
    },
    'src/wallet/swap.ts': {
      DEFAULT_SLIPPAGE_BPS: SWAP.DEFAULT_SLIPPAGE_BPS,
      NATIVE_TOKEN_ADDRESS: SWAP.NATIVE_TOKEN_ADDRESS,
      SLIPPAGE_CHOICES_BPS: SWAP.SLIPPAGE_CHOICES_BPS,
      validateSlippageBps: SWAP.validateSlippageBps,
      impliedRate: SWAP.impliedRate,
      assertSellBalance: sync('assertSellBalance'),
      checkAllowance: async_('checkAllowance', () => ({ sufficient: !world.needsApproval })),
      describeSwapFailure: sync('describeSwapFailure', (r) => `the quote failed: ${r?.reason}`),
      estimateSwapFee: async_('estimateSwapFee', () => ({ zeroExGas: 250000n, worstCaseFee: 750000n })),
      fetchSwapQuote: async_('fetchSwapQuote', (args) => {
        const spec = (world.quotes ?? []).shift() ?? { ok: true };
        if (spec.throws) throw new Error(spec.throws);
        const n = (world.count += 1);
        const quote = {
          __tag: `quote${n}`,
          sellAmount: args.sellAmount,
          buyAmount: 2500n * 10n ** 6n,
          minBuyAmount: 2480n * 10n ** 6n,
          transaction: { to: spec.to ?? ZEROX, data: '0x1fff991f', value: 0n, gas: 250000n },
        };
        const result = spec.ok === false ? { __tag: `failure${n}`, ok: false, reason: 'no-liquidity' } : { __tag: `result${n}`, ok: true, quote };
        return { __tag: `view${n}`, quotedAt: n * 1000, result };
      }),
      getSwapConfig: async_('getSwapConfig', () => ({ apiKey: 'test-key', verifiedAt: null })),
      isQuoteStale: sync('isQuoteStale', () => false),
      prepareAaSwap: async_('prepareAaSwap', (_b, _o, sell) => ({
        __tag: next('aaQuote'),
        calls: sell ? [{ to: USDC, data: '0xapprove', value: 0n }, { to: ZEROX, data: '0x1fff991f', value: 0n }] : [{ to: ZEROX, data: '0x1fff991f', value: 0n }],
        accountType: 'kernel-v3.3',
        sender: SMART,
        senderBalance: 10n ** 18n,
        deployed: true,
        sponsored: false,
        fee: 5n,
        deposit: 0n,
      })),
      prepareApproveSend: async_('prepareApproveSend', () => evmQuote('approve')),
      prepareSwapSend: async_('prepareSwapSend', () => evmQuote('swap')),
      waitForAllowance: async (pollUrl, ...rest) => {
        push(['call', 'waitForAllowance', rest.map((a) => shown(a))]);
        // One poll, as the wallet's wait makes it: the poll asks for the URL,
        // and a failed poll is reported through onPollError.
        const url = await pollUrl();
        push(['call', 'waitForAllowance.poll', [url]]);
        if (world.pollError) rest[rest.length - 1]?.onPollError?.(new Error('poll failed'), url);
        const err = failure('waitForAllowance');
        if (err) throw err;
        return answer('waitForAllowance', () => true, []);
      },
    },
    'src/wallet/aa.ts': {
      KERNEL_BUNDLER_NOTE: 'KERNEL_BUNDLER_NOTE',
      PREVIEW_AA_BATCH_NOTE: 'PREVIEW_AA_BATCH_NOTE',
      aaAccountTypeLabel: (type) => `type ${type}`,
      aaSenderLabel: () => 'Smart account',
      createAaClientFromConfig: sync('createAaClientFromConfig', bundle),
      checkAaQuoteBeforeApproval: async_('checkAaQuoteBeforeApproval'),
      describeAaError: sync('describeAaError', () => null),
      effectiveAaAccountType: (config) => config.accountType,
      getAaConfig: async_('getAaConfig', () => (world.aa ? { __tag: 'aaConfig', accountType: 'kernel-v3.3' } : null)),
      isAaConfigured: () => world.aa,
      resolveAaSender: async_('resolveAaSender', () => SMART),
      sendAa: async_('sendAa', () => ({ userOpHash: `0x${'0e'.repeat(32)}` })),
      waitForAaReceipt: async_('waitForAaReceipt', () => ({ summary: { success: true, txHash: `0x${'7a'.repeat(32)}` } })),
    },
    'src/wallet/simulation.ts': { PREVIEW_AA_NOTE: 'PREVIEW_AA_NOTE' },
    'src/wallet/usePrices.ts': { usePrices: () => ({ quotes: new Map() }) },
    'src/wallet/prices.ts': { fiatLine: (x) => x, formatFiat: () => null, nativePriceAssetId: () => null, tokenPriceAssetId: () => null },
  };
  /** A new value of the wallet's context, as its provider would give one: the screen renders again. */
  env.changeWallet = (changes) => {
    push(['wallet', shown(changes)]);
    wallet = { ...wallet, ...changes };
    env.requestRender();
  };
  return modules;
}

// ---------------------------------------------------------------------------
// One run
// ---------------------------------------------------------------------------

/** The compiled text of each screen file, by path and source text (a run compiles each text once). */
const COMPILED = new Map();
function compiled(rel, text) {
  const key = `${rel}\0${text}`;
  if (!COMPILED.has(key)) {
    COMPILED.set(key, ts.transpileModule(namedStateText(rel, text), {
      fileName: rel,
      reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }));
  }
  return COMPILED.get(key);
}

/**
 * Loads the screen's files (from the tree, with `overlay` texts by path in
 * place of files) against a world, and returns { SwapScreen, env, world }.
 */
function loadScreen(world, overlay) {
  const env = {};
  let scheduled = false;
  let renders = 0;
  const stateChanged = (inst) => {
    if (env.React.isRendering(inst)) {
      inst.renderAgain = true;
      return;
    }
    if (!scheduled) {
      scheduled = true;
      setImmediate(() => {
        scheduled = false;
        env.renderRoot();
      });
    }
  };
  env.React = createReact({ stateChanged });
  // A render asked for from outside the screen (a context's new value).
  env.requestRender = () => stateChanged({});
  env.isScheduled = () => scheduled;
  env.renders = () => renders;
  env.countRender = () => {
    renders += 1;
  };
  const standIns = makeStandIns(world, env);
  const textOf = (rel) => (overlay && Object.hasOwn(overlay, rel) ? overlay[rel] : readFileSync(join(APP_ROOT, rel), 'utf8'));
  const exists = (rel) => (overlay && Object.hasOwn(overlay, rel) ? overlay[rel] !== null : existsSync(join(APP_ROOT, rel)) && statSync(join(APP_ROOT, rel)).isFile());
  const cache = new Map();
  const traceNamed = (name, pair) => {
    const [value, set] = pair;
    const slot = set.__slot;
    slot.named ??= (next) => {
      set(next);
      world.trace.push(['set', name, shown(slot.value)]);
    };
    return [value, slot.named];
  };
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel).exports;
    const text = textOf(rel);
    // Every value import is provided, or the load is refused.
    for (const imp of valueImportsOf(rel, text)) {
      const key = imp.spec.startsWith('.') ? resolveRel(rel, imp.spec, exists) : imp.spec;
      if (key === null) throw new Error(`${rel} imports ${imp.spec}, which does not resolve`);
      if (isScreenFile(key)) continue;
      const mod = standIns[key];
      if (!mod) throw new Error(`no stand-in for the module ${key} (imported by ${rel})`);
      for (const name of imp.names) if (!(name in mod)) throw new Error(`the stand-in for ${key} has no ${name} (imported by ${rel})`);
      if (imp.namespace) throw new Error(`${rel} imports ${imp.spec} as a namespace, which this helper does not provide`);
    }
    const out = compiled(rel, text);
    const errors = (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error);
    if (errors.length > 0) throw new Error(`${rel} does not compile: ${ts.flattenDiagnosticMessageText(errors[0].messageText, ' ')}`);
    const module = { exports: {} };
    cache.set(rel, module);
    const requireFrom = (spec) => {
      const key = spec.startsWith('.') ? resolveRel(rel, spec, exists) : spec;
      if (key !== null && isScreenFile(key)) return load(key);
      const mod = standIns[key];
      if (!mod) throw new Error(`no stand-in for the module ${spec} (required by ${rel})`);
      return { __esModule: true, default: mod.default ?? mod, ...mod };
    };
    // eslint-disable-next-line no-new-func
    new Function('require', 'module', 'exports', '__traceNamed', out.outputText)(requireFrom, module, module.exports, traceNamed);
    return module.exports;
  };
  const screen = load(SCREEN_FILE);
  if (typeof screen.SwapScreen !== 'function') throw new Error(`${SCREEN_FILE} exports no SwapScreen function`);
  return { SwapScreen: screen.SwapScreen, env, files: [...cache.keys()] };
}

/** Every element of a rendered tree, depth first. */
function elementsOf(tree) {
  const out = [];
  const walk = (n) => {
    if (n === null || n === undefined || typeof n === 'boolean' || typeof n === 'string' || typeof n === 'number') return;
    if (Array.isArray(n)) {
      n.forEach(walk);
      return;
    }
    out.push(n);
    walk(n.props?.children);
  };
  walk(tree);
  return out;
}

/** The text an element shows: its string children (a <T>'s English), joined. */
export function textOf(n) {
  if (n === null || n === undefined || typeof n === 'boolean') return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map(textOf).join('');
  return textOf(n.props?.children);
}

/**
 * Runs one scenario: mounts the screen in a fresh world and does its steps.
 * Returns the trace. A step that cannot be done ends the scenario with an
 * ['error', message] event (a missing button is a difference, never a pass).
 * `onView`, when given, is called with every element of the rendered tree
 * each time a view is recorded (it adds nothing to the trace).
 */
export async function runScenario(scenario, { overlay = null, onView = null } = {}) {
  const world = createWorld(scenario.world);
  const unhandled = (e) => world.trace.push(['unhandled rejection', e instanceof Error ? e.message : String(e)]);
  process.on('unhandledRejection', unhandled);
  try {
    let loaded;
    try {
      loaded = loadScreen(world, overlay);
    } catch (e) {
      return [['error', `load: ${e.message}`]];
    }
    const { SwapScreen, env } = loaded;
    const root = { hooks: [], cursor: 0, pendingEffects: [] };
    const children = new Map();
    const navigation = {
      setOptions: (o) => world.trace.push(['call', 'navigation.setOptions', [shown(o)]]),
      navigate: (r) => world.trace.push(['call', 'navigation.navigate', [r]]),
      popToTop: () => world.trace.push(['call', 'navigation.popToTop', []]),
    };
    let tree = null;
    /** Calls every component of the screen's files met in the tree, with hooks kept per place. */
    const expand = (node, path, effects) => {
      if (node === null || node === undefined || typeof node !== 'object') return node;
      if (Array.isArray(node)) return node.map((n, i) => expand(n, `${path}.${i}`, effects));
      if (typeof node.type === 'function') {
        const key = `${path}/${node.type.name}`;
        if (!children.has(key)) children.set(key, { hooks: [], cursor: 0, pendingEffects: [] });
        const inst = children.get(key);
        const out = env.React.renderInstance(inst, node.type, node.props);
        const expanded = expand(out, key, effects);
        effects.push(...inst.pendingEffects);
        return expanded;
      }
      if (node.props && 'children' in node.props) return { ...node, props: { ...node.props, children: expand(node.props.children, `${path}:${String(node.type)}`, effects) } };
      return node;
    };
    env.renderRoot = () => {
      env.countRender();
      const out = env.React.renderInstance(root, SwapScreen, { navigation });
      const childEffects = [];
      tree = expand(out, 'root', childEffects);
      // React runs the effects of children before those of their parent.
      for (const run of [...childEffects, ...root.pendingEffects]) run();
    };
    const settle = async () => {
      let quiet = 0;
      for (let i = 0; i < 500 && quiet < 3; i += 1) {
        await new Promise((r) => setImmediate(r));
        quiet = env.isScheduled() ? 0 : quiet + 1;
      }
    };
    const view = (rendersBefore) => {
      const els = elementsOf(tree);
      world.trace.push(['view', {
        headers: els.filter((e) => e.type === 'Text' && e.props.accessibilityRole === 'header').map((e) => textOf(e)),
        buttons: els.filter((e) => e.type === 'Button').map((e) => (e.props.disabled ? `${e.props.title} (disabled)` : e.props.title)),
        renders: env.renders() - rendersBefore,
      }]);
      if (onView) onView(els);
    };
    let before = env.renders();
    env.renderRoot();
    await settle();
    view(before);
    for (const step of scenario.steps) {
      before = env.renders();
      const els = elementsOf(tree);
      const one = (what, list) => {
        if (list.length !== 1) throw new Error(`${what}: ${list.length} found`);
        return list[0];
      };
      try {
        if (step.world) Object.assign(world, structuredClone(step.world));
        if (step.press !== undefined) {
          world.trace.push(['press', step.press]);
          const b = one(`the button "${step.press}"`, els.filter((e) => e.type === 'Button' && e.props.title === step.press));
          if (b.props.disabled) world.trace.push(['disabled', step.press]);
          else b.props.onPress();
        } else if (step.type !== undefined) {
          world.trace.push(['type', step.type, step.text]);
          one(`the field "${step.type}"`, els.filter((e) => e.type === 'TextField' && e.props.field?.id === step.type)).props.onChangeText(step.text);
        } else if (step.toggle !== undefined) {
          world.trace.push(['toggle', step.toggle, step.value]);
          one(`the switch "${step.toggle}"`, els.filter((e) => e.type === 'Switch' && e.props.accessibilityLabel === step.toggle)).props.onValueChange(step.value);
        } else if (step.wallet !== undefined) {
          env.changeWallet(step.wallet);
        } else if (!step.world) throw new Error(`a step of no known kind: ${JSON.stringify(step)}`);
      } catch (e) {
        world.trace.push(['error', e.message]);
        return world.trace;
      }
      await settle();
      view(before);
    }
    return world.trace;
  } finally {
    process.off('unhandledRejection', unhandled);
  }
}

/** The files a run loads from the tree (the screen's own files), for the checks. */
export function screenFilesLoaded(overlay = null) {
  const world = createWorld({});
  return loadScreen(world, overlay).files;
}

// ---------------------------------------------------------------------------
// The scenarios
// ---------------------------------------------------------------------------

const ENGLISH = (key, params) => I18N.t(key, params);
const T = {
  getQuote: 'Get quote',
  cont: 'Continue',
  refresh: 'Refresh quote',
  back: 'Back',
  done: 'Done',
  approve: () => ENGLISH('swap.approveButton', { symbol: 'USDC' }),
  swapNative: () => ENGLISH('swap.swapButton', { sell: 'ETH', buy: 'USDC' }),
  swapToken: () => ENGLISH('swap.swapButton', { sell: 'USDC', buy: 'ETH' }),
  aaSwapNative: () => ENGLISH('swap.aa.swapButton', { sell: 'ETH', buy: 'USDC' }),
  aaSwapToken: () => ENGLISH('swap.aa.swapButton', { sell: 'USDC', buy: 'ETH' }),
  smartSwitch: () => I18N.tx('Swap from smart account'),
};
const REFUSED = { ok: false, message: 'Authentication failed.' };
const CANCELLED = Object.freeze({ ok: false, message: I18N.t('auth.cancelled') });
const ENDPOINT_MOVED = 'The node endpoint changed after this quote was prepared.';
/** A network other than the active one (Ethereum mainnet). */
const OTHER_NETWORK = 'eip155:1';
/** The wallet's endpoint as the stand-in gives it when nothing changed. */
const ACTIVE_ENDPOINT = Object.freeze({ url: NODE_URL, network: Object.freeze({ chainId: CAIP2 }) });

/** The steps from the form to the review: a token or the native coin sold, an amount, a quote. */
const toReview = (sell) => [
  ...(sell === 'token' ? [{ press: 'USDC' }] : []),
  // Amounts with every decimal place used, so the prompt shows the exact amount.
  { type: 'amount', text: sell === 'token' ? '25.000001' : '0.123456789012345678' },
  { press: T.getQuote },
];
const toApprove = () => [...toReview('token'), { press: T.cont }];
const toConfirmNative = () => [...toReview('native'), { press: T.cont }];
const toAaConfirm = (sell) => [{ toggle: T.smartSwitch(), value: true }, ...toReview(sell), { press: T.cont }];

/** The scenarios, by name: { world, steps } with button titles resolved. */
export function scenarios() {
  const tokenWorld = (extra = {}) => ({ needsApproval: true, ...extra });
  const s = {
    // The form, the review and their own transitions.
    'form: the quote fails': { world: { quotes: [{ ok: false }] }, steps: toReview('native') },
    'form: the quote request throws': { world: { quotes: [{ throws: 'quote service down' }] }, steps: toReview('native') },
    'form: the amount is refused before any quote': { world: { fails: { assertSellBalance: ['The amount exceeds the balance.'] } }, steps: toReview('native') },
    'review: Refresh quote': { steps: [...toReview('native'), { press: T.refresh }] },
    'review: Refresh quote fails': { world: { quotes: [{}, { ok: false }] }, steps: [...toReview('native'), { press: T.refresh }] },
    'review: Refresh quote throws': { world: { quotes: [{}, { throws: 'refresh down' }] }, steps: [...toReview('native'), { press: T.refresh }] },
    'review: Back': { steps: [...toReview('native'), { press: T.back }] },
    'review: Continue with a stale quote refreshes it': { world: { returns: { isQuoteStale: [true] } }, steps: [...toReview('native'), { press: T.cont }] },
    'review: Continue with a stale quote whose refresh fails': { world: { returns: { isQuoteStale: [true] }, quotes: [{}, { ok: false }] }, steps: [...toReview('native'), { press: T.cont }] },
    'review: Continue with a stale quote whose refresh throws': { world: { returns: { isQuoteStale: [true] }, quotes: [{}, { throws: 'refresh down' }] }, steps: [...toReview('native'), { press: T.cont }] },
    'review: Continue, the preparation fails': { world: { fails: { prepareSwapSend: ['nonce read failed'] } }, steps: toConfirmNative() },
    'review: Continue, the allowance read fails': { world: tokenWorld({ fails: { checkAllowance: ['allowance read failed'] } }), steps: toApprove() },
    'review: Continue to the approval': { world: tokenWorld(), steps: toApprove() },
    'review: Continue, the allowance suffices': { world: { needsApproval: false }, steps: [...toReview('token'), { press: T.cont }] },
    // The wallet's endpoint now serves another network (changed in Settings while the screen was open).
    'review: Continue, the network changed while the screen was open': { steps: [...toReview('native'), { world: { network: OTHER_NETWORK }, press: T.cont }] },

    // The approval of the allowance (onApprove).
    'approve: Back': { world: tokenWorld(), steps: [...toApprove(), { press: T.back }] },
    'approve: the endpoint changed': { world: tokenWorld({ returns: { quoteEndpointChange: [ENDPOINT_MOVED] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the quote is too old (the approval does not check it)': { world: tokenWorld({ returns: { isQuoteStale: [false, true, true] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the prompt refused': { world: tokenWorld({ returns: { requireLocalAuth: [REFUSED] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the prompt cancelled': { world: tokenWorld({ returns: { requireLocalAuth: [CANCELLED] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the prompt throws': { world: tokenWorld({ fails: { requireLocalAuth: ['prompt unavailable'] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the signature fails': { world: tokenWorld({ fails: { signWith: ['key unavailable'] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the send fails': { world: tokenWorld({ fails: { sendEvm: ['node refused the transaction'] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the allowance not confirmed in time': { world: tokenWorld({ returns: { waitForAllowance: [false] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the wait fails': { world: tokenWorld({ fails: { waitForAllowance: ['poll failed'] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the quote after the approval fails': { world: tokenWorld({ quotes: [{}, { ok: false }] }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the quote after the approval throws': { world: tokenWorld({ quotes: [{}, { throws: 'quote service down' }] }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the new quote uses another swap contract': { world: tokenWorld({ quotes: [{}, { to: OTHER_ZEROX }] }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the swap preparation after the approval fails': { world: tokenWorld({ fails: { prepareSwapSend: ['nonce read failed'] } }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: success, a failed poll reported': { world: tokenWorld({ pollError: true }), steps: [...toApprove(), { press: T.approve() }] },
    'approve: the network changed while waiting for the allowance': { world: tokenWorld(), steps: [...toApprove(), { world: { network: OTHER_NETWORK }, press: T.approve() }] },
    // The endpoint check and the allowance poll still see the active network; the preparation of the swap does not.
    'approve: the network changed before the swap is prepared': {
      world: tokenWorld(),
      steps: [...toApprove(), { world: { returns: { getEndpoint: [ACTIVE_ENDPOINT, ACTIVE_ENDPOINT, { url: NODE_URL, network: { chainId: OTHER_NETWORK } }] } }, press: T.approve() }],
    },
    'approve then swap: success': { world: tokenWorld(), steps: [...toApprove(), { press: T.approve() }, { press: T.swapToken() }, { press: T.done }] },

    // The swap from the regular account (onSwap).
    'swap: Back': { steps: [...toConfirmNative(), { press: T.back }] },
    'swap: the endpoint changed': { world: { returns: { quoteEndpointChange: [ENDPOINT_MOVED] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the quote is too old, refreshed and not sent': { world: { returns: { isQuoteStale: [false, true] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the quote is too old and the refresh fails': { world: { returns: { isQuoteStale: [false, true] }, quotes: [{}, { ok: false }] }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the quote is too old and the refresh throws': { world: { returns: { isQuoteStale: [false, true] }, fails: { prepareSwapSend: [false, 'nonce read failed'] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the quote is too old and the network changed': { world: { returns: { isQuoteStale: [false, true] } }, steps: [...toConfirmNative(), { world: { network: OTHER_NETWORK }, press: T.swapNative() }] },
    'swap: the quote is too old, refreshed, then sent': { world: { returns: { isQuoteStale: [false, true, false] } }, steps: [...toConfirmNative(), { press: T.swapNative() }, { press: T.swapNative() }] },
    'swap: the spending limit refuses': { world: { returns: { spendingGateForQuote: [false] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the prompt refused': { world: { returns: { requireLocalAuth: [REFUSED] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the prompt cancelled': { world: { returns: { requireLocalAuth: [CANCELLED] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the signature fails': { world: { fails: { signWith: ['key unavailable'] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: the send fails': { world: { fails: { sendEvm: ['node refused the transaction'] } }, steps: [...toConfirmNative(), { press: T.swapNative() }] },
    'swap: success': { steps: [...toConfirmNative(), { press: T.swapNative() }, { press: 'View on block explorer' }, { press: T.done }] },

    // The swap from the smart account (onAaSwap).
    'smart: the switch turned on and off': { world: { aa: true }, steps: [{ toggle: T.smartSwitch(), value: true }, { toggle: T.smartSwitch(), value: false }] },
    'smart: Continue, the preparation fails': { world: { aa: true, fails: { prepareAaSwap: ['bundler estimate failed'] } }, steps: toAaConfirm('native') },
    'smart: Continue, the preparation fails with a smart-account reason': { world: { aa: true, fails: { prepareAaSwap: ['AA21 didn\'t pay prefund'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'not enough for the fee' }] } }, steps: toAaConfirm('native') },
    'smart: Back': { world: { aa: true }, steps: [...toAaConfirm('native'), { press: T.back }] },
    'smart: the endpoint changed': { world: { aa: true, returns: { quoteEndpointChange: [ENDPOINT_MOVED] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the quote is too old, refreshed and not sent': { world: { aa: true, returns: { isQuoteStale: [false, true] } }, steps: [...toAaConfirm('token'), { press: T.aaSwapToken() }] },
    'smart: the quote is too old and the refresh fails': { world: { aa: true, returns: { isQuoteStale: [false, true] }, quotes: [{}, { ok: false }] }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the quote is too old and the refresh throws': { world: { aa: true, returns: { isQuoteStale: [false, true] }, fails: { prepareAaSwap: [false, 'bundler estimate failed'] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the bundler\'s fee floor rose': { world: { aa: true, fails: { checkAaQuoteBeforeApproval: ['fee floor rose'] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the spending limit refuses': { world: { aa: true, returns: { spendingGateForQuote: [false] } }, steps: [...toAaConfirm('token'), { press: T.aaSwapToken() }] },
    'smart: the prompt refused': { world: { aa: true, returns: { requireLocalAuth: [REFUSED] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the prompt cancelled': { world: { aa: true, returns: { requireLocalAuth: [CANCELLED] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the signature fails': { world: { aa: true, fails: { signWith: ['key unavailable'] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the submission fails': { world: { aa: true, fails: { sendAa: ['bundler refused'] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: the submission fails with a smart-account reason': { world: { aa: true, fails: { sendAa: ['AA25 invalid nonce'] }, returns: { describeAaError: [{ title: 'Smart account', detail: 'nonce' }] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
    'smart: success, the receipt found': { world: { aa: true }, steps: [...toAaConfirm('token'), { press: T.aaSwapToken() }, { press: 'View on block explorer' }, { press: T.done }] },
    // The wallet's active account goes away (the context gives none until the wallet is ready again) while a
    // smart-account quote is on the screen: the screen drops its smart-account session.
    'smart: the active account goes away on the review, then Continue': { world: { aa: true }, steps: [{ toggle: T.smartSwitch(), value: true }, ...toReview('native'), { wallet: { activeAccount: null } }, { press: T.cont }] },
    'smart: the active account goes away on the confirm, then the swap': { world: { aa: true }, steps: [...toAaConfirm('native'), { wallet: { activeAccount: null } }, { press: T.aaSwapNative() }] },
    'smart: success, no receipt in time': { world: { aa: true, fails: { waitForAaReceipt: ['timeout'] } }, steps: [...toAaConfirm('native'), { press: T.aaSwapNative() }] },
  };
  return s;
}

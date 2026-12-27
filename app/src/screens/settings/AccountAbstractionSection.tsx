import { useCallback, useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { Button } from '../../components';
import { T } from '../../i18n/T';
import { useI18n } from '../../i18n/useI18n';
import { localize, t, tx } from '../../i18n/index';
import { localDateLabel } from '../../config/dates';
import { NetworkEndpoint, getEndpoint } from '../../config/networks';
import type { NetworkDefault } from '../../config/defaults';
import { INSECURE_ENDPOINT_MESSAGE } from '../../config/endpoint-url';
import { EVM_PROFILES, evmProfileByCaip2, isCustomNetworkId } from '../../config/evm-chain';
import { readinessGate } from '../../config/readiness';
import { useTheme } from '../../theme';
import { usePrefs } from '../../wallet/PrefsContext';
import {
  AA_ACCOUNT_TYPES,
  bundlerVerifiedLine,
  kernelDeploymentNote,
  KERNEL_PREFILL,
  aaAccountTypeLabel,
  aaKernelPrefillFor,
  clearAaBundlerUrl,
  clearAaFactory,
  getAaConfig,
  setAaBundlerUrl,
  setAaFactory,
  setAaKernelFactory,
  setAaPaymaster,
  clearAaPaymaster,
  type AaAccountType,
  type AaChainConfig,
} from '../../wallet/aa';
import { AaField } from './fields';
import { styles } from './styles';

/**
 * The chains where the pinned Kernel v3.3 addresses were checked on-chain
 * (config/evm-chain.ts kernelV33Verified), as a plain list for the AA
 * pre-fill note: "Ethereum mainnet, Ethereum Sepolia and Base Sepolia".
 */
const KERNEL_VERIFIED_CHAINS_TEXT = (() => {
  const names = EVM_PROFILES.filter((p) => p.kernelV33Verified).map((p) =>
    p.testnet ? p.label : `${p.label} mainnet`,
  );
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names.join('');
})();

/**
 * AA configuration for one EVM chain: bundler URL + account type + factory
 * address, keyed by the ACTIVE chain's CAIP-2 id (network.chainId is
 * 'eip155:11155111' while Sepolia test mode is on, so mainnet and Sepolia
 * AA setups never share a key). The account type (phase 7 item 1) selects
 * which factory editor and which on-chain verification run: SimpleAccount
 * (docs/AA_STACK.md procedure; pre-filled in Sepolia mode with the pinned
 * factory from config/evm-chain.ts) or Kernel v3.3 (engine
 * verifyKernelDeployment; pre-filled on both networks with the engine's
 * KERNEL_V3_3 factory). Saving always re-runs the verification before
 * anything persists, and saving one type replaces the other. The bundler
 * URL has no prefill on purpose: bundler endpoints embed the user's API
 * key and stay runtime configuration, never shipped defaults.
 */
function AaChainRow({ network }: { network: NetworkDefault }) {
  const theme = useTheme();
  const { evmChain } = usePrefs();
  const [config, setConfig] = useState<AaChainConfig | null>(null);
  // The type whose editor is shown; starts at the stored type.
  const [selectedType, setSelectedType] = useState<AaAccountType | null>(null);

  const reload = useCallback(() => {
    getAaConfig(network.chainId).then(
      (c) => {
        setConfig(c);
        setSelectedType((prev) => prev ?? (c.factory ? c.accountType : 'kernel-v3.3'));
      },
      () => setConfig(null),
    );
  }, [network.chainId]);

  useEffect(reload, [reload]);

  // The device's local day of the stored UTC timestamp (config/dates.ts).
  const shortDate = (iso: string | null) => localDateLabel(iso);
  const simplePrefill = network.chainId === evmChain.caip2 ? evmChain.aaPrefill : null;
  const type: AaAccountType = selectedType ?? 'kernel-v3.3';
  // The stored factory belongs to the selected type only when the types match.
  const storedForType = config?.factory && config.accountType === type ? config : null;
  const otherTypeStored = config?.factory && config.accountType !== type ? config.accountType : null;
  // Mainnet readiness (config/readiness.ts): smart accounts and paymasters
  // are test-network only. The setters in aa.ts refuse on such a network;
  // here the editors are locked and the reason is shown.
  const typeGate = readinessGate(type === 'simple' ? 'simple-account' : 'kernel-smart-account', network.chainId);
  const kernelGate = readinessGate('kernel-smart-account', network.chainId);
  const simpleGate = readinessGate('simple-account', network.chainId);
  const paymasterGate = readinessGate('paymaster', network.chainId);
  const anyTypeAllowed = kernelGate === null || simpleGate === null;

  return (
    <View style={[styles.endpointRow, { backgroundColor: theme.card, borderColor: theme.border }]}>
      <View style={styles.endpointHeader}>
        <Text style={[styles.endpointLabel, { color: theme.text }]}>{network.label}</Text>
        <Text style={[styles.endpointTag, { color: theme.textMuted }]}>
          {!anyTypeAllowed
            ? tx('test networks only')
            : config && config.bundlerUrl && config.factory
              ? t('settings.aa.ready', { type: localize(aaAccountTypeLabel(config.accountType)) })
              : tx('incomplete')}
        </Text>
      </View>
      {typeGate ? (
        <Text style={[styles.endpointNote, { color: theme.warningText }]}>
          {localize(typeGate.feature.reason)} {localize(typeGate.hint)}
        </Text>
      ) : null}
      <AaField
        label="Bundler URL (ERC-4337 RPC)"
        placeholder="https://…"
        value={config?.bundlerUrl ?? null}
        ignoredReason={config?.bundlerUrlIgnoredReason ?? null}
        locked={!anyTypeAllowed}
        statusLine={
          config?.bundlerUrl
            ? localize(bundlerVerifiedLine(config, network.label, shortDate(config.bundlerVerifiedAt)))
            : null
        }
        onSave={async (draft) => {
          await setAaBundlerUrl(network.chainId, draft);
          reload();
        }}
        onClear={async () => {
          await clearAaBundlerUrl(network.chainId);
          reload();
        }}
      />
      <Text accessibilityLabel={tx('Smart-account type')} style={[styles.aaFieldLabel, { color: theme.textMuted }]}><T>Smart-account type</T></Text>
      <View style={styles.endpointButtons}>
        {AA_ACCOUNT_TYPES.map((t) => (
          <Button
            key={t}
            title={t === type ? `✓ ${aaAccountTypeLabel(t)}` : aaAccountTypeLabel(t)}
            variant={t === type ? 'primary' : 'secondary'}
            selected={t === type}
            onPress={() => setSelectedType(t)}
            style={styles.endpointButton}
          />
        ))}
      </View>
      {type === 'kernel-v3.3' ? (
        <Text style={[styles.endpointNote, { color: theme.textMuted }]}>
          <T>
          Kernel v3.3 is an ERC-7579 modular account with this account&apos;s key as
          its owner (ECDSA validator). It supports message signing for dApps
          (ERC-1271; ERC-6492 before it is deployed).
          </T>{' '}{localize(kernelDeploymentNote(config?.bundlerUrl ?? null))}
        </Text>
      ) : (
        <Text style={[styles.endpointNote, { color: theme.textMuted }]}>
          <T>SimpleAccount (the eth-infinitism v0.7 sample) sends and batches calls,
          but it has no ERC-1271 support, so it cannot sign messages or logins
          for dApps.</T>
        </Text>
      )}
      {config && config.eip7702Owners.length > 0 ? (
        <Text style={[styles.endpointNote, { color: theme.textMuted }]}>
          {config.eip7702Owners.length === 1
            ? t('settings.aa.7702owners.one')
            : t('settings.aa.7702owners', { count: config.eip7702Owners.length })}
        </Text>
      ) : null}
      {otherTypeStored ? (
        <Text style={[styles.endpointNote, { color: theme.warningText }]}>
          {t('settings.aa.otherType', { current: localize(aaAccountTypeLabel(otherTypeStored)), next: localize(aaAccountTypeLabel(type)) })}
        </Text>
      ) : null}
      {type === 'kernel-v3.3' && aaKernelPrefillFor(network.chainId) === null ? (
        <Text style={[styles.endpointNote, { color: theme.textMuted }]}>
          {kernelPrefillAbsentNote(network.chainId)}
        </Text>
      ) : null}
      {type === 'kernel-v3.3' ? (
        <AaField
          key="kernel-v3.3"
          label="KernelFactory address (Kernel v3.3)"
          placeholder="0x…"
          value={storedForType?.factory ?? null}
          locked={kernelGate !== null}
          prefill={aaKernelPrefillFor(network.chainId)}
          prefillNote={t('settings.aa.kernelPrefill', {
            chains: KERNEL_VERIFIED_CHAINS_TEXT,
            implementation: KERNEL_PREFILL.implementation,
            metaFactory: KERNEL_PREFILL.metaFactory,
            validator: KERNEL_PREFILL.ecdsaValidator,
          })}
          statusLine={
            storedForType
              ? t('settings.aa.kernelVerified', {
                  implementation: storedForType.factoryImplementation ?? tx('unknown'),
                  accountId: storedForType.kernelAccountId ?? tx('unknown'),
                  date: shortDate(storedForType.factoryVerifiedAt),
                })
              : null
          }
          onSave={async (draft) => {
            const endpoint = await getEndpoint(network.chainId);
            if (!endpoint?.url) {
              throw new Error(t('settings.aa.kernelNoEndpoint', { network: network.label }));
            }
            await setAaKernelFactory(network.chainId, draft, endpoint.url);
            reload();
          }}
          onClear={async () => {
            await clearAaFactory(network.chainId);
            reload();
          }}
        />
      ) : (
        <AaField
          key="simple"
          label="SimpleAccountFactory address"
          placeholder="0x…"
          value={storedForType?.factory ?? null}
          locked={simpleGate !== null}
          prefill={simplePrefill?.factory ?? null}
          prefillNote={
            simplePrefill
              ? t('settings.aa.simplePrefill', { implementation: simplePrefill.implementation, entryPoint: simplePrefill.entryPoint })
              : null
          }
          statusLine={
            storedForType
              ? t('settings.aa.simpleVerified', {
                  implementation: storedForType.factoryImplementation ?? tx('unknown'),
                  date: shortDate(storedForType.factoryVerifiedAt),
                })
              : null
          }
          onSave={async (draft) => {
            const endpoint = await getEndpoint(network.chainId);
            if (!endpoint?.url) {
              throw new Error(t('settings.aa.factoryNoEndpoint', { network: network.label }));
            }
            await setAaFactory(network.chainId, draft, endpoint.url);
            reload();
          }}
          onClear={async () => {
            await clearAaFactory(network.chainId);
            reload();
          }}
        />
      )}
      <AaField
        label="Paymaster URL (ERC-7677, optional)"
        placeholder="https://…"
        value={config?.paymasterUrl ?? null}
        ignoredReason={config?.paymasterUrlIgnoredReason ?? null}
        locked={paymasterGate !== null}
        statusLine={
          config?.paymasterUrl
            ? t('settings.aa.paymasterVerified', { date: shortDate(config.paymasterVerifiedAt) })
            : null
        }
        onSave={async (draft) => {
          await setAaPaymaster(network.chainId, draft, config?.paymasterContext ?? '');
          reload();
        }}
        onClear={async () => {
          await clearAaPaymaster(network.chainId);
          reload();
        }}
      />
      {config?.paymasterUrl ? (
        <AaField
          label="Paymaster context (JSON, optional)"
          placeholder='{"policyId":"…"}'
          value={config?.paymasterContext ?? null}
          locked={paymasterGate !== null}
          statusLine={
            config?.paymasterContext
              ? tx('Sent verbatim to the paymaster with each sponsorship request.')
              : null
          }
          onSave={async (draft) => {
            await setAaPaymaster(network.chainId, config.paymasterUrl!, draft);
            reload();
          }}
          onClear={async () => {
            // On a network where sponsorship is not allowed (mainnet
            // readiness) this save is refused; clear the paymaster URL instead.
            try {
              await setAaPaymaster(network.chainId, config.paymasterUrl!, '');
            } catch (e) {
              Alert.alert(tx('Not saved'), e instanceof Error ? localize(e.message) : String(e));
            }
            reload();
          }}
        />
      ) : null}
    </View>
  );
}

/**
 * The Account Abstraction note on a network without a pinned Kernel v3.3
 * pre-fill (a network the user added, feature 33).
 */
/**
 * A built-in test network the wallet DID check and found without the Kernel
 * v3.3 contracts (Hoodi, phase 18 item 1: the factory and implementation
 * have no code there). The custom-network wording below would wrongly say
 * "has not checked".
 */
const BUILT_IN_NO_KERNEL_NOTE = (label: string) => t('settings.aa.builtInNoKernel', { network: label });

function kernelPrefillAbsentNote(caip2: string): string {
  const profile = evmProfileByCaip2(caip2);
  if (profile && !isCustomNetworkId(caip2) && !profile.kernelV33Verified) return BUILT_IN_NO_KERNEL_NOTE(profile.label);
  return t('settings.aa.customNoKernel');
}

/**
 * Settings → Account Abstraction (experimental): one row per EVM endpoint.
 */
export function AccountAbstractionSection({
  evmEndpoints,
}: {
  evmEndpoints: readonly NetworkEndpoint[];
}) {
  const theme = useTheme();
  const { localize } = useI18n();
  return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[styles.sectionTitle, { color: theme.text }]}>
          <T>Account Abstraction (experimental)</T>
        </Text>
        <Text style={[styles.hint, { color: theme.warningText }]}>
          <T>Smart accounts, their modules and gas sponsorship are limited to test networks (see
          Mainnet readiness above): on a main network these settings cannot be saved and the
          smart-account options do not appear on the Send, Swap and WalletConnect screens.
          Clearing a setting saved earlier still works.</T>
        </Text>
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          <T>
          Optional ERC-4337 setup per EVM chain: a bundler endpoint, a
          smart-account type (Kernel v3.3 or SimpleAccount) and its factory.
          Everything is verified before saving — the bundler must answer
          eth_chainId with this network&apos;s chain id and support EntryPoint
          v0.7, and the factory is checked on-chain through your configured
          RPC endpoint. When set, the Send and Swap screens offer
          an experimental &quot;from smart account&quot; toggle (token sends and swaps
          run as one atomic batch), and WalletConnect can connect dApps to
          the smart account. Off by default; nothing changes for regular
          sends.
          </T>{' '}{localize(INSECURE_ENDPOINT_MESSAGE)}
        </Text>
        {evmEndpoints.map((e) => (
          <AaChainRow key={e.network.chainId} network={e.network} />
        ))}
      </View>
  );
}

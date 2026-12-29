import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Clipboard from '../wallet/clipboard';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation';
import { Button, WarningBox, screenStyle, useFieldLabels } from '../components';
import { useTheme, type Theme } from '../theme';
import { DetailRow, type DetailRowLook } from '../ui/DetailRow';
import { monoValueStyle } from '../ui/detail-row-looks';
import { useWallet } from '../wallet/WalletContext';
import { usePrefs } from '../wallet/PrefsContext';
import { requireLocalAuth } from '../wallet/biometric';
import { EVM_CHAIN_ID } from '../wallet/send';
import { getEndpoint } from '../config/networks';
import {
  aaAccountTypeLabel,
  aaAccountTypeSignsMessages,
  createAaClientFromConfig,
  getAaConfig,
  isAaConfigured,
  resolveAaSender,
  type AaAccountType,
  type AaClientBundle,
} from '../wallet/aa';
import {
  formatProofText,
  makeEoaProof,
  makeSmartAccountProof,
  proofVerifyNote,
  screenProofChallenge,
  suggestedChallenge,
  type OwnershipProof,
} from '../wallet/proof';
import { localize, t, tx } from '../i18n/index';
import { T } from '../i18n/T';
import { useI18n } from '../i18n/useI18n';
import { layout, typeScale } from '../theme-tokens';
import { Screen } from '../ui/Screen';
import type { ScreenLayout } from '../ui/screen-style';

type Props = NativeStackScreenProps<RootStackParamList, 'ProveOwnership'>;

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

interface SmartOption {
  address: string;
  accountType: AaAccountType;
}

/**
 * Proof of address ownership (phase 11 item 3, feature 85). The user types
 * or pastes a challenge they hold (a verifier's code, a statement), signs it
 * with the active account after the biometric gate, and shares the proof:
 * message, address, signature and how to verify it.
 *  - Own address: EIP-191 personal_sign.
 *  - Kernel smart account (when a verified one exists on the active chain):
 *    the ERC-1271 envelope, ERC-6492-wrapped while undeployed — the same
 *    signHashAsSmartAccount path WalletConnect smart-account sessions use.
 * The challenge screen (wallet/proof.ts screenProofChallenge) refuses
 * EIP-712 requests, transactions, EIP-7702 authorizations, hex data and
 * website sign-ins for a site the user did not type: dApp logins belong on
 * WalletConnect, where the wallet can check which site is asking.
 */
export function ProveOwnershipScreen({ navigation }: Props) {
  useI18n();
  const theme = useTheme();
  const fieldLabel = useFieldLabels();
  const { accounts, activeAccount, signWith } = useWallet();
  const { evmChain } = usePrefs();
  const eoa = accounts.find((a) => a.chainId === EVM_CHAIN_ID)?.address ?? null;
  const accountIndex = activeAccount?.index ?? null;
  const [smart, setSmart] = useState<SmartOption | null | undefined>(undefined);
  const [signAs, setSignAs] = useState<'eoa' | 'smart'>('eoa');
  const [challenge, setChallenge] = useState('');
  const [site, setSite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proof, setProof] = useState<OwnershipProof | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    navigation.setOptions({ title: tx('Prove ownership') });
  }, [navigation]);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  // The active account's Kernel smart account on the active chain, when a
  // verified configuration exists (the same lookup WalletConnect uses).
  useEffect(() => {
    let cancelled = false;
    (async (): Promise<SmartOption | null> => {
      if (!eoa || accountIndex === null) return null;
      const bundle = await loadBundle(evmChain.caip2, evmChain.chainIdDecimal, accountIndex);
      if (!bundle || !aaAccountTypeSignsMessages(bundle.accountType)) return null;
      return { address: await resolveAaSender(bundle, eoa), accountType: bundle.accountType };
    })().then(
      (option) => {
        if (!cancelled) setSmart(option);
      },
      () => {
        if (!cancelled) setSmart(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [eoa, accountIndex, evmChain.caip2, evmChain.chainIdDecimal]);

  if (!eoa || accountIndex === null) {
    return (
      <View style={[screenStyle(theme), styles.center]}>
        <Text style={{ color: theme.textMuted }}><T>No Ethereum account is available.</T></Text>
      </View>
    );
  }

  // A smart-account choice never silently falls back: without a smart
  // account the screen shows (and signs as) this account only.
  const mode: 'eoa' | 'smart' = smart ? signAs : 'eoa';
  const useSmart = mode === 'smart' && smart != null;
  const proving = useSmart ? smart.address : eoa;
  const network = { caip2: evmChain.caip2, chainId: evmChain.chainIdDecimal, name: evmChain.label };
  const inputStyle = [styles.input, { color: theme.text, borderColor: theme.controlBorder, backgroundColor: theme.card }];

  const onSign = async () => {
    setError(null);
    const screened = screenProofChallenge(challenge, { signer: proving, typedSite: site });
    if (!screened.ok) {
      setError(screened.reason);
      return;
    }
    const auth = await requireLocalAuth(t('prompt.proof.sign'));
    if (!auth.ok) {
      setError(auth.message);
      return;
    }
    setBusy(true);
    try {
      let made: OwnershipProof;
      if (useSmart) {
        const bundle = await loadBundle(evmChain.caip2, evmChain.chainIdDecimal, accountIndex);
        if (!bundle || !aaAccountTypeSignsMessages(bundle.accountType)) {
          throw new Error('The smart-account settings changed; nothing was signed. Reopen this screen.');
        }
        // The OWNER key signs; signHashAsSmartAccount refuses unless the
        // owner's smart account is exactly the address shown.
        made = await signWith(EVM_CHAIN_ID, eoa, (owner) =>
          makeSmartAccountProof(bundle, owner, screened, smart.address, network),
        );
      } else {
        made = await signWith(EVM_CHAIN_ID, eoa, async (owner) => makeEoaProof(owner, screened, network));
      }
      setProof(made);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (proof) {
    const text = formatProofText(proof);
    return (
      <Screen style={screenStyle(theme)} layout={CONTENT}>
        <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Your proof</T></Text>
        <Row label="Address" value={proof.address} mono theme={theme} />
        <Row label="Network" value={t('proof.networkValue', { network: proof.network.name, chainId: proof.network.chainId })} theme={theme} />
        <Row
          label="Signed as"
          value={
            proof.kind === 'eoa'
              ? t('proof.signedAsEoa', { name: activeAccount?.name ?? tx('Your account') })
              : t(proof.erc6492 ? 'proof.signedAsSmartUndeployed' : 'proof.signedAsSmartDeployed', {
                  type: aaAccountTypeLabel((proof.accountType ?? 'kernel-v3.3') as AaAccountType),
                })
          }
          theme={theme}
        />
        <Row label="Message" value={proof.message} mono theme={theme} />
        <Row label="Signature" value={proof.signature} mono theme={theme} />
        <Text style={[styles.note, { color: theme.text }]}>{proofVerifyNote(proof)}</Text>
        <Button
          title={copied ? 'Copied ✓' : 'Copy proof'}
          onPress={async () => {
            await Clipboard.setStringAsync(text);
            setCopied(true);
          }}
        />
        <Button
          title="Share proof"
          variant="secondary"
          onPress={() => {
            Share.share({ message: text }).catch(() => undefined);
          }}
        />
        <Text style={[styles.note, { color: theme.textMuted }]}>
          <T>The proof contains no secret: only the message, your address and the signature. Copied
          text can be read by other apps.</T>
        </Text>
        <Button
          title="Sign another"
          variant="secondary"
          onPress={() => {
            setProof(null);
            setChallenge('');
            setSite('');
          }}
        />
      </Screen>
    );
  }

  return (
    <Screen style={screenStyle(theme)} layout={CONTENT} keyboardShouldPersistTaps="handled">
      <Text accessibilityRole="header" style={[styles.title, { color: theme.text }]}><T>Prove you own an address</T></Text>
      <Text style={[styles.note, { color: theme.text }]}>
        <T>Sign a challenge that someone gave you — a code from a support desk, an exchange or a
        verifier — or write your own statement. Anyone can then check the signature against your
        address. Signing costs nothing and moves no funds.</T>
      </Text>
      <WarningBox>
        Only sign challenges you hold yourself. Never paste something a stranger sends you. Logins to
        websites go through WalletConnect, where the wallet checks which site is asking; this screen
        refuses them unless you type the site yourself.
      </WarningBox>

      <Text accessibilityLabel={tx('Prove ownership of')} style={[styles.label, { color: theme.textMuted }]}><T>Prove ownership of</T></Text>
      <View style={styles.choiceRow}>
        <Button
          title={mode === 'eoa' ? '✓ This account' : 'This account'}
          variant={mode === 'eoa' ? 'primary' : 'secondary'}
          selected={mode === 'eoa'}
          onPress={() => setSignAs('eoa')}
          style={styles.flex}
        />
        {smart ? (
          <Button
            title={mode === 'smart' ? '✓ Smart account' : 'Smart account'}
            variant={mode === 'smart' ? 'primary' : 'secondary'}
            selected={mode === 'smart'}
            onPress={() => setSignAs('smart')}
            style={styles.flex}
          />
        ) : null}
      </View>
      <Row label={t('proof.onNetwork', { network: evmChain.label })} value={proving} mono theme={theme} />
      {smart === undefined ? (
        <Text style={[styles.note, { color: theme.textMuted }]}><T>Checking for a smart account…</T></Text>
      ) : useSmart ? (
        <Text style={[styles.note, { color: theme.textMuted }]}>
          {t('proof.smartNote', { type: aaAccountTypeLabel(smart.accountType), network: evmChain.label })}
        </Text>
      ) : null}

      <Text accessibilityLabel={tx('Challenge')} {...fieldLabel('challenge', 'Challenge').label} style={[styles.label, { color: theme.textMuted }]}><T>Challenge</T></Text>
      <TextInput
        {...fieldLabel('challenge', 'Challenge').input}
        value={challenge}
        onChangeText={(t) => {
          setChallenge(t);
          setError(null);
        }}
        placeholder={tx('Paste or type the challenge')}
        placeholderTextColor={theme.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        multiline
        style={[...inputStyle, styles.multiline, { fontFamily: mono }]}
      />
      <View style={styles.choiceRow}>
        <Button
          title="Paste"
          variant="secondary"
          onPress={async () => {
            const pasted = await Clipboard.getStringAsync().catch(() => '');
            setChallenge(pasted);
            setError(null);
          }}
          style={styles.flex}
        />
        <Button
          title="Write one for me"
          variant="secondary"
          onPress={() => {
            setChallenge(suggestedChallenge(proving));
            setError(null);
          }}
          style={styles.flex}
        />
      </View>

      <Text accessibilityLabel={tx('Site (only for a website sign-in message)')} {...fieldLabel('site', 'Site (only for a website sign-in message)').label} style={[styles.label, { color: theme.textMuted }]}><T>Site (only for a website sign-in message)</T></Text>
      <TextInput
        {...fieldLabel('site', 'Site (only for a website sign-in message)').input}
        value={site}
        onChangeText={(t) => {
          setSite(t);
          setError(null);
        }}
        placeholder="example.com"
        placeholderTextColor={theme.textMuted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        style={inputStyle}
      />

      {error ? <WarningBox>{error}</WarningBox> : null}
      {busy ? (
        <ActivityIndicator color={theme.accent} />
      ) : (
        <Button title="Sign proof" onPress={() => void onSign()} />
      )}
      <Text style={[styles.note, { color: theme.textMuted }]}>
        <T>What is signed is exactly the text above (EIP-191 personal message). You confirm with your
        fingerprint, face or device passcode first.</T>
      </Text>
    </Screen>
  );
}

/** The active chain's verified smart-account bundle, as WalletConnect loads it (no 7702 owner path). */
async function loadBundle(caip2: string, chainIdDecimal: string, accountIndex: number): Promise<AaClientBundle | null> {
  const config = await getAaConfig(caip2);
  if (!isAaConfigured(config)) return null;
  const endpoint = await getEndpoint(EVM_CHAIN_ID);
  if (!endpoint?.url) return null;
  return createAaClientFromConfig(config, { nodeUrl: endpoint.url, chainId: BigInt(chainIdDecimal), accountIndex });
}

function Row({
  label,
  value,
  mono: monoValue,
  theme,
}: {
  label: string;
  value: string;
  mono?: boolean;
  theme: Theme;
}) {
  // The label is translated when it is exactly an English table entry; the value is data and is shown as it is.
  const shownLabel = localize(label);
  return (
    <DetailRow
      look={ROW_LOOK}
      theme={theme}
      label={shownLabel}
      labelSpoken={{ accessibilityLabel: shownLabel }}
      value={value}
      mono={monoValue}
    />
  );
}

const CONTENT: ScreenLayout = { padding: layout.gutterForm, gap: 14 };

const styles = StyleSheet.create({
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: typeScale.title2.fontSize,
    fontWeight: typeScale.title2.fontWeight,
  },
  note: {
    fontSize: typeScale.footnote.fontSize,
    lineHeight: 19,
  },
  label: {
    fontSize: typeScale.caption.fontSize,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  value: {
    fontSize: typeScale.body.fontSize,
    fontWeight: '600',
  },
  row: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 8,
    gap: 3,
  },
  choiceRow: {
    flexDirection: 'row',
    gap: 10,
  },
  flex: {
    flex: 1,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 12,
    fontSize: typeScale.body.fontSize,
  },
  multiline: {
    minHeight: 110,
    textAlignVertical: 'top',
  },
});

/**
 * The look of this screen's rows: an upper-case label and a value at weight
 * 600, 3 points between them (the dApp approval sheet's Field draws the same).
 * The label entry is also the screen's form labels', so the look is made of
 * this stylesheet's entries. These rows show no second line under the value.
 */
const ROW_LOOK: DetailRowLook = {
  row: styles.row,
  divided: true,
  label: styles.label,
  value: styles.value,
  monoValue: [styles.value, monoValueStyle],
  sub: null,
};

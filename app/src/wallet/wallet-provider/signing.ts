// Signing and the approval target of the wallet provider (../WalletContext.tsx):
// useCommitAccounts holds the active account (the index signing reads and the
// approval gate's target), useSigning the two calls that open a key. Moved from
// WalletContext.tsx unchanged and called in the same places.
// The state setters and refs it receives from the provider are listed in its
// dependency arrays too; each keeps one identity for the provider's life, so
// no callback is made again and no effect runs again because of them.
import { useCallback, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { mnemonicToSeed } from '@shiba-wallet/core';
import type { DerivedAccount } from '@shiba-wallet/core';
import { chainByCaip2 } from '../chains';
import { importedKeyVault, PROMPTS, readPhrase, setApprovalTarget } from '../storage';
import {
  IMPORTED_KEY_EVM_ONLY,
  approvalTargetFor,
  assertAccountCanSign,
  importedSlotOf,
  isImportedAccountId,
} from '../account-ids';
import { importedKeyBytes, importedSignerFor } from '../imported-keys';
import { deriveSignerFor, type AccountsState } from '../accounts';

export function useCommitAccounts({
  setAccountsState,
}: {
  setAccountsState: Dispatch<SetStateAction<AccountsState | null>>;
}) {
  // signWith reads the active index through a ref so a signing call made
  // after a switch can never use a stale closure's index.
  const activeIndexRef = useRef(0);
  // The last committed list (the multisig store listener skips a commit
  // that would change nothing).
  const accountsRef = useRef<AccountsState | null>(null);
  const commitAccounts = useCallback((state: AccountsState | null) => {
    const active = state?.activeIndex ?? 0;
    activeIndexRef.current = active;
    accountsRef.current = state;
    // The approval gate opens the secret of the account that will sign
    // (./storage.ts): the phrase, the active imported account's key, or
    // nothing for a watch-only or multi-signature account (no key of this
    // wallet signs for it; signWith refuses it), so a device check while one
    // is active never opens the recovery phrase.
    setApprovalTarget(approvalTargetFor(active));
    setAccountsState(state);
  }, [setAccountsState]);

  return { activeIndexRef, accountsRef, commitAccounts };
}

export function useSigning({
  activeIndexRef,
}: {
  activeIndexRef: RefObject<number>;
}) {
  // Uses the key the reveal's approval prompt just opened (no second prompt).
  const revealImportedKey = useCallback(async (index: number) => {
    return importedKeyVault.read(importedSlotOf(index), PROMPTS.importedKeyReveal);
  }, []);

  const signWith = useCallback(
    async <T,>(
      chainId: string,
      expectAddress: string,
      fn: (account: DerivedAccount) => Promise<T>,
    ): Promise<T> => {
      // Feature 10: a watch-only account has no key anywhere in the wallet.
      // Refused FIRST, before the chain lookup and before anything is read
      // from secure storage, so no prompt is shown and nothing is opened.
      assertAccountCanSign(activeIndexRef.current);
      const chain = chainByCaip2(chainId);
      if (!chain) throw new Error(`Unknown chain ${chainId}`);
      const index = activeIndexRef.current;
      if (isImportedAccountId(index)) {
        // An imported account (ADR D9): its own key, from the imported-key
        // vault — the key the approval prompt just opened, or one system
        // prompt when it is protected. EVM chains only, and only if the key
        // controls exactly the prepared address (importedSignerFor). The
        // key bytes are zeroed after the operation; the hex string cannot
        // be (threat-model N-03, the same limit as the phrase).
        if (!chain.provider.chainId.startsWith('eip155:')) throw new Error(IMPORTED_KEY_EVM_ONLY);
        const hex = await importedKeyVault.read(importedSlotOf(index), PROMPTS.importedKeySign);
        const keyBytes = importedKeyBytes(hex);
        try {
          const account = importedSignerFor(chain.provider, keyBytes, expectAddress);
          return await fn(account);
        } finally {
          keyBytes.fill(0);
        }
      }
      // The phrase the approval prompt just opened, or (protected storage,
      // nothing held) one system prompt. Throws PhraseAccessError with a
      // plain-language message when it cannot be opened.
      const mnemonic = await readPhrase(PROMPTS.signFallback);
      if (!mnemonic) throw new Error('No wallet found in secure storage');
      const seed = mnemonicToSeed(mnemonic);
      try {
        // The active account's key, and only if it controls exactly the
        // address the operation was prepared for (see ./accounts.ts).
        const account = deriveSignerFor(chain.provider, seed, index, expectAddress);
        return await fn(account);
      } finally {
        seed.fill(0);
      }
    },
    [activeIndexRef],
  );

  return { revealImportedKey, signWith };
}

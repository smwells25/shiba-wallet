// Slice p34-14 (phase 34 item 14): the typed-data fixtures shared by
// check-wc.mjs and check-browser.mjs for the refusal of the two kinds of
// EIP-712 typed data that deployed contracts accept as a grant of power over
// an account (walletconnect.ts, DELEGATION_FRAMEWORK_TYPE).
//
// They are the real messages, not look-alikes:
//  - delegationFor(delegator) is a Delegation of MetaMask's delegation
//    framework (v1.3.0; github.com/MetaMask/delegation-framework at b4b8c41)
//    under the domain of its DelegationManager on Ethereum Sepolia, with two
//    of the caveats the phase 33 simulation signed (a total of 8 test USDC
//    and a fixed recipient; .local/p33/p33-5/03-delegation-threats.mjs, A0).
//  - sessionFor(account) is what Rhinestone's Smart Sessions (github.com/
//    erc7579/smartsessions at f5aaf86, deployed on Ethereum Sepolia) asks an
//    account to sign to enable a session, in the form of Rhinestone's own SDK
//    (rhinestonewtf/module-sdk at 7702d38, src/module/smart-sessions/
//    usage.ts lines 375-428): the broad session of the phase 33 simulation
//    (SudoPolicy on USDC.transfer, an OwnableValidator for the agent;
//    .local/p33/p33-5/02-smart-sessions-threats.mjs, B4), nonce 0.
//  - ON_CHAIN holds the digests the deployed contracts compute for these
//    fixtures, recorded on 2026-12-26 at Ethereum Sepolia block 12418021 by
//    keyless read-only eth_call on a public node: for the delegation,
//    toTypedDataHash(DelegationManager.getDomainHash(),
//    DelegationManager.getDelegationHash(d)) with the delegator set to the
//    test phrase's smart account (index 0) and to its regular account; for
//    the session, HashLib.multichainDigest built with the contract's
//    constants from SmartSession.getSessionDigest(permissionId, smart
//    account, session, ENABLE), which matched the wallet's hash of the
//    SignedSession struct. The suites themselves run offline.
//  - governance is the token-voting message of OpenZeppelin's Votes
//    (Votes.sol line 36 at v5.0.2, dbb6104), which shares the name
//    "Delegation" and must still be signed.

const w = (v) => BigInt(v).toString(16).padStart(64, '0');

export const DELEGATION_MANAGER_SEPOLIA = '0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3';
export const SMART_SESSION_SEPOLIA = '0x00000000008bDABA73cD9815d79069c247Eb4bDA';
export const USDC_SEPOLIA = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
export const AGENT = '0x000000000000000000000000000000000000a9e7';
export const DOMAIN4 = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

export const ON_CHAIN = {
  /** Delegator: the smart account (index 0) of the public BIP-39 test phrase. */
  delegationSmart: '0x6f7c8a12a29a4224a5c9a79b73d43795d0f16053286e10473c97c74e17a4350f',
  /** Delegator: that phrase's regular account 0x9858EfFD232B4033E47d90003D41EC34EcaEda94. */
  delegationRegular: '0xf6db74a24522437a60c13968ff77ad7749e56dd8e97664d552cad2c0e91eb563',
  /** Account: the smart account (index 0); chain 11155111; nonce 0. */
  session: '0xf9982e41b5be81b92c6cae62b798256ce5c4be0a16336dd54da1a1f50623887a',
};

export function delegationFor(delegator) {
  return {
    types: {
      EIP712Domain: DOMAIN4,
      Delegation: [
        { name: 'delegate', type: 'address' },
        { name: 'delegator', type: 'address' },
        { name: 'authority', type: 'bytes32' },
        { name: 'caveats', type: 'Caveat[]' },
        { name: 'salt', type: 'uint256' },
      ],
      Caveat: [{ name: 'enforcer', type: 'address' }, { name: 'terms', type: 'bytes' }],
    },
    primaryType: 'Delegation',
    domain: { name: 'DelegationManager', version: '1', chainId: 11155111, verifyingContract: DELEGATION_MANAGER_SEPOLIA },
    message: {
      delegate: AGENT,
      delegator,
      authority: '0x' + 'ff'.repeat(32),
      caveats: [
        // ERC20TransferAmountEnforcer: token, then the total (8 test USDC).
        { enforcer: '0xf100b0819427117EcF76Ed94B358B1A5b5C6D2Fc', terms: USDC_SEPOLIA.toLowerCase() + w(8_000_000n) },
        // AllowedCalldataEnforcer: offset 4, then the recipient word.
        { enforcer: '0xc2b0d624c1c4319760C96503BA27C347F3260f55', terms: '0x' + w(4) + w('0x00000000000000000000000000000000000050a1') },
      ],
      salt: '1',
    },
  };
}

export function sessionFor(account) {
  const actions = [{
    actionTargetSelector: '0xa9059cbb', // transfer(address,uint256)
    actionTarget: USDC_SEPOLIA,
    actionPolicies: [{ policy: '0x0000000000FEEc8D74e3143fBaBbca515358d869', initData: '0x' }], // SudoPolicy
  }];
  return {
    types: {
      EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }],
      PolicyData: [{ name: 'policy', type: 'address' }, { name: 'initData', type: 'bytes' }],
      ActionData: [{ name: 'actionTargetSelector', type: 'bytes4' }, { name: 'actionTarget', type: 'address' }, { name: 'actionPolicies', type: 'PolicyData[]' }],
      ERC7739Context: [{ name: 'appDomainSeparator', type: 'bytes32' }, { name: 'contentName', type: 'string[]' }],
      ERC7739Data: [{ name: 'allowedERC7739Content', type: 'ERC7739Context[]' }, { name: 'erc1271Policies', type: 'PolicyData[]' }],
      SignedPermissions: [
        { name: 'permitGenericPolicy', type: 'bool' },
        { name: 'permitAdminAccess', type: 'bool' },
        { name: 'ignoreSecurityAttestations', type: 'bool' },
        { name: 'permitERC4337Paymaster', type: 'bool' },
        { name: 'userOpPolicies', type: 'PolicyData[]' },
        { name: 'erc7739Policies', type: 'ERC7739Data' },
        { name: 'actions', type: 'ActionData[]' },
      ],
      SignedSession: [
        { name: 'account', type: 'address' },
        { name: 'permissions', type: 'SignedPermissions' },
        { name: 'sessionValidator', type: 'address' },
        { name: 'sessionValidatorInitData', type: 'bytes' },
        { name: 'salt', type: 'bytes32' },
        { name: 'smartSession', type: 'address' },
        { name: 'nonce', type: 'uint256' },
      ],
      ChainSession: [{ name: 'chainId', type: 'uint64' }, { name: 'session', type: 'SignedSession' }],
      MultiChainSession: [{ name: 'sessionsAndChainIds', type: 'ChainSession[]' }],
    },
    primaryType: 'MultiChainSession',
    domain: { name: 'SmartSession', version: '1' },
    message: {
      sessionsAndChainIds: [{
        chainId: '11155111',
        session: {
          account,
          permissions: {
            permitGenericPolicy: false,
            permitAdminAccess: false,
            ignoreSecurityAttestations: false,
            permitERC4337Paymaster: false,
            userOpPolicies: [],
            erc7739Policies: { allowedERC7739Content: [], erc1271Policies: [] },
            actions,
          },
          sessionValidator: '0x000000000013fdB5234E4E3162a810F54d9f7E98', // OwnableValidator
          // abi.encode(uint256 threshold 1, address[] [AGENT])
          sessionValidatorInitData: '0x' + w(1) + w(0x40) + w(1) + w(AGENT),
          salt: '0x' + w(9),
          smartSession: SMART_SESSION_SEPOLIA,
          nonce: '0',
        },
      }],
    },
  };
}

export const governance = {
  types: {
    EIP712Domain: [DOMAIN4[0], DOMAIN4[2], DOMAIN4[3]],
    Delegation: [{ name: 'delegatee', type: 'address' }, { name: 'nonce', type: 'uint256' }, { name: 'expiry', type: 'uint256' }],
  },
  primaryType: 'Delegation',
  domain: { name: 'Uniswap', chainId: 11155111, verifyingContract: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984' },
  message: { delegatee: AGENT, nonce: '0', expiry: '1900000000' },
};

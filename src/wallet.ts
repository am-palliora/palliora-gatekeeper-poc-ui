/**
 * MetaMask connect + client-side key derivation. No backend, no server
 * ever sees a private key: a fixed message is signed with the connected
 * EVM wallet, and chainsdk's own createAccount(..., AccountSourceType.DERIVED)
 * (the exact mechanism the Valorae reference app uses -- keccak256 the
 * signature, poseidon2 it into a 32-byte seed) turns that signature into a
 * deterministic Substrate keypair. Same wallet + same message always
 * re-derives the same keypair, so there's nothing to persist.
 *
 * Two distinct fixed messages derive two independent keypairs: `signer`
 * (sr25519, pays fees and signs every extrinsic) and `encAccount`
 * (ed25519, the AsymmetricHybrid result-decryption identity -- see
 * resultCipher.ts). Real per-user custody would want more than this, but
 * per-user identities are explicitly out of scope for this PoC (see the
 * chain repo's PLAN.md) -- one wallet maps to one fixed pair of derived
 * keys, same as the chain repo's single dev signer, just wallet-owned
 * instead of file-owned.
 */
import { createAccount, AccountSourceType, CryptoType, getBalance, formatPaliAmount, type KeyringPair } from "@palliora.org/chainsdk";

const SIGNER_MESSAGE = "palliora-gatekeeper-poc:signer:v1";
const ENC_ACCOUNT_MESSAGE = "palliora-gatekeeper-poc:encaccount:v1";

export interface DerivedIdentity {
  evmAddress: string;
  signer: KeyringPair;
  encAccount: KeyringPair;
}

declare global {
  interface Window {
    ethereum?: {
      request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
      on?: (event: string, handler: (...args: unknown[]) => void) => void;
    };
  }
}

export function hasMetaMask(): boolean {
  return typeof window !== "undefined" && !!window.ethereum;
}

function utf8ToHex(text: string): `0x${string}` {
  const bytes = new TextEncoder().encode(text);
  return ("0x" + Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("")) as `0x${string}`;
}

async function personalSign(evmAddress: string, message: string): Promise<`0x${string}`> {
  const sig = await window.ethereum!.request({
    method: "personal_sign",
    params: [utf8ToHex(message), evmAddress],
  });
  return sig as `0x${string}`;
}

/** Connects MetaMask, signs both fixed messages, and derives both keypairs. One MetaMask popup per message (2 total), both one-time per browser session -- the keypairs themselves are never cached, just re-derived. */
export async function connectAndDerive(): Promise<DerivedIdentity> {
  if (!hasMetaMask()) throw new Error("No EVM wallet found -- install MetaMask (or another window.ethereum provider) and reload.");

  const accounts = (await window.ethereum!.request({ method: "eth_requestAccounts" })) as string[];
  const evmAddress = accounts[0];
  if (!evmAddress) throw new Error("No account returned by the wallet");

  const signerSig = await personalSign(evmAddress, SIGNER_MESSAGE);
  const signer = await createAccount(signerSig, AccountSourceType.DERIVED, "gatekeeper-signer", CryptoType.SR25519, SIGNER_MESSAGE);

  const encSig = await personalSign(evmAddress, ENC_ACCOUNT_MESSAGE);
  const encAccount = await createAccount(encSig, AccountSourceType.DERIVED, "gatekeeper-encaccount", CryptoType.ED25519, ENC_ACCOUNT_MESSAGE);

  return { evmAddress, signer, encAccount };
}

export async function fetchBalance(address: string): Promise<{ raw: bigint; formatted: string }> {
  const balance = await getBalance(address);
  return { raw: balance.free, formatted: formatPaliAmount(balance.free) };
}

/**
 * Threshold-encrypts a compute input to the guardian group already
 * published in manifest.json -- ported from palliora-gatekeeper-poc-chain's
 * src/chain/threshold.ts, but keeping ONLY encryptForGroup(). Group
 * creation/caching (ensureGuardianGroup) isn't needed here: the group
 * already exists and is baked into the bundled manifest, and this UI never
 * creates a new one.
 */
import { testCrypt, gen_stretched_key, encrypt, hexToUint8Array } from "@palliora.org/chainsdk";
import type { GuardianGroupInfo } from "./config.js";

function stripHex(hex: string): string {
  return hex.startsWith("0x") ? hex.slice(2) : hex;
}

/** Threshold-encrypts `payload` to the guardian group. Returns the ThresholdHybrid cipher object (for `compute.cipher`) and the ciphertext bytes (for `compute.input.Inline.data`). */
export function encryptForGroup(payload: string, group: GuardianGroupInfo) {
  const { encoded: cyphtxt, ikm } = testCrypt(stripHex(group.tauParams), stripHex(group.aggKey));
  const toHex = (hex: string) => hex as `0x${string}`;
  const symKey = gen_stretched_key(hexToUint8Array(toHex(stripHex(ikm))));
  const { ciphertext, nonce } = encrypt(new TextEncoder().encode(payload), symKey);

  const cipher = {
    ThresholdHybrid: {
      threshold_params: {
        SilentThreshold: {
          td_params: Array.from(hexToUint8Array(toHex(stripHex(cyphtxt)))),
          pk_bytes: Array.from(hexToUint8Array(toHex(stripHex(group.groupPk)))),
          tau_params: Array.from(hexToUint8Array(toHex(stripHex(group.tauParams)))),
        },
      },
      symmetric_params: { ChaCha20Poly1305: { nonce: Array.from(nonce) } },
    },
  };

  return { cipher, ciphertext: Array.from(ciphertext) };
}

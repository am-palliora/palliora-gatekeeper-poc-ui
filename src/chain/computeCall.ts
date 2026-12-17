/**
 * Calls a compute artefact and returns its decoded result -- ported from
 * palliora-gatekeeper-poc-chain's src/chain/computeCall.ts. Always a fresh
 * Active agreement; re-registers a fresh program Dormant contract before
 * every call (see that repo's own header comment for why -- a specific
 * program contract can go stale even shortly after publishing).
 *
 * One change from the Node version: hexToBytes uses chainsdk's own
 * hexToUint8Array instead of Buffer.from(...), since Buffer doesn't exist
 * in a browser and nothing here should assume it does.
 */
import { dataContract, createAgreement, buildFee, buildComputeMetadata, estimateMinFee, fromAtomicPaliAmount, getApi, scanForBlockEvent, fetchAndDecodeExtrinsic, generateRandomBytes, hexToUint8Array, type KeyringPair } from "@palliora.org/chainsdk";
import { config } from "./config.js";
import { encryptForGroup } from "./threshold.js";
import { resolveGuardianNodePubkey, buildResultCipher, decryptResult } from "./resultCipher.js";

/** Fired at most twice per compute call (submit, settle). Never thrown from; callers don't await it. */
export type ProgressFn = (line: string) => void;

async function refreshProgramContract(signer: KeyringPair, guardian: string, key: string, url: string): Promise<string> {
  const stored = await dataContract(
    { url, guardians: [guardian], fee: { amount: config.storeUsagePrice, computeRate: "0" }, metadata: { name: key, description: `Fresh registration for ${key}`, storeType: "Executable" } },
    signer,
  );
  if (!stored.agreementId) throw new Error(`Fresh program registration for "${key}" did not emit AgreementCreated`);
  return stored.agreementId;
}

export interface ComputeCallResult {
  agreementId: string;
  submitBlock: number;
  submitTxHash: string;
  settleBlock: number;
  content: string;
  programContractId?: string;
  inputAgreementId?: string;
}

function hexToBytes(raw: unknown): Uint8Array {
  if (typeof raw === "string" && /^0x[0-9a-f]+$/i.test(raw)) {
    return hexToUint8Array(raw.slice(2) as `0x${string}`);
  }
  return new Uint8Array();
}

async function pollResult(api: any, agreementId: string, fromBlock: number, encAccount: KeyringPair, nodePubKey: Uint8Array): Promise<{ settleBlock: number; content: string }> {
  const match = await scanForBlockEvent(
    api,
    {
      predicate: async (block: any, _e: any, phase: any) => {
        if (!block || !phase.isApplyExtrinsic) return false;
        const ext = block.block.extrinsics[phase.asApplyExtrinsic.toNumber()];
        if (ext?.method?.section?.toLowerCase() !== "compute" || ext?.method?.method?.toLowerCase() !== "result") return false;
        return ext.method.args[0]?.toHex?.() === agreementId;
      },
    },
    fromBlock,
    config.resultTimeoutBlocks,
  );
  const { decoded } = await fetchAndDecodeExtrinsic(match.blockNumber, match.extrinsicIndex ?? 0);
  const method = decoded.method as any;
  const resultCiphertext = hexToBytes(method.args.contract?.compute?.input?.Inline?.data);
  const resultNonce = hexToBytes(method.args.contract?.compute?.cipher?.AsymmetricHybrid?.symmetricParams?.ChaCha20Poly1305?.nonce);
  const content = decryptResult(resultCiphertext, resultNonce, encAccount, nodePubKey);
  return { settleBlock: match.blockNumber, content };
}

/** Calls an artefact whose input carries no secret -- Plaintext input cipher, Dormant input registered then referenced. */
async function callPlaintextArtefact(signer: KeyringPair, encAccount: KeyringPair, guardian: string, programContractId: string, payload: string, onProgress?: ProgressFn): Promise<ComputeCallResult> {
  const api = await getApi();
  const input = await dataContract(
    { data: payload, guardians: [guardian], fee: { amount: config.storeUsagePrice, computeRate: "0" }, metadata: { name: "ui-call-input", description: "UI tool/LLM call input", storeType: "Dataset" } },
    signer,
  );
  if (!input.agreementId) throw new Error("Input Dormant contract did not emit AgreementCreated");

  const nodePubKey = await resolveGuardianNodePubkey(guardian);
  const resultNonce = generateRandomBytes(12);
  const resultCipher = buildResultCipher(encAccount.publicKey, nodePubKey, resultNonce);

  const floor = await estimateMinFee({ computeRate: config.computeRate, inputContractId: input.agreementId });
  const amount = fromAtomicPaliAmount(floor.minFee * 4n);
  const computeStep = {
    cipher: "Plaintext",
    computerIndices: [0],
    ...buildFee({ amount, computeRate: config.computeRate }),
    deadline: 0,
    confidentiality: { Trusted: 0 },
    feeFunction: null,
    input: { ContractId: { id: input.agreementId } },
    program: { ContractId: { id: programContractId } },
    metadata: buildComputeMetadata({ name: "ui-call", description: "UI tool/LLM call", storeType: "Other" }),
  };
  const run = await createAgreement(
    { contractType: "Active", guardians: [guardian], preCheck: null, compute: computeStep, postCheck: null, resultCipher } as any,
    signer,
  );
  if (!run.agreementId) throw new Error("createAgreement did not emit AgreementCreated -- guardian rejected the offer");

  onProgress?.("Waiting for the guardian network to respond...");
  const { settleBlock, content } = await pollResult(api, run.agreementId, run.blockNumber + 1, encAccount, nodePubKey);
  onProgress?.("Got a response, decrypting it...");
  return { agreementId: run.agreementId, submitBlock: run.blockNumber, submitTxHash: run.hash, settleBlock, content, programContractId, inputAgreementId: input.agreementId };
}

/** Calls an artefact whose input carries a real secret -- ThresholdHybrid input cipher, hand-built Active agreement, AsymmetricHybrid result cipher. */
async function callThresholdArtefact(signer: KeyringPair, encAccount: KeyringPair, programContractId: string, payload: string, onProgress?: ProgressFn): Promise<ComputeCallResult> {
  const api = await getApi();
  const group = config.manifest.guardianGroup;
  const { cipher, ciphertext } = encryptForGroup(payload, group);

  const nodePubKey = await resolveGuardianNodePubkey(group.guardians[0]);
  const resultNonce = generateRandomBytes(12);
  const resultCipher = buildResultCipher(encAccount.publicKey, nodePubKey, resultNonce);

  const computeStep = {
    cipher,
    computerIndices: group.guardians.map((_, i) => i),
    ...buildFee({ amount: "0.3", computeRate: config.computeRate }),
    deadline: 0,
    confidentiality: { Trusted: 0 },
    feeFunction: null,
    input: { Inline: { data: ciphertext } },
    program: { ContractId: { id: programContractId } },
    metadata: buildComputeMetadata({ name: "ui-llm-call", description: "UI LLM call (threshold-encrypted)", storeType: "Other" }),
  };

  const run = await createAgreement(
    { contractType: "Active", guardians: group.guardians, preCheck: null, compute: computeStep, postCheck: null, resultCipher } as any,
    signer,
  );
  if (!run.agreementId) throw new Error("createAgreement did not emit AgreementCreated -- a guardian rejected the offer");

  onProgress?.("Waiting for the guardian network to respond...");
  const { settleBlock, content } = await pollResult(api, run.agreementId, run.blockNumber + 1, encAccount, nodePubKey);
  onProgress?.("Got a response, decrypting it...");
  return { agreementId: run.agreementId, submitBlock: run.blockNumber, submitTxHash: run.hash, settleBlock, content, programContractId };
}

/** Calls the artefact registered under `key` in the bundled manifest with `payload` (a JSON string), dispatching on its declared cipher. */
async function callArtefactOnce(signer: KeyringPair, encAccount: KeyringPair, guardian: string, key: string, payload: string, onProgress?: ProgressFn): Promise<ComputeCallResult> {
  const artefact = config.manifest.artefacts[key];
  if (!artefact) throw new Error(`No artefact registered for key "${key}" in manifest.json`);

  const programContractId = await refreshProgramContract(signer, guardian, key, artefact.url);

  if (artefact.cipher === "ThresholdHybrid") {
    return callThresholdArtefact(signer, encAccount, programContractId, payload, onProgress);
  }
  return callPlaintextArtefact(signer, encAccount, guardian, programContractId, payload, onProgress);
}

/** Retries the whole call (not just the tx) on any submission failure -- a fresh attempt re-does refreshProgramContract too, so stale pool state from a failed attempt doesn't carry over. */
export async function callArtefact(signer: KeyringPair, encAccount: KeyringPair, guardian: string, key: string, payload: string, onProgress?: ProgressFn, retries = 3): Promise<ComputeCallResult> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await callArtefactOnce(signer, encAccount, guardian, key, payload, onProgress);
    } catch (err) {
      lastErr = err;
      if (attempt === retries) break;
      const delayMs = 2000 * 2 ** attempt;
      onProgress?.(`Submission failed (attempt ${attempt + 1}/${retries + 1}), retrying in ${delayMs}ms...`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

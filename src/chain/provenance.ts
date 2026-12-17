/**
 * Publishes a finished turn's provenance record as a sealed (ThresholdHybrid
 * -encrypted) Dormant "Dataset" DA entry -- ported verbatim from
 * palliora-gatekeeper-poc-chain's src/chain/provenance.ts.
 */
import { submitTEDataWithCipher, registerDataAgreement, type KeyringPair } from "@palliora.org/chainsdk";
import { config } from "./config.js";

export interface PublishedProvenance {
  agreementId: string;
  submitBlock: number;
  submitTxHash: string;
}

function stripHex(hex: string): string {
  return hex.startsWith("0x") ? hex.slice(2) : hex;
}

export async function publishProvenance(signer: KeyringPair, record: unknown): Promise<PublishedProvenance> {
  const group = config.manifest.guardianGroup;
  const data = JSON.stringify(record);

  const { ref, cipher } = await submitTEDataWithCipher(signer, data, group.guardians, stripHex(group.tauParams), stripHex(group.aggKey), stripHex(group.groupPk));
  const registered = await registerDataAgreement(signer, {
    ref,
    guardians: group.guardians,
    fee: { amount: config.storeUsagePrice },
    cipher,
    metadata: {
      name: "gatekeeper-provenance",
      description: "Finished provenance record for one gatekeeper turn",
      storeType: "Dataset",
      groupId: group.groupId,
    },
  } as any);

  if (!(registered as any).agreementId) throw new Error("Provenance DA registration did not emit AgreementCreated");
  return { agreementId: (registered as any).agreementId, submitBlock: (registered as any).blockNumber, submitTxHash: (registered as any).hash };
}

/**
 * Every on-chain step in this PoC is a compute agreement (an Active
 * contract), so unlike palliora-workbench-adapter/direct-ui's
 * provenanceLinks.ts (which also links transactions, accounts, guardians,
 * artefacts, data) this only ever needs one link shape.
 */
import { config } from "./config.js";

export function contractLink(agreementId: string): string {
  return config.explorerBaseUrl + config.explorerContractPath.replace("{{id}}", agreementId);
}

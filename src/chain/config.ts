/**
 * Browser-side config -- mirrors palliora-gatekeeper-poc-chain's
 * src/chain/config.ts, but reads from Vite's import.meta.env instead of
 * process.env (there is no process here), and `init()`s the SDK directly
 * rather than going through initPalliora()'s Node-oriented wrapper.
 *
 * Everything below ends up inlined into the client bundle at build time --
 * there is no server to keep anything secret from a page visitor. That's
 * fine for public, non-secret config like pallioraWs or the artefact
 * manifest. It deliberately does NOT include the OpenRouter API key or
 * the mock API key -- those are real/paid-ish secrets a visitor's own
 * browser must supply and own, never the bundle. See settings.ts (the
 * Settings panel, localStorage-backed) for those.
 */
import { init } from "@palliora.org/chainsdk";
import manifest from "../manifest.json";
import checkpoint1Rego from "../policy/checkpoint1.rego?raw";
import checkpoint2Rego from "../policy/checkpoint2.rego?raw";
import publishedPolicyDA from "../policy/published-da.json";

export interface GuardianGroupInfo {
  groupId: string;
  groupPk: string;
  tauParams: string;
  aggKey: string;
  guardians: string[];
}

export interface ManifestArtefact {
  programContractId: string;
  url: string;
  cipher: "Plaintext" | "ThresholdHybrid";
}

export interface Manifest {
  artefacts: Record<string, ManifestArtefact>;
  guardianGroup: GuardianGroupInfo;
}

const env = import.meta.env;

export const config = {
  pallioraWs: env.VITE_PALLIORA_WS ?? "wss://staging.manas-rpc.palliora.org",
  debug: env.VITE_DEBUG === "true",
  storeUsagePrice: env.VITE_STORE_USAGE_PRICE ?? "0.05",
  computeRate: env.VITE_COMPUTE_RATE ?? "0.00001",
  resultTimeoutBlocks: Number(env.VITE_RESULT_TIMEOUT_BLOCKS ?? 300),
  authServiceUrl: env.VITE_AUTH_SERVICE_URL ?? "http://13.219.218.134:3000",
  // Mirrors palliora-workbench-adapter's src/config.ts EXPLORER_* vars --
  // every step here is a compute agreement, so only the contract path is
  // needed (no transaction/{{block}}-{{index}} link, since computeCall.ts
  // never surfaces an extrinsic index, only agreementId/block/txHash).
  explorerBaseUrl: env.VITE_EXPLORER_BASE_URL ?? "https://staging.manas.palliora.org",
  explorerContractPath: env.VITE_EXPLORER_CONTRACT_PATH ?? "/compute-contract/{{id}}",
  awsRegion: env.VITE_AWS_REGION ?? "us-east-1",
  awsS3Bucket: env.VITE_AWS_S3_BUCKET ?? "palliora-storage",
  guardianNodePubkeys: JSON.parse(env.VITE_GUARDIAN_NODE_PUBKEYS ?? "{}") as Record<string, string>,

  manifest: manifest as Manifest,
  policy: { checkpoint1: checkpoint1Rego, checkpoint2: checkpoint2Rego },
  policyDA: publishedPolicyDA as {
    checkpoint1: { agreementId: string; submitBlock: number; submitTxHash: string; publishedAt: string };
    checkpoint2: { agreementId: string; submitBlock: number; submitTxHash: string; publishedAt: string };
  },
};

let initDone = false;

/** Idempotent -- call before any chain operation. Does not connect by itself; getApi() does that lazily. */
export function ensureSdkInit() {
  if (initDone) return;
  init({
    pallioraWs: config.pallioraWs,
    pallioraRpcUrl: config.pallioraWs,
    debug: config.debug,
    authServiceUrl: config.authServiceUrl,
    awsRegion: config.awsRegion,
    awsS3Bucket: config.awsS3Bucket,
  });
  initDone = true;
}

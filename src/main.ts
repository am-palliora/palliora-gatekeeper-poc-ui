import "./style.css";
import manifest from "./manifest.json";

const log = (msg: string) => {
  const el = document.querySelector<HTMLPreElement>("#log")!;
  el.textContent += msg + "\n";
  console.log(msg);
};

document.querySelector<HTMLDivElement>("#app")!.innerHTML = `
  <h1>chainsdk browser spike</h1>
  <pre id="log" style="white-space: pre-wrap; font-family: monospace;"></pre>
`;

async function main() {
  log("[spike] importing @palliora.org/chainsdk...");
  const sdk = await import("@palliora.org/chainsdk");
  log("[spike] import OK, exports: " + Object.keys(sdk).length);

  sdk.init({
    pallioraWs: "wss://staging.manas-rpc.palliora.org",
    pallioraRpcUrl: "wss://staging.manas-rpc.palliora.org",
    costEstimatorUrl: "",
    authServiceUrl: "",
    awsRegion: "",
    awsS3Bucket: "",
  });
  log("[spike] init() OK");

  log("[spike] calling getApi() against staging...");
  const api = await sdk.getApi();
  log("[spike] getApi() OK");

  const header = await (api as any).rpc.chain.getHeader();
  log("[spike] current block: " + header.number.toNumber());

  log("[spike] generating random bytes (waitReady + wasm-crypto)...");
  const bytes = sdk.generateRandomBytes(32);
  log("[spike] generateRandomBytes OK, length=" + bytes.length);

  log("[spike] exercising heavy threshold crypto (BLS/testCrypt + ChaCha20Poly1305)...");
  const t0 = performance.now();
  const enc = sdk.encryptToGuardianGroup(manifest.guardianGroup, "browser spike payload " + Date.now());
  const ms = Math.round(performance.now() - t0);
  log(`[spike] encryptToGuardianGroup OK in ${ms}ms, ciphertext bytes=${enc.input.Inline.data.length}`);

  log("[spike] ALL CHECKS PASSED");
}

main().catch((err) => {
  log("[spike] FAILED: " + (err?.stack || err));
});

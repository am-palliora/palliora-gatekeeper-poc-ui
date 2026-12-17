import puppeteer from "puppeteer";

const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage();
page.setDefaultTimeout(0);

page.on("console", (msg) => console.log(`[console.${msg.type()}] ${msg.text()}`));
page.on("pageerror", (err) => console.log(`[pageerror] ${err}`));

// Fake MetaMask: eth_requestAccounts returns a fixed fake address,
// personal_sign returns a fixed fake signature regardless of message.
// createAccount(DERIVED) only hashes the signature bytes -- it never
// verifies the signature is cryptographically valid for the address --
// so this is sufficient to exercise the real derivation + full on-chain
// flow end to end.
await page.evaluateOnNewDocument(() => {
  window.ethereum = {
    request: async ({ method }) => {
      if (method === "eth_requestAccounts") return ["0x000000000000000000000000000000000000AA"];
      if (method === "personal_sign") return "0x" + "cd".repeat(65);
      throw new Error("unexpected method " + method);
    },
  };
});

await page.goto("http://127.0.0.1:4173/", { waitUntil: "networkidle0" });

console.log(">>> clicking Connect Wallet");
await page.click("#connect-btn");
await page.waitForSelector("#run-btn", { timeout: 30000 });
console.log(">>> connected, waiting for balance to populate");
await page.waitForFunction(() => document.body.innerText.includes("PALI"), { timeout: 30000 });
console.log(">>> balance panel text:", await page.$eval(".panel", (el) => el.innerText));

console.log(">>> clicking Run");
await page.click("#run-btn");

// Poll the page's rendered state until the run finishes (success or error),
// printing new step/note lines as they appear. A full turn can take several
// minutes (up to ~10 real on-chain settlements).
let lastLen = 0;
const deadline = Date.now() + 15 * 60 * 1000;
while (Date.now() < deadline) {
  const text = await page.evaluate(() => document.body.innerText);
  if (text.length !== lastLen) {
    console.log("--- UI snapshot ---\n" + text + "\n--- end snapshot ---");
    lastLen = text.length;
  }
  if (text.includes("BLOCKED:") || text.includes("Allowed through checkpoint 2") || text.includes("class=\"blocked\"")) {
    // result panel rendered
    const hasResult = await page.evaluate(() => document.body.innerText.includes("Result"));
    if (hasResult) break;
  }
  const runBtnText = await page.$eval("#run-btn", (el) => el.textContent).catch(() => "");
  if (runBtnText === "Run") break; // finished (success or error) -- button re-enabled
  await new Promise((r) => setTimeout(r, 5000));
}

console.log("=== FINAL PAGE TEXT ===");
console.log(await page.evaluate(() => document.body.innerText));

await browser.close();

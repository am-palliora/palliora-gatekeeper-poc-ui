# Palliora Gatekeeper PoC — UI — Plan

A no-middleware browser UI for `palliora-gatekeeper-poc-chain`: a pure
static frontend, no backend server of any kind. The browser connects a
wallet, derives its own signing/decryption keys, talks directly to the
Palliora chain, and runs the full 9-step gatekeeper flow itself.

See the chain repo's `HOW-IT-WORKS.md` for what the 9-step flow actually
does; this repo is purely the UI layer on top of it.

## Why "no middleware" is a real deviation, not the default

The only existing Palliora+browser precedent in this workspace (the
Valorae reference app) explicitly does the opposite: *"For browser apps,
proxy chain calls through the backend — do not import the SDK directly in
browser bundles."* That's a deliberate, documented choice there, not an
oversight. Building without a backend here is intentional and scoped
around two consequences that choice creates:

1. **Key custody.** With no backend, the signer + result-decryption
   keypairs have to live in the browser. Resolved by wallet connect (see
   below) rather than an embedded shared key.
2. **SDK portability.** `@palliora.org/chainsdk` was never built with a
   browser target in mind. Confirmed via a real spike (below) that it
   works anyway, at least for everything this UI needs — Valorae's
   caution turned out to be conservative, not a hard wall, for this
   SDK version.

## Key decisions (from scoping)

- **No backend, period.** Static site, deployable to any static host.
- **Wallet**: MetaMask only for v1 (Magic Link needs a server-side OTP
  secret, which would be a backend by another name — explicitly deferred).
- **Key derivation**: Valorae's pattern — sign a fixed message with the
  EVM wallet, derive a Substrate keypair via keccak256 → poseidon2. A
  second fixed message derives a separate keypair for `encAccount`
  (AsymmetricHybrid result decryption). Neither key ever leaves the
  browser or gets sent anywhere.
- **Funding**: user funds their own derived address manually (UI shows
  the address + live balance + instructions). No embedded faucet key.
- **Scope**: full interactive demo — type an ask, watch all 9 on-chain
  steps progress live, see the final answer and the provenance/policy DA
  citations. Not just a read-only history viewer (though a history tab
  reading past runs from `localStorage` may be added later, low priority).

## Stage 1 spike — DONE, result: GO

Before committing to this architecture at all, confirmed the single
biggest unknown: does `@palliora.org/chainsdk` actually work in a real
browser, not just bundle without erroring. Ran a headless-Chromium check
(Puppeteer) against a Vite production build:

- `import("@palliora.org/chainsdk")` bundles and loads (`fs`/`path`/
  `assert` get externalized by Vite with a warning, but nothing in the
  browser code path actually calls them — confirmed by nothing throwing).
- `sdk.init({ pallioraWs: ... })` + `getApi()` connects to the real
  `wss://staging.manas-rpc.palliora.org` from the browser and reads a
  live block number.
- WASM crypto works: `generateRandomBytes` (trivial) and, more
  importantly, `encryptToGuardianGroup` — the real BLS/`SilentThreshold`
  pairing math plus ChaCha20-Poly1305, run against
  `palliora-gatekeeper-poc-chain`'s actual live guardian group — completed
  in **321ms** with no errors.

**Conclusion: "no middleware" is viable.** Nothing here forces a fallback
to the Valorae proxy pattern. The spike code lives in `src/main.ts`
currently (to be replaced by the real app in Stage 3) and
`src/manifest.json` (a copy of the chain repo's, used only to exercise
real crypto against a real group — will be replaced by a fetched/bundled
copy kept in sync, see Stage 3).

## What gets ported from `palliora-gatekeeper-poc-chain`

`src/dispatcher.ts` and `src/chain/*.ts`'s actual logic (the 9-step loop,
`callArtefact`, `evaluatePolicy`, `applyAction`, `executeToolBatch`,
`publishProvenance`) is portable close to as-is. The seams that change:

- `node:fs` reads of `policy/*.rego`, `manifest.json`, `policy/published-da.json`
  become bundled/fetched static assets (none of it is secret — policy text
  and manifest references are meant to be public anyway).
- `initPalliora()` / `getEncAccount()` / `selectGuardian()` swap from
  reading `.env`/keyfiles to the wallet-derived keypairs.
- `node:crypto`'s `randomUUID` → the browser's native `crypto.randomUUID()`.
- The mock company API's bearer secret and the real OpenRouter API key:
  resolved (see Secrets below) — entered by the user into a Settings
  panel, stored only in `localStorage`, never bundled.

## Staged build

1. **Spike** — confirm chainsdk works in a real browser at all. **Done,
   GO** (see above).
2. **Wallet + funding UI** — MetaMask connect, derive both keypairs
   (signer + encAccount) via the fixed-message/keccak256/poseidon2
   pattern, show derived address + live balance + funding instructions.
   **Done** (`src/wallet.ts`, wired into `src/main.ts`).
3. **Port the 9-step flow** — **Done** (`src/dispatcher.ts`, ported from
   the chain repo's `runTask`, accepting wallet-derived `signer`/
   `encAccount`/`guardian` instead of reading `.env`). Verified with a
   real, full end-to-end run from a headless browser against staging:
   all ~10 on-chain agreements settled, checkpoint1 trimmed the tool
   result, checkpoint2 allowed it through, and the final answer came back
   coherent, citing real agreement IDs/blocks.
4. **Live progress UI** — **Done** (`src/main.ts`'s `onEvent` handler
   renders a live step list with per-step agreementId/block as each
   settles).
5. **Provenance display + polish** — **Done**: final answer, expandable
   panel citing `checkpoint1`/`checkpoint2` decisions and `policy_da` /
   `provenance_da`, dark styling (`src/style.css`).

## Secrets: Settings panel, not the bundle

With no backend, the OpenRouter API key (real, paid) and the mock
company-API key can't be baked into a publicly-hosted build — anyone who
loads the page could pull them straight out of the JS bundle and spend
against the real account. Resolved: a Settings panel
(`src/settings.ts` + the panel in `src/main.ts`) lets each visitor paste
their own OpenRouter API key, stored only in that browser's
`localStorage`. It is never part of the built bundle and never sent
anywhere except inline in the threshold-encrypted payload this browser
sends on-chain for the `llm-proxy` artefact calls. The mock company API
is lower-stakes (it only ever serves synthetic demo data), so its
base URL/key ship as public build defaults but remain overridable in the
same panel.

## Hosting

Deployed to Netlify (static site, `netlify.toml` → `npm run build` →
`dist/`): **https://palliora-gatekeeper-poc.netlify.app**. The deployed
build's env vars set only the low-stakes mock-API defaults — no
`VITE_OPENROUTER_API_KEY` is set anywhere in the Netlify build, so the
real key only ever exists in whichever browser's `localStorage` a user
puts it in via Settings. Local dev uses `.env.local` (gitignored, copy
`.env.local.example`) for convenience, including a real key for testing —
that file is never deployed.

**Real incident, 2026-12-22**: `netlify deploy --prod --dir=dist` does NOT
just upload `dist/` as-is — by default it runs `netlify.toml`'s own
`command = "npm run build"` internally first, using whatever `.env.local`
exists on disk AT DEPLOY TIME, and overwrites `dist/` with that result
before uploading. A manually-verified-clean local build is worthless
protection against this: restoring `.env.local` (for local dev
convenience) and then running `netlify deploy` in the same breath baked
the real OpenRouter key into a production bundle that was briefly live at
the real URL, confirmed by fetching the deployed JS and grepping for the
key. Always deploy with `--no-build` once `dist/` has been built and
grepped clean locally -- that flag is what actually guarantees Netlify
uploads the exact files you checked, nothing rebuilt in between.

## Out of scope (for now)

Magic Link auth, an embedded faucet, a backend of any kind, persistent
cross-device history (no DB — `localStorage` only, tied to one browser).

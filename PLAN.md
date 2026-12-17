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
- The mock company API's bearer secret (`config.mockApiKey`) — still
  undecided whether to embed client-side (same demo tradeoff as the keys,
  lower stakes since it only gates fake demo data) — ask before Stage 3.

## Staged build

1. **Spike** — confirm chainsdk works in a real browser at all. **Done,
   GO** (see above).
2. **Wallet + funding UI** — MetaMask connect, derive both keypairs
   (signer + encAccount) via the fixed-message/keccak256/poseidon2
   pattern, show derived address + live balance + funding instructions.
   No chain writes yet.
3. **Port the 9-step flow** — get one full scenario running end-to-end
   from the browser, reusing the chain repo's dispatcher logic with the
   seams above swapped in. Resolve the mock-API-secret question first.
4. **Live progress UI** — stream step-by-step status (which of the 9
   steps is running, artefact name + agreementId as each settles) instead
   of a single blocking call. A full turn takes minutes; the tab must stay
   open, there's no server-side job to resume if it's closed.
5. **Provenance display + polish** — final answer, expandable panel citing
   `policy_da` / `provenance_da`, basic styling.

## Out of scope (for now)

Magic Link auth, an embedded faucet, a backend of any kind, persistent
cross-device history (no DB — `localStorage` only, tied to one browser).

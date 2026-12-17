# Palliora Gatekeeper PoC — UI

A no-middleware browser UI for
[`palliora-gatekeeper-poc-chain`](https://github.com/am-palliora/palliora-gatekeeper-poc-chain):
pure static frontend, no backend server. The browser connects a wallet,
derives its own keys, and talks directly to the Palliora chain.

See `PLAN.md` for scope, key decisions, and staged build status.

## Setup

Needs `palliora-sdk` built as a sibling directory (same as every other
consumer in this workspace — see the workspace root `CLAUDE.md`):

```bash
cd ../palliora-sdk && npm install --legacy-peer-deps && npm run build && cd -
npm install --legacy-peer-deps
cp .env.local.example .env.local   # fill in for local dev convenience, see below
npm run dev
```

Open the app, connect MetaMask, and paste an OpenRouter API key into the
Settings panel (stored only in that browser's `localStorage` — see
"Secrets" below). `.env.local` is only a local-dev convenience for the
non-secret chain config (`VITE_PALLIORA_WS`, etc.) and the low-stakes
mock-API defaults; it's gitignored and never deployed.

## Secrets

There is no backend, so nothing here can keep a secret from a page
visitor — the OpenRouter API key is a real, paid credential and must
never be baked into a publicly-hosted build. It's entered per-browser via
the Settings panel instead (`src/settings.ts`), stored only in
`localStorage`. See `PLAN.md`'s "Secrets" section for the full reasoning.

## Hosting

Live at **https://palliora-gatekeeper-poc.netlify.app** (Netlify, static
site via `netlify.toml`). The deployed build has no OpenRouter key baked
in anywhere — only the low-stakes mock-API defaults are set as Netlify
env vars. See `PLAN.md`'s "Hosting" section.

## Status

All 5 staged-build steps in `PLAN.md` are done. A full real turn (wallet
connect → ~10 on-chain agreements → final answer) has been verified
end-to-end against staging from a headless browser.

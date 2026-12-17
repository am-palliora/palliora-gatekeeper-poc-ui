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
npm run dev
```

## Status

Stage 1 (browser-portability spike) is done — see `PLAN.md`. `src/main.ts`
is currently that spike, not the real app yet.

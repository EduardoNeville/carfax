# AGENTS.md — editing this hosted repo

This repo is a hosted Openoid stand-in server, not a from-scratch build. Facts live in `BRIEF.md` (hosting contract + discovery metadata), `UPSTREAM.md` (historical reverse-engineering brief and input specs) and `README.md` (quickstart, measured gaps).

## Commands
- `node --check handler.mjs server.mjs lib/tools.mjs` and `node --check endpoints/*.mjs`
- `node test/smoke.mjs` — live NHTSA smoke test; must exit 0 and print `300 ok` (30–60 s)
- `node test/contract.mjs` — offline HTTP contract test against a spawned local server; prints `contract ok`
- `node test/cache.mjs` — offline history cache test (single-flight, LRU 100 URLs, 6-hour TTL); prints `cache ok`
- contract check on a running server: `GET /health`, `GET /openapi.json`, one `POST /v1/run` fixture (see `BRIEF.md`)

## Never change
- Endpoint ids (`carfax--~<operation>`): they are the `ENDPOINTS`/`HANDLERS` keys and the gateway maps canonical ids to them. Do not rename or reorder without coordinating the gateway registry rebuild.
- `PROVIDER.id` (`carfax`) and the provider row fields; `input` schemas (flattened from the `{queryParams}`/`{body}` wrapper in each endpoint module) and input field names, which the gateway registry copies verbatim.
- Response envelope `{ok:true,endpoint,data}` / `{ok:false,error:{code,message}}`, the 20 s handler timeout, and the `/health`, `/openapi.json` shapes.
- Upstream provenance: keyless NHTSA only, no CARFAX scraping, no keys, no payment, no bypassing robots/ToS, no new upstream origins without updating `BRIEF.md`.

## Rules
- Node 22 built-ins only; zero npm dependencies; no install step.
- CARFAX-only fields stay `null`/`[]` and are named in `gaps`; never invent listings, prices, dealers, photos or history.
- Keep the 6-hour history cache (LRU 100 URLs, single-flight) and the per-fetch timeouts; don't add retries inside handlers.
- Keep the input parameter names from `UPSTREAM.md`; update `BRIEF.md`'s generated endpoint table and metadata when an endpoint is added or described differently.
- Do not edit gateway or sibling-repo files from here.

## Done means
- `node --check` clean, offline tests (`node test/contract.mjs`, `node test/cache.mjs`) pass, `node test/smoke.mjs` exits 0 with `300 ok`, `BRIEF.md` still accurate, and a clean commit (no stray artifacts).

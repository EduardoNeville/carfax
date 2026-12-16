# carfax — hosted server brief

Brief v1, 2026-12-15. Hosted service `carfax` on phalanx, registered at `https://gateway.openoid.eduardoneville.com` as provider `carfax`.

## Identity
- provider id: `carfax`
- directory: `~/projects/openoid-servers/carfax`
- display name: CARFAX
- replaces: the paid `carfax` catalog listing (11 endpoints, $0.01/call, x402)
- category: automotive

## Agent metadata
- keywords: vin decode, vin lookup, vehicle history, carfax report, carfax, vehicle recalls, nhtsa recalls, car complaints, nhtsa safety ratings, car reviews, used car listings, vin specs, vehicle specs, accident history, nhtsa
- aliases: carfax value, dealer details, car history, vehicle identification number, nhtsa vpic
- not_for: no live used/new car listings or inventory; no CARFAX Value, listing price or monthly payment estimate; no dealer details or photos; no accident, ownership, service or title-brand history (licensed CARFAX data); not for stock quotes

## Endpoints
11 endpoints, canonical ids `<provider>--<operation>` (`carfax--<operation>`; operation is the repo handler id with `~` removed, lowercased and `-` mapped to `_`). Example: `carfax--get_vehicle_history_summary`. Raw repo ids such as `carfax--~get_vehicle_history_summary` differ and are accepted by the gateway as aliases; the local server accepts only the raw repo ids.

Table generated from `handler.mjs`:

| canonical id | name | one-line |
|---|---|---|
| `carfax--get_carfax_value` | Get Carfax value | Extract CARFAX Value pricing data and ratings for a vehicle listing. |
| `carfax--get_dealer_details` | Get dealer detail | Extract seller/dealer information from a vehicle listing including name, address, phone, business hours, ratings, badge details, and photos. |
| `carfax--get_estimated_payment` | Get estimated payment | Get the estimated monthly payment for a vehicle listing including loan amount, down payment, interest rate, and term. |
| `carfax--get_listing_detail` | Get listing detail | Retrieve full details for a specific vehicle listing by VIN. |
| `carfax--get_listing_photos` | Get listing photos | Retrieve the photo gallery for a specific vehicle listing including image URLs in multiple sizes (large 640x480, medium 344x258, small 120x90). |
| `carfax--get_vehicle_highlights` | Get vehicle highlights | Retrieve vehicle specification highlights and features including top options, other options, standardized atom options, and a comprehensive comma-separated features string. |
| `carfax--get_vehicle_history_summary` | Get vehicle history summary | Get a summary of the vehicle history including accidents, ownership, service records, and vehicle use. |
| `carfax--get_vehicle_reviews` | Get vehicle reviews | Get consumer reviews for a specific vehicle make, model, and year. |
| `carfax--search_cars_by_body_type` | Search cars by body type | Search for used cars filtered by body style. |
| `carfax--search_new_car_listings` | Search new car listings | Search for new car listings on CARFAX with optional make and model filters. |
| `carfax--search_used_car_listings` | Search used car listings | Search for used car listings on CARFAX with various filters. |

## Runtime contract
- `PORT` env (server defaults 8787; container sets 8080 explicitly); bind `0.0.0.0` via `HOST` (default `0.0.0.0`)
- `GET /health` → `{"ok":true,"provider":"carfax","endpoints":11,"uptime_s":N}`
- `GET /openapi.json` → OpenAPI 3.1.0: `/health`, `/openapi.json`, envelope `POST /v1/run`, one `POST /v1/run/<raw id>` per row, `components.schemas` per row
- `POST /v1/run` `{"endpoint":"<raw repo id>","input":{…}}` → `{"ok":true,"endpoint","data"}` or `{"ok":false,"error":{"code","message"}}`; `POST /v1/run/<raw id>` takes the endpoint input as the whole body; status 400 `invalid_input`/`invalid_json`/`not_found` (handler), 404 `unknown_endpoint` (unknown endpoint id) or `not_found` (unknown route), 405 `method_not_allowed`, 413 `body_too_large` (64 KiB cap), 429 `rate_limited`, 500 `internal`, 502 `upstream_error`/`timeout`; any other upstream failure is normalized to 502 `upstream_error`
- handler timeout 20 s (gateway times out at 25 s); per-fetch timeout 12 s default, 20–25 s for large complaint/model payloads; response cap 2 MB default (4–8 MB for large payloads)
- `get_vehicle_history_summary` caches each upstream URL for 6 hours (LRU cap 100 URLs, single-flight); other handlers make one fetch per call (history makes up to four: vPIC, recalls, complaints, NCAP), no retries inside handlers

## Upstream
- keyless NHTSA APIs: `https://vpic.nhtsa.dot.gov/api/` (VIN decode, model catalog) and `https://api.nhtsa.gov/` (recalls, complaints, SafetyRatings NCAP)
- sends `User-Agent: OpenoidBot/0.1 (+https://openoid.eduardoneville.com)`
- CARFAX is not fetched: `www.carfax.com/robots.txt` 301-redirects to `carfax.eu` from this EU host, and `carfax.eu/robots.txt` disallows `/*vhr`, `/*report/`, `/*?`, `/*packages`, `/*preview-page`, `/*payment`, `/*partner/`, `/intent-questions`, `/v2`. No disallowed path is fetched, no CAPTCHA solving, no proxy rotation, no forged sessions; NHTSA public data terms apply, no resale
- quirks: CARFAX-only fields (listing, price, dealer, photos, accident/ownership/service/title history) are `null`/`[]` and listed in the response `gaps` array; VIN check digits are not validated (17 chars from the VIN alphabet, no I/O/Q), an undecodable VIN is `not_found`; vPIC's `0` and `Not Applicable` placeholders are dropped; NCAP ratings are returned only when NHTSA rates exactly one body style, else `safety_ratings: null` plus a gap; complaint bodies for popular models run ~2 MB and take 12–27 s cold, so a 502 `timeout` is the honest answer when NHTSA stalls

## Secrets
None. Keyless.

## Hosting
- compose service `carfax` in `openoid-gateway/deploy/docker-compose.yml` (project `openoid-gateway`), internal port 8080, `HOST=0.0.0.0`, `PORT=8080`, healthcheck `/health`
- image `ghcr.io/eduardoneville/openoid-servers:${OPENOID_GW_TAG:-latest}`, `restart: unless-stopped`, 192 MiB RAM / 0.5 CPU cap
- backend URL `http://carfax:8080` on `openoid-gw-net`; gateway route `https://gateway.openoid.eduardoneville.com` (`/v1/run`, `/mcp`), keyless
- update: pull the new image tag and recreate the service with `docker compose -f deploy/docker-compose.yml up -d carfax`

## Verification
- `node test/smoke.mjs` → live NHTSA, prints `300 ok` and exits 0 (30–60 s: complaint-backed handlers are slow)
- contract check: `/health` reports 11 endpoints and `uptime_s`; `/openapi.json` lists `/v1/run` and 11 `/v1/run/<raw id>` paths; `POST /v1/run` with `{"endpoint":"carfax--~get_listing_detail","input":{"vin":"1HGCM82633A004352"}}` returns `data.specs.make === "HONDA"` with `dealer: null` and a non-empty `gaps` array (through the gateway use canonical `carfax--get_listing_detail`)
- the gateway registers the provider from `/health` + `/openapi.json`; both pass before deploy

## Pointers
`UPSTREAM.md` (reverse-engineering brief, input specs), `README.md` (run it, measured gaps vs paid), `AGENTS.md` (rules for editing this repo).

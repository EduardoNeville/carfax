# carfax

Free stand-in for the paid `carfax` provider in the Openoid catalog (11 endpoints, $0.01/call on the paid side), served through the Openoid gateway. There is no key, no account and no payment. Nothing is scraped from CARFAX — it reads keyless NHTSA sources (vPIC VIN decode, recalls, complaints, NCAP) instead.

The hosted contract, canonical endpoint ids and agent metadata are in [`BRIEF.md`](BRIEF.md); the endpoint list is generated there from `handler.mjs`. Input specs and origin measurements are in [`UPSTREAM.md`](UPSTREAM.md).

## Run it

Node 22+, no dependencies, no install step.

```sh
node server.mjs                 # listens on 0.0.0.0:8787 by default; HOST/PORT override
node test/smoke.mjs             # live smoke test, prints "300 ok" (30–60 s)
node test/contract.mjs          # offline HTTP contract test, prints "contract ok"
node test/cache.mjs             # offline history cache test, prints "cache ok"
```

`GET /health` → `{"ok":true,"provider":"carfax","endpoints":11,"uptime_s":12}`; `GET /openapi.json` is the OpenAPI 3.1 document; `POST /v1/run` takes `{endpoint, input}` and answers `{ok:true, endpoint, data}` or `{ok:false, error:{code, message}}`. `POST /v1/run/<endpoint>` takes the endpoint input as the whole body.

```sh
curl -s -X POST localhost:8787/v1/run -H 'content-type: application/json' \
  -d '{"endpoint":"carfax--~get_listing_detail","input":{"vin":"1HGCM82633A004352"}}'
# {"ok":true,"endpoint":"carfax--~get_listing_detail","data":{"specs":{…},"dealer":null,"pricing":null,"gaps":[…]}}
```

Errors are `{"ok":false,"error":{"code","message"}}`: `invalid_input` (400), `invalid_json` (400), `not_found` (400 from handlers, 404 for an unknown route), `unknown_endpoint` (404), `method_not_allowed` (405), `body_too_large` (413, 64 KiB cap), `rate_limited` (429), `upstream_error`/`timeout` (502), `internal` (500). Any other upstream failure is normalized to `upstream_error` (502). Upstream bodies and stack traces are never forwarded.

The handler modules import `fetchDoc` and `ToolError` from the vendored `lib/tools.mjs`, so this repo runs standalone with no sibling checkout.

## What is missing versus the paid version

Blunt list. Everything below is CARFAX-proprietary and is reported as `null`, `[]`, or an entry in the response's `gaps` array rather than guessed:

- **No listing inventory at all.** Used, new and body-type searches return `listings: []` with `totalListingCount: 0`; a model catalog from NHTSA is the only real content in those responses.
- **No CARFAX Value.** No `onePrice`, no `listingPrice`, no GREAT/GOOD/FAIR/HIGH badge, no price-comparison arrows, no market-value estimate.
- **No monthly payment.** `get_estimated_payment` returns nulls.
- **No dealer data.** No name, address, phone, business hours, ratings or badges.
- **No photo galleries.** `photos` is `[]`.
- **No accident, ownership, service or title-brand history.** That is the licensed CARFAX product; NHTSA recalls, complaints and NCAP ratings stand in for it.
- **No star ratings or review category breakdowns.** `get_vehicle_reviews` reuses NHTSA owner complaints as the only keyless owner voice; ratings stay `null`.
- **No MSRP, dealer stock or mileage** for new listings.
- **`trim`, `exterior_color`, `radius`, `sort`, `page`, `rows`** are accepted and validated, but cannot filter an inventory that does not exist; `page`/`rows` are echoed back.
- **`zip`** is accepted, validated as 5 digits and echoed, but used by nothing: no free source maps a ZIP to listings or dealer distance.

## Why the CARFAX data isn't here

Measured from this host (EU IP, December 2026):

- `https://www.carfax.com/robots.txt` → **301** to `https://www.carfax.eu/es`. Every `www.carfax.com` path geo-redirects to the EU site, so no US listing or VHR page is reachable at all.
- `https://www.carfax.eu/robots.txt` disallows, for `User-agent: *`: `/*vhr`, `/*report/`, `/*?`, `/*packages`, `/*preview-page`, `/*payment`, `/*partner/`, `/intent-questions`, `/v2`. Those are exactly the report and listing/search paths. This project does not fetch a disallowed path, does not solve CAPTCHAs, does not rotate proxies and does not forge sessions.
- Other free vehicle sources are unavailable or keyed from here: `fueleconomy.gov` resets the connection, `cars.com` robots returns 403, `carmax.com` fails the HTTP/2 handshake, `cargurus.com` returns 406 to this User-Agent, and `autotrader.com` has no keyless listings API. Hence the empty `listings` arrays.

## Caveats

- **VIN check digits are not validated.** Handlers accept any 17 characters from the VIN alphabet (no I, O, Q) and let NHTSA vPIC decode; a VIN vPIC cannot decode comes back as `not_found`.
- **NHTSA can be slow or hang.** The complaints body for a popular model is ~2 MB and takes 12–27 s cold; the server caps each handler at 20 s (the gateway times out at 25 s). A 502 `timeout` is the honest answer when NHTSA stalls.
- **History responses are cached for 6 hours** per upstream URL inside `get_vehicle_history_summary` (bounded LRU of 100 URLs, single-flight per URL).
- vPIC's `0` and `Not Applicable` placeholders are dropped rather than returned; NCAP ratings are only returned when NHTSA rates exactly one body style for the model.

# carfax

Free stand-in for the paid `carfax` provider in the Openoid catalog (11 endpoints,
$0.01/call on the paid side). It is served through Openoid's native free handlers:
`handler.mjs` exports `PROVIDER`, `ENDPOINTS` and `HANDLERS` in the same shape as
Openoid's `free-data.mjs` registry, so the catalog rows keep their ids, names,
descriptions and input schemas while the implementation calls keyless public
sources instead of CARFAX.

There is no key, no account and no payment. Nothing is scraped from CARFAX — see
[Why the CARFAX data isn't here](#why-the-carfax-data-isnt-here).

## Run it

Node 22+, no dependencies, no install step.

```sh
npm start                 # node server.mjs, listens on 0.0.0.0:8787
HOST=127.0.0.1 PORT=8799 node server.mjs # override bind host and port
```

`GET /health` → `{"ok":true,"provider":"carfax","endpoints":11,"uptime_s":12}`
`GET /openapi.json` → OpenAPI 3.1 document generated from `ENDPOINTS`
`POST /v1/run` with `{endpoint, input}` → `{ok:true, endpoint, data}`
`POST /v1/run/<endpoint>` with the endpoint's input as the whole body

```sh
curl -s localhost:8787/health
curl -s localhost:8787/openapi.json | jq '.paths | keys'
curl -s -X POST localhost:8787/v1/run -H 'content-type: application/json' \
  -d '{"endpoint":"carfax--~get_listing_detail","input":{"vin":"1HGCM82633A004352"}}'
curl -s -X POST 'localhost:8787/v1/run/carfax--~get_vehicle_highlights' \
  -H 'content-type: application/json' -d '{"vin":"1HGCM82633A004352"}'
```

Errors are `{"ok":false,"error":{"code","message"}}`: `invalid_input` (400),
`invalid_json` (400), `unknown_endpoint` (404), `body_too_large` (413, 64 KiB cap),
`rate_limited` (429), `upstream_error`/`timeout` (502), `internal` (500). Upstream
bodies and stack traces are never forwarded.

The handler modules import `fetchDoc` and `ToolError` from the vendored
`lib/tools.mjs`, so this repo runs standalone with no sibling checkout.

## What each endpoint returns now

| endpoint | real data returned | CARFAX-only fields |
|---|---|---|
| `get_listing_detail` | vPIC decode: year, make, model, trim, body class, doors, engine (cylinders, displacement, hp, model, fuel), drive type, transmission, GVWR, manufacturer, plant city/state/country | `dealer`, `pricing`, `photos`, `history`, `seller_comments` are `null`, listed in `gaps` |
| `get_vehicle_highlights` | `top_options`/`other_options` from vPIC safety and convenience flags (ABS, blind spot, lane keep, TPMS …), plus the comma-joined `features` string | `atoms` is `null` (standardised atom options are proprietary) |
| `get_vehicle_history_summary` | vPIC decode, NHTSA recalls (count + up to 25 campaigns with component, summary, date, park-it flags), NHTSA complaints (count, crash/fire/injury/death totals, up to 15 items), NCAP star ratings when NHTSA rates exactly one body style | `accidents`, `ownership`, `service_records`, `title_brand` are `null` |
| `get_vehicle_reviews` | NHTSA owner complaints for make/model/year as `reviews` (up to 20, newest first), `total_reviews`, `stats` with crash/fire/injury counts and a component histogram | `average_rating`, `rating_distribution`, `category_ratings` are `null` — these are complaints, not star reviews |
| `search_used_car_listings` | validated filters echoed in `search`, plus a real NHTSA vPIC model catalog for the requested make and year | `listings` is always `[]` and `totalListingCount` `0`: there is no free listing inventory |
| `search_new_car_listings` | vPIC model catalog for the make at the current model year, optional model substring filter | `listings` `[]`; no MSRP, no dealer stock |
| `search_cars_by_body_type` | vPIC model catalog when `make` plus a year is also supplied | `listings` `[]`; vPIC has no body-style facet, so `body_type` filters nothing |
| `get_carfax_value` | nothing: `available:false`, `reason`, `gaps` | `onePrice`, `listingPrice`, `valueBadge`, `priceComparison`, `monthlyPayment` all `null`/`[]` |
| `get_estimated_payment` | nothing: `available:false`, `reason`, `gaps` | `loan_amount`, `down_payment_percent`, `interest_rate`, `term_months`, `monthly_payment` all `null` |
| `get_dealer_details` | nothing: `available:false`, `reason`, `gaps` | name, address, phone, hours, ratings, badges, photos all `null`/`[]` |
| `get_listing_photos` | nothing: `available:false`, `reason`, `gaps` | `photos` is `[]`, `photo_sizes` `null` |

Every row keeps the published input schema (parameter names, types, descriptions,
required lists) from `BRIEF.md`; `test/smoke.mjs` asserts that against the registry.
Empty lists and `null` are answers — invented data never is.

## Sources

| endpoint group | upstream (all keyless, anonymous) |
|---|---|
| `get_listing_detail`, `get_vehicle_highlights` | <https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValuesExtended/{vin}?format=json> |
| `get_vehicle_history_summary` | <https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/{vin}?format=json>, <https://api.nhtsa.gov/recalls/recallsByVehicle?make=&model=&modelYear=>, <https://api.nhtsa.gov/complaints/complaintsByVehicle?make=&model=&modelYear=>, <https://api.nhtsa.gov/SafetyRatings/modelyear/{year}/make/{make}/model/{model}> |
| `get_vehicle_reviews` | <https://api.nhtsa.gov/complaints/complaintsByVehicle?make=&model=&modelYear=> |
| `search_used_car_listings`, `search_new_car_listings`, `search_cars_by_body_type` | <https://vpic.nhtsa.dot.gov/api/vehicles/GetModelsForMakeYear/make/{make}/modelyear/{year}?format=json> |
| `get_carfax_value`, `get_estimated_payment`, `get_dealer_details`, `get_listing_photos` | none — they make no request |

Documented at <https://vpic.nhtsa.dot.gov/api/> and <https://www.nhtsa.gov/nhtsa-datasets-and-apis>.
One request per handler call (the history handler makes up to four), a descriptive
`OpenoidBot/0.1 (+https://openoid.eduardoneville.com)` User-Agent, and no retries
inside the handlers.

## What is missing versus the paid version

Blunt list. Everything below is CARFAX-proprietary and is reported as `null`, `[]`,
or an entry in the response's `gaps` array rather than guessed:

- **No listing inventory at all.** Used, new and body-type searches return
  `listings: []` with `totalListingCount: 0`. A model catalog from NHTSA is the only
  real content in those responses.
- **No CARFAX Value.** No `onePrice`, no `listingPrice`, no GREAT/GOOD/FAIR/HIGH
  badge, no price-comparison arrows, no market-value estimate.
- **No monthly payment.** The estimate is a fraction of a listing price, and there
  is no listing price to amortise: `get_estimated_payment` returns nulls.
- **No dealer data.** No name, address, phone, business hours, dealer ratings or
  badges.
- **No photo galleries.** No large/medium/small image URLs; `photos` is `[]`.
- **No accident, ownership, service or title-brand history.** That is the actual
  CARFAX product (the VHR) and it is a paid, licensed dataset. What stands in for it
  is NHTSA recall campaigns, owner complaints and NCAP crash ratings only.
- **No star ratings or review category breakdowns** (Exterior, Interior,
  Performance, Family, Cost). `get_vehicle_reviews` reuses NHTSA complaints as the
  only keyless owner voice; ratings stay `null`.
- **No MSRP, dealer stock or mileage** for new listings.
- **`trim`, `exterior_color`, `radius`, `sort`, `page`, `rows`** are accepted and
  validated, but they cannot filter an inventory that does not exist. `page`/`rows`
  are echoed back; `radius` and `sort` only reach the `search` echo.
- **`zip`** is accepted, validated as 5 digits and echoed, but used by nothing: no
  free source maps a ZIP to listings or to a distance-to-dealer.

## Why the CARFAX data isn't here

Measured from this host (EU IP, December 2026):

- `https://www.carfax.com/robots.txt` → **301** to `https://www.carfax.eu/es`. Every
  `www.carfax.com` path geo-redirects to the EU site, so no US listing or VHR page is
  reachable at all.
- `https://www.carfax.eu/robots.txt` disallows, for `User-agent: *`:
  `/*vhr`, `/*report/`, `/*?`, `/*packages`, `/*preview-page`, `/*payment`,
  `/*partner/`, `/intent-questions`, `/v2`. Those are exactly the report and
  listing/search paths. This project does not fetch a disallowed path, does not
  solve CAPTCHAs, does not rotate proxies and does not forge sessions.
- Other free vehicle sources are unavailable or keyed from here:
  `fueleconomy.gov` resets the connection (`ws/rest/vehicle/...`), `cars.com`
  robots returns 403, `carmax.com` fails the HTTP/2 handshake, `cargurus.com`
  returns 406 to this User-Agent. `autotrader.com` serves robots.txt but has no
  keyless listings API. Hence the empty `listings` arrays.

## Caveats

- **VIN check digits are not validated.** The handlers accept any 17 characters from
  the VIN alphabet (no I, O, Q) and let NHTSA vPIC decode; a VIN that vPIC cannot
  decode comes back as `not_found`. A well-formed-but-wrong check digit still
  decodes, or decodes to a different vehicle.
- **NHTSA can be slow or hang.** The complaints body for a popular model is ~2 MB
  and takes 12–27 s cold; the server caps each handler at 20 s (the gateway times
  out at 25 s). A 502 `timeout` is the honest answer when NHTSA stalls.
- **History responses are cached for 6 hours** per upstream URL inside
  `get_vehicle_history_summary` (vPIC, recalls, complaints, NCAP). The cache is a
  bounded LRU of 100 URLs (Map order) and concurrent calls for the same URL share
  one in-flight fetch.
- vPIC uses `0` for unknown numeric fields and `Not Applicable` for missing
  strings; both are dropped rather than returned as `0`.
- NCAP ratings are only returned when NHTSA rates exactly one body style for the
  model; a model with several body styles gets `safety_ratings: null` plus a `gaps`
  note instead of a guessed rating.

## Tests

```sh
node test/smoke.mjs   # no deps; hits NHTSA live, asserts response shapes, prints "N ok"
```

The smoke test covers the registry contract (11 rows, all `price_micros: 0`,
inputs flattened from the `{queryParams}`/`{body}` transport wrappers, required
lists and property names matching `BRIEF.md`), one live call per handler group with
a retry for upstream flake, the null/`[]`/`available:false` gap fields, and
`ToolError invalid_input` for bad VINs, body types and years. It takes 30–60 s
because the complaints-backed handlers are slow.

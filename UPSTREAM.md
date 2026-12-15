# Carfax (`carfax`) — UPSTREAM — reverse-engineering brief (historical)

Generated 2026-12-14 from `~/projects/openoid/data/catalog.json` and
`data/harvest/details.jsonl`. Everything below was measured from this host; re-verify before trusting it.

## What the paid listing sells

Used and new car listings, vehicle history summaries, Carfax valuations and dealer detail.

- catalog: **11 endpoints**, `access: x402`, billed x402 on eip155:8453, eip155:143
- price range: 0.01 – 0.01 USD per call
- the marketplace documents it at `https://parse.bot/marketplace/carfax-com-api` — a generated scraper page, not an API

## The origin

- base URLs: `https://www.carfax.com`
- wall: none for pages — /api/ path soft-404s to HTML

| url | measured 2026-12-14 | note |
|---|---|---|
| `https://www.carfax.com/robots.txt` | 200 text/html (served robots as HTML) | wall: next.js shell |
| `https://www.carfax.com/api/vehicles/1HGCM82633A004352` | 200 text/html 330533B | not JSON: the API path returns the SPA shell, so the route is inside /api/vehicle/* — discover from the page bundle |

## What the workspace already verified

- verdict: **none** — Vehicle history reports, VIN-based listings, pricing, accident/ownership/service records
- no-route reason: Requires paid subscription. No public API.
- `keyless` NHTSA VIN Decoder — https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVin/ (200, 11831B) Decodes VIN to specs. No accident/ownership history but provides manufacturer specs.
- `keyless` NHTSA Recalls API — https://api.nhtsa.gov/recalls/recallsByVehicle (200, 4962B) Recall history for make/model/year. Partial substitute for safety history.

## The specification you must reproduce

### `carfax--~get_carfax_value`
- **Get Carfax value** — `GET /get_carfax_value`
- price: $0.0100 (fixed), category `automotive`, tags `data`
- Extract CARFAX Value pricing data and ratings for a vehicle listing. Returns the CARFAX price estimate (onePrice), listing price, the value badge (GREAT, GOOD, FAIR, HIGH, or null when CARFAX has not assigned a badge to the listing), price comparison arrows explaining the valuation factors, and monthly payment estimate. The VIN must correspond to an active listing.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "vin": {
    "description": "Vehicle Identification Number (VIN) of an active CARFAX listing. Obtain from search_used_car_listings results.",
    "type": "string"
   }
  },
  "required": [
   "vin"
  ]
 }
}
```
### `carfax--~get_dealer_details`
- **Get dealer detail** — `GET /get_dealer_details`
- price: $0.0100 (fixed), category `automotive`, tags `data`
- Extract seller/dealer information from a vehicle listing including name, address, phone, business hours, ratings, badge details, and photos. The VIN must correspond to an active listing.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "vin": {
    "description": "Vehicle Identification Number (VIN) of an active CARFAX listing. Obtain from search_used_car_listings results.",
    "type": "string"
   }
  },
  "required": [
   "vin"
  ]
 }
}
```
### `carfax--~get_estimated_payment`
- **Get estimated payment** — `GET /get_estimated_payment`
- price: $0.0100 (fixed), category `automotive`, tags `data`
- Get the estimated monthly payment for a vehicle listing including loan amount, down payment, interest rate, and term. Uses standard assumptions (10% down, current market rate, 60 months). The VIN must correspond to an active listing.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "vin": {
    "description": "Vehicle Identification Number (VIN) of an active CARFAX listing. Obtain from search_used_car_listings results.",
    "type": "string"
   }
  },
  "required": [
   "vin"
  ]
 }
}
```
### `carfax--~get_listing_detail`
- **Get listing detail** — `GET /get_listing_detail`
- price: $0.0100 (fixed), category `automotive`, tags `data`
- Retrieve full details for a specific vehicle listing by VIN. Returns comprehensive data including specs, dealer info with business hours, all images, ownership/accident/service history, pricing with CARFAX Value badge, reliability ratings, and seller comments. The VIN must correspond to an active listing on CARFAX.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "zip": {
    "description": "5-digit US ZIP code for location-specific data such as distance to dealer.",
    "type": "string"
   },
   "vin": {
    "description": "Vehicle Identification Number (VIN) of an active CARFAX listing. Obtain from search_used_car_listings or search_new_car_listings results.",
    "type": "string"
   }
  },
  "required": [
   "vin"
  ]
 }
}
```
### `carfax--~get_listing_photos`
- **Get listing photos** — `GET /get_listing_photos`
- price: $0.0100 (fixed), category `automotive`, tags `data`
- Retrieve the photo gallery for a specific vehicle listing including image URLs in multiple sizes (large 640x480, medium 344x258, small 120x90). The VIN must correspond to an active listing.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "vin": {
    "description": "Vehicle Identification Number (VIN) of an active CARFAX listing. Obtain from search_used_car_listings results.",
    "type": "string"
   }
  },
  "required": [
   "vin"
  ]
 }
}
```
### `carfax--~get_vehicle_highlights`
- **Get vehicle highlights** — `GET /get_vehicle_highlights`
- price: $0.0100 (fixed), category `automotive`, tags `data`
- Retrieve vehicle specification highlights and features including top options, other options, standardized atom options, and a comprehensive comma-separated features string. The VIN must correspond to an active listing.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "vin": {
    "description": "Vehicle Identification Number (VIN) of an active CARFAX listing. Obtain from search_used_car_listings results.",
    "type": "string"
   }
  },
  "required": [
   "vin"
  ]
 }
}
```
### `carfax--~get_vehicle_history_summary`
- **Get vehicle history summary** — `GET /get_vehicle_history_summary`
- price: $0.0100 (fixed), category `automotive`, tags `data`
- Get a summary of the vehicle history including accidents, ownership, service records, and vehicle use. Returns boolean flags for quick checks plus detailed history objects with dates, locations, and descriptions. The VIN must correspond to an active listing.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "vin": {
    "description": "Vehicle Identification Number (VIN) of an active CARFAX listing. Obtain from search_used_car_listings results.",
    "type": "string"
   }
  },
  "required": [
   "vin"
  ]
 }
}
```
### `carfax--~get_vehicle_reviews`
- **Get vehicle reviews** — `POST /get_vehicle_reviews`
- price: $0.0100 (fixed), category `automotive`, tags `data`
- Get consumer reviews for a specific vehicle make, model, and year. Returns individual reviews with ratings, title, comments, and category breakdowns (Exterior, Interior, Performance, Family, Cost), plus aggregate statistics including total reviews, average rating, and distribution by star rating.
- input spec (ODP, verbatim):
```json
{
 "body": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "year": {
    "description": "Vehicle model year as a 4-digit string (e.g. 2023).",
    "type": "string"
   },
   "model": {
    "description": "Vehicle model (e.g. Camry, Civic, F-150). Must correspond to the specified make.",
    "type": "string"
   },
   "make": {
    "description": "Vehicle make (e.g. Toyota, Honda, Ford).",
    "type": "string"
   }
  },
  "required": [
   "make",
   "model",
   "year"
  ]
 },
 "bodyType": "json"
}
```
### `carfax--~search_cars_by_body_type`
- **Search cars by body type** — `GET /search_cars_by_body_type`
- price: $0.0100 (fixed), category `automotive`, tags `data`
- Search for used cars filtered by body style. Returns paginated listings matching the specified body type with the same vehicle detail structure as the general search endpoint.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "zip": {
    "description": "5-digit US ZIP code for search location.",
    "type": "string"
   },
   "body_type": {
    "description": "Vehicle body type filter. Accepted values: SUV, Sedan, Truck, Pickup, Minivan, Coupe, Convertible, Wagon, Hatchback.",
    "type": "string"
   }
  },
  "required": [
   "body_type"
  ]
 }
}
```
### `carfax--~search_new_car_listings`
- **Search new car listings** — `GET /search_new_car_listings`
- price: $0.0100 (fixed), category `automotive`, tags `data`
- Search for new car listings on CARFAX with optional make and model filters. Returns paginated results with vehicle details, MSRP pricing, and dealer information. New car listings may not have mileage or history indicators.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "zip": {
    "description": "5-digit US ZIP code for search location.",
    "type": "string"
   },
   "model": {
    "description": "Vehicle model to filter by (e.g. Civic, Camry, F-150). Must correspond to the specified make.",
    "type": "string"
   },
   "make": {
    "description": "Vehicle make to filter by (e.g. Honda, Toyota, Ford).",
    "type": "string"
   }
  }
 }
}
```
### `carfax--~search_used_car_listings`
- **Search used car listings** — `GET /search_used_car_listings`
- price: $0.0100 (fixed), category `automotive`, tags `data`
- Search for used car listings on CARFAX with various filters. Returns paginated results with vehicle details, pricing, CARFAX history indicators, dealer information, and images. Each listing includes VIN, price, mileage, year, trim, exterior/interior color, accident/service/owner history summaries, and reliability ratings. Paginates via integer page counter; each page returns up to `rows` listings. The exterior_color and trim filters match the site's Exterior Color and Trim facets; a color or trim the site does not recognize yields an empty listings array with totalListingCount 0 rather than an error. year_min and year_max bound the model year inclusively and may be used alone or together; a year_min greater than year_max, or a non-4-digit year, is rejected as invalid input before any request is made.
- input spec (ODP, verbatim):
```json
{
 "queryParams": {
  "additionalProperties": false,
  "type": "object",
  "properties": {
   "zip": {
    "description": "5-digit US ZIP code for search location.",
    "type": "string"
   },
   "trim": {
    "description": "Trim level filter matching the site's Trim facet for the selected model, written exactly as CARFAX lists it (case-sensitive, e.g. LE, XSE, Unspecified). Several trims may be combined as a comma-separated list (e.g. LE,XSE) to match any of them. Omit to return all trims.",
    "type": "string"
   },
   "exterior_color": {
    "description": "Exterior color filter as a color name, matching the site's Exterior Color facet; observed values include Black, Gray, White, Silver, Blue, Red, Beige, Green, Gold, Unspecified. Case-insensitive. Several colors may be combined as a comma-separated list (e.g. Gray,Red) to match any of them. Omit to return all colors.",
    "type": "string"
   },
   "model": {
    "description": "Vehicle model to filter by (e.g. Camry, Civic, F-150). Must correspond to the specified make.",
    "type": "string"
   },
   "page": {
    "description": "Page number for pagination (1-based).",
    "type": "integer"
   },
   "sort": {
    "description": "Sort order for results.",
    "type": "string"
   },
   "radius": {
    "description": "Search radius in miles from the ZIP code.",
    "type": "integer"
   },
   "rows": {
    "description": "Number of results per page (max 100).",
    "type": "integer"
   },
   "year_min": {
    "description": "Earliest model year to include, inclusive, as a 4-digit year (YYYY). May be used alone or with year_max. Omit for no lower bound.",
    "type": "string"
   },
   "make": {
    "description": "Vehicle make to filter by (e.g. Toyota, Honda, Ford, BMW, Subaru).",
    "type": "string"
   },
   "year_max": {
    "description": "Latest model year to include, inclusive, as a 4-digit year (YYYY). May be used alone or with year_min; must not be less than year_min. Omit for no upper bound.",
    "type": "string"
   }
  }
 }
}
```

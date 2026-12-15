// Registry for the free carfax stand-in, in the shape of Openoid's
// src/free-data.mjs: one PROVIDER row, one ENDPOINTS row per catalog entry, and
// HANDLERS keyed by handler id.
//
// carfax.com 301-redirects every path to carfax.eu from an EU host, and
// carfax.eu/robots.txt disallows /*vhr, /*report/ and /*?. No Carfax page is
// fetched, so the handlers read keyless NHTSA sources instead and report the
// CARFAX-only fields (listing, price, dealer, photos, accident history) as
// unavailable rather than inventing them.
import * as carfaxValue from './endpoints/carfax--~get_carfax_value.mjs';
import * as dealerDetails from './endpoints/carfax--~get_dealer_details.mjs';
import * as estimatedPayment from './endpoints/carfax--~get_estimated_payment.mjs';
import * as listingDetail from './endpoints/carfax--~get_listing_detail.mjs';
import * as listingPhotos from './endpoints/carfax--~get_listing_photos.mjs';
import * as vehicleHighlights from './endpoints/carfax--~get_vehicle_highlights.mjs';
import * as vehicleHistory from './endpoints/carfax--~get_vehicle_history_summary.mjs';
import * as vehicleReviews from './endpoints/carfax--~get_vehicle_reviews.mjs';
import * as carsByBodyType from './endpoints/carfax--~search_cars_by_body_type.mjs';
import * as newCarListings from './endpoints/carfax--~search_new_car_listings.mjs';
import * as usedCarListings from './endpoints/carfax--~search_used_car_listings.mjs';

export const PROVIDER = {
  id: 'carfax',
  name: 'CARFAX',
  description:
    'Free stand-in for the paid CARFAX API: NHTSA VIN decode, recalls, owner complaints and NCAP ratings; CARFAX-only listing, valuation, dealer and photo data is reported as unavailable. No key required.',
  url: 'https://www.carfax.com',
  docs_url: 'https://vpic.nhtsa.dot.gov/api/',
};

// BRIEF.md order (alphabetical by endpoint id), which is also the catalog order.
const MODULES = [
  carfaxValue,
  dealerDetails,
  estimatedPayment,
  listingDetail,
  listingPhotos,
  vehicleHighlights,
  vehicleHistory,
  vehicleReviews,
  carsByBodyType,
  newCarListings,
  usedCarListings,
];

// The ODP rows in BRIEF.md wrap the schema in a transport envelope:
// {queryParams} for the GET endpoints and {body, bodyType} for the one POST.
// The registry exposes only the inner schema, as free-data.mjs does; the
// envelope is a property of the paid transport, not of this handler.
function flattenInput(id, spec) {
  if (!spec || typeof spec !== 'object') throw new Error(`${id}: endpoint.input is missing`);
  const inner = spec.queryParams ?? spec.body;
  if (!inner || inner.type !== 'object' || !inner.properties) {
    throw new Error(`${id}: endpoint.input has no {queryParams} or {body} object schema`);
  }
  return inner;
}

export const ENDPOINTS = MODULES.map((mod) => {
  const row = mod.endpoint;
  if (!row || typeof row.id !== 'string') throw new Error('endpoint module is missing its endpoint row');
  if (row.provider !== PROVIDER.id) throw new Error(`${row.id}: provider must be ${PROVIDER.id}`);
  if (row.price_micros !== 0) throw new Error(`${row.id}: price_micros must be 0`);
  if (row.category !== 'automotive') throw new Error(`${row.id}: category must be automotive`);
  if (typeof mod.handler !== 'function') throw new Error(`${row.id}: module does not export a handler function`);
  return {
    ...row,
    id: row.id,
    price_micros: 0,
    handler: row.id,
    input: flattenInput(row.id, row.input),
  };
});

const ids = ENDPOINTS.map((row) => row.id);
if (new Set(ids).size !== ids.length) throw new Error(`duplicate endpoint id in ${ids.join(', ')}`);

export const HANDLERS = Object.fromEntries(MODULES.map((mod) => [mod.endpoint.id, mod.handler]));

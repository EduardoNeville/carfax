// Live smoke test for the free CARFAX stand-in. No dependencies, no HTTP server:
// it imports the registry and calls the handlers, asserting the SHAPE of each
// response against the live keyless upstreams (NHTSA vPIC, recalls, complaints,
// NCAP). Run with `node test/smoke.mjs`; exits 0 and prints "N ok" when green.
import { PROVIDER, ENDPOINTS, HANDLERS } from '../handler.mjs';
import { ToolError } from '../lib/tools.mjs';

const VIN = '1HGCM82633A004352'; // 2003 Honda Accord EX-V6, decodes in vPIC
const RETRY_DELAY_MS = 1500;
const MAX_ATTEMPTS = 2;

// BRIEF.md order, and for each row the flattened input contract: the required
// list, the property names, and additionalProperties exactly as published.
const CONTRACT = [
  { id: 'carfax--~get_carfax_value', required: ['vin'], properties: ['vin'], additionalProperties: false },
  { id: 'carfax--~get_dealer_details', required: ['vin'], properties: ['vin'], additionalProperties: false },
  { id: 'carfax--~get_estimated_payment', required: ['vin'], properties: ['vin'], additionalProperties: false },
  { id: 'carfax--~get_listing_detail', required: ['vin'], properties: ['vin', 'zip'], additionalProperties: false },
  { id: 'carfax--~get_listing_photos', required: ['vin'], properties: ['vin'], additionalProperties: false },
  { id: 'carfax--~get_vehicle_highlights', required: ['vin'], properties: ['vin'], additionalProperties: false },
  { id: 'carfax--~get_vehicle_history_summary', required: ['vin'], properties: ['vin'], additionalProperties: false },
  { id: 'carfax--~get_vehicle_reviews', required: ['make', 'model', 'year'], properties: ['make', 'model', 'year'], additionalProperties: false },
  { id: 'carfax--~search_cars_by_body_type', required: ['body_type'], properties: ['body_type', 'zip'], additionalProperties: false },
  { id: 'carfax--~search_new_car_listings', required: undefined, properties: ['make', 'model', 'zip'], additionalProperties: false },
  {
    id: 'carfax--~search_used_car_listings',
    required: undefined,
    properties: ['exterior_color', 'make', 'model', 'page', 'radius', 'rows', 'sort', 'trim', 'year_max', 'year_min', 'zip'],
    additionalProperties: false,
  },
];

let passed = 0;
const failures = [];

function assert(condition, label) {
  if (!condition) throw new Error(label);
  passed += 1;
}

const shown = (value) => {
  const text = JSON.stringify(value);
  return text === undefined ? String(value) : text.length > 120 ? `${text.slice(0, 120)}…` : text;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// One retry per handler call: NHTSA occasionally drops a cold connection.
async function call(id, input) {
  const handler = HANDLERS[id];
  if (typeof handler !== 'function') throw new Error(`no handler registered for ${id}`);
  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await handler(input);
    } catch (error) {
      lastError = error;
      if (error instanceof ToolError && error.code === 'invalid_input') throw error; // never upstream flake
      if (attempt < MAX_ATTEMPTS) await sleep(RETRY_DELAY_MS);
    }
  }
  throw lastError;
}

async function rejects(id, input) {
  try {
    await HANDLERS[id](input);
  } catch (error) {
    assert(error instanceof ToolError, `${id} threw ${error?.constructor?.name}, not ToolError, for ${shown(input)}`);
    assert(error.code === 'invalid_input', `${id} threw ${error.code}, expected invalid_input, for ${shown(input)}`);
    assert(typeof error.message === 'string' && error.message.length > 0, `${id} threw invalid_input without a message`);
    return;
  }
  assert(false, `${id} accepted invalid input ${shown(input)}`);
}

const groups = [];
const group = (name, fn) => groups.push({ name, fn });

// ------------------------------------------------------------------ registry
group('registry', () => {
  assert(PROVIDER.id === 'carfax', `PROVIDER.id is ${shown(PROVIDER.id)}`);
  assert(PROVIDER.name === 'CARFAX', `PROVIDER.name is ${shown(PROVIDER.name)}`);
  assert(typeof PROVIDER.docs_url === 'string' && PROVIDER.docs_url.startsWith('https://'), 'PROVIDER.docs_url is not an https URL');
  assert(ENDPOINTS.length === 11, `expected 11 endpoints, got ${ENDPOINTS.length}`);
  assert(ENDPOINTS.map((row) => row.id).join('|') === CONTRACT.map((row) => row.id).join('|'), 'endpoint ids/order differ from BRIEF.md');
  assert(Object.keys(HANDLERS).length === 11, `expected 11 handlers, got ${Object.keys(HANDLERS).length}`);

  for (const row of ENDPOINTS) {
    const spec = CONTRACT.find((entry) => entry.id === row.id);
    assert(Boolean(spec), `unexpected endpoint id ${row.id}`);
    assert(row.provider === 'carfax', `${row.id} provider is ${shown(row.provider)}`);
    assert(row.price_micros === 0, `${row.id} price_micros is ${shown(row.price_micros)}`);
    assert(row.category === 'automotive', `${row.id} category is ${shown(row.category)}`);
    assert(row.handler === row.id, `${row.id} handler key is ${shown(row.handler)}`);
    assert(typeof HANDLERS[row.id] === 'function', `${row.id} has no handler function`);
    assert(Array.isArray(row.tags) && row.tags.length > 0, `${row.id} has no tags`);
    assert(typeof row.name === 'string' && row.name.length > 0, `${row.id} has no name`);
    assert(typeof row.description === 'string' && row.description.length > 40, `${row.id} description is too short`);

    // input must be the flattened schema, never the ODP transport wrapper
    const input = row.input;
    assert(input && input.type === 'object', `${row.id} input.type is ${shown(input?.type)}`);
    assert(!('queryParams' in input) && !('body' in input) && !('bodyType' in input), `${row.id} input still carries a transport wrapper`);
    assert(shown(input.required) === shown(spec.required), `${row.id} required is ${shown(input.required)}, BRIEF has ${shown(spec.required)}`);
    assert(
      Object.keys(input.properties).sort().join(',') === spec.properties.join(','),
      `${row.id} properties are ${Object.keys(input.properties).sort().join(',')}, BRIEF has ${spec.properties.join(',')}`,
    );
    assert(
      input.additionalProperties === spec.additionalProperties,
      `${row.id} additionalProperties is ${shown(input.additionalProperties)}, BRIEF has ${shown(spec.additionalProperties)}`,
    );
    for (const [name, property] of Object.entries(input.properties)) {
      assert(typeof property.description === 'string' && property.description.length > 0, `${row.id}.${name} lost its description`);
      assert(property.type === 'string' || property.type === 'integer', `${row.id}.${name} type is ${shown(property.type)}`);
    }
  }
});

// ---------------------------------------------------------------- validation
group('validation', async () => {
  await rejects('carfax--~get_listing_detail', { vin: 'SHORT' });
  await rejects('carfax--~get_vehicle_history_summary', { vin: '1HGCM82633A00435' });
  await rejects('carfax--~get_estimated_payment', { vin: '1HGCM82633A00435I' }); // I is not a VIN letter
  await rejects('carfax--~search_cars_by_body_type', { body_type: 'Spaceship' });
  await rejects('carfax--~search_used_car_listings', { make: 'honda', year_min: '18' });
  await rejects('carfax--~search_used_car_listings', { make: 'honda', year_min: '2020', year_max: '2015' });
  await rejects('carfax--~get_vehicle_reviews', { make: 'honda', model: 'accord', year: '20' });
  await rejects('carfax--~get_vehicle_reviews', { make: 'honda', model: 'accord' });
});

// ----------------------------------------------------------------- vin-specs
group('vin-specs', async () => {
  const detail = await call('carfax--~get_listing_detail', { vin: VIN, zip: '90210' });
  assert(detail && typeof detail === 'object', 'listing detail is not an object');
  assert(detail.vin === VIN, `listing detail vin is ${shown(detail.vin)}`);
  assert(detail.specs && typeof detail.specs === 'object', 'listing detail has no specs object');
  assert(detail.specs.make === 'HONDA', `specs.make is ${shown(detail.specs.make)}`);
  assert(String(detail.specs.year) === '2003', `specs.year is ${shown(detail.specs.year)}`);
  assert(detail.specs.model === 'Accord', `specs.model is ${shown(detail.specs.model)}`);
  assert(detail.dealer === null, `dealer should be null, got ${shown(detail.dealer)}`);
  assert(Array.isArray(detail.photos) && detail.photos.length === 0, 'photos should be an empty array');
  assert(Array.isArray(detail.gaps) && detail.gaps.length > 0, 'listing detail has no gaps list');
  assert(detail.sources[0].url.includes('vpic.nhtsa.dot.gov'), 'listing detail source is not vPIC');

  const highlights = await call('carfax--~get_vehicle_highlights', { vin: VIN });
  assert(highlights.vin === VIN, `highlights vin is ${shown(highlights.vin)}`);
  assert(typeof highlights.features === 'string' && highlights.features.trim().length > 0, `highlights.features is ${shown(highlights.features)}`);
  assert(Array.isArray(highlights.top_options), 'highlights.top_options is not an array');
  assert(Array.isArray(highlights.other_options), 'highlights.other_options is not an array');
  assert(highlights.atoms === null, `highlights.atoms should be null, got ${shown(highlights.atoms)}`);
});

// -------------------------------------------------------------------- search
group('search', async () => {
  const used = await call('carfax--~search_used_car_listings', {
    make: 'honda', model: 'accord', year_min: '2018', year_max: '2020', zip: '90210', page: 1, rows: 10,
  });
  assert(Array.isArray(used.listings), 'search_used listings is not an array');
  assert(used.listings.length === 0, `search_used listings should be empty, got ${used.listings.length}`);
  assert(used.totalListingCount === 0, `totalListingCount is ${shown(used.totalListingCount)}`);
  assert(Array.isArray(used.catalog) && used.catalog.length > 0, 'search_used catalog is empty; vPIC failed to answer');
  assert(Boolean(used.catalog[0].make) && Boolean(used.catalog[0].model), `catalog[0] is ${shown(used.catalog[0])}`);
  assert(used.search.zip === '90210' && used.search.page === 1 && used.search.rows === 10, `search echo is ${shown(used.search)}`);
  assert(Array.isArray(used.gaps) && used.gaps.length > 0, 'search_used has no gaps list');

  const byBody = await call('carfax--~search_cars_by_body_type', { body_type: 'SUV', make: 'subaru', zip: '90210' });
  assert(Array.isArray(byBody.catalog), 'search_cars_by_body_type catalog is not an array');
  assert(Array.isArray(byBody.listings) && byBody.listings.length === 0, 'search_cars_by_body_type listings should be []');
  assert(byBody.search.body_type === 'SUV', `body_type echo is ${shown(byBody.search.body_type)}`);

  const fresh = await call('carfax--~search_new_car_listings', { make: 'toyota', zip: '90210' });
  assert(fresh && typeof fresh === 'object', 'search_new_car_listings is not an object');
  assert(Array.isArray(fresh.listings) && fresh.listings.length === 0, 'search_new_car_listings listings should be []');
  assert(Array.isArray(fresh.catalog), 'search_new_car_listings catalog is not an array');
  assert(fresh.totalListingCount === 0, `search_new totalListingCount is ${shown(fresh.totalListingCount)}`);
});

// ------------------------------------------------------------------- reviews
group('reviews', async () => {
  const reviews = await call('carfax--~get_vehicle_reviews', { make: 'honda', model: 'accord', year: '2020' });
  assert(typeof reviews.total_reviews === 'number' && reviews.total_reviews > 0, `total_reviews is ${shown(reviews.total_reviews)}`);
  assert(Array.isArray(reviews.reviews) && reviews.reviews.length > 0, 'reviews array is empty');
  assert(typeof reviews.stats === 'object' && reviews.stats !== null, 'reviews.stats is not an object');
  assert(typeof reviews.stats.complaint_count === 'number', `stats.complaint_count is ${shown(reviews.stats.complaint_count)}`);
  assert(reviews.stats.complaint_count === reviews.total_reviews, 'stats.complaint_count disagrees with total_reviews');
  assert(reviews.average_rating === null && reviews.category_ratings === null, 'star ratings should stay null, not be invented');
  const first = reviews.reviews[0];
  assert('date' in first && 'components' in first && 'comments' in first, `review shape is ${shown(first)}`);
  assert(Array.isArray(reviews.gaps) && reviews.gaps.length > 0, 'reviews has no gaps list');
});

// ---------------------------------------------------------------------- gaps
group('gaps', async () => {
  const value = await call('carfax--~get_carfax_value', { vin: VIN });
  assert(value.available === false, `get_carfax_value.available is ${shown(value.available)}`);
  assert(typeof value.reason === 'string' && value.reason.length > 0, 'get_carfax_value has no reason');
  assert(value.onePrice === null && value.valueBadge === null && value.monthlyPayment === null, 'valuation fields should be null');

  const payment = await call('carfax--~get_estimated_payment', { vin: VIN });
  assert(payment.available === false, `get_estimated_payment.available is ${shown(payment.available)}`);
  assert(typeof payment.reason === 'string' && payment.reason.length > 0, 'get_estimated_payment has no reason');
  assert(payment.monthly_payment === null && payment.loan_amount === null, 'payment fields should be null');

  const dealer = await call('carfax--~get_dealer_details', { vin: VIN });
  assert(dealer.available === false, `get_dealer_details.available is ${shown(dealer.available)}`);
  assert(typeof dealer.reason === 'string' && dealer.reason.length > 0, 'get_dealer_details has no reason');
  assert(dealer.dealer === null && dealer.phone === null, 'dealer fields should be null');

  const photos = await call('carfax--~get_listing_photos', { vin: VIN });
  assert(photos.available === false, `get_listing_photos.available is ${shown(photos.available)}`);
  assert(typeof photos.reason === 'string' && photos.reason.length > 0, 'get_listing_photos has no reason');
  assert(Array.isArray(photos.photos) && photos.photos.length === 0, 'get_listing_photos.photos should be []');
});

// ------------------------------------------------------------------- history
// Slowest group (vPIC decode + recalls + ~2 MB complaints body + NCAP), so last.
group('history', async () => {
  const history = await call('carfax--~get_vehicle_history_summary', { vin: VIN });
  assert(history.vin === VIN, `history vin is ${shown(history.vin)}`);
  assert(history.vehicle && history.vehicle.make === 'HONDA', `history.vehicle.make is ${shown(history.vehicle?.make)}`);
  assert(typeof history.vehicle.year === 'number', `history.vehicle.year is ${shown(history.vehicle?.year)}`);
  assert(typeof history.recalls === 'object' && typeof history.recalls.count === 'number', `recalls.count is ${shown(history.recalls?.count)}`);
  assert(history.recalls.count >= 0, `recalls.count is ${shown(history.recalls.count)}`);
  assert(Array.isArray(history.recalls.items), 'recalls.items is not an array');
  assert(typeof history.complaints === 'object' && history.complaints !== null, 'complaints is not an object');
  assert(typeof history.complaints.count === 'number', `complaints.count is ${shown(history.complaints?.count)}`);
  assert(history.accidents === null, `accidents should be null, got ${shown(history.accidents)}`);
  assert(history.ownership === null && history.title_brand === null, 'ownership/title_brand should be null');
  assert(typeof history.flags === 'object' && typeof history.flags.has_recalls === 'boolean', 'history.flags is malformed');
  assert(Array.isArray(history.gaps) && history.gaps.length > 0, 'history has no gaps list');
  assert(history.sources.length >= 3, `history cites ${history.sources?.length} sources, expected at least 3`);
});

// ---------------------------------------------------------------------- main
const startedAt = Date.now();
for (const { name, fn } of groups) {
  const at = Date.now();
  const before = passed;
  try {
    await fn();
    console.log(`ok ${name} (${passed - before} checks, ${((Date.now() - at) / 1000).toFixed(1)}s)`);
  } catch (error) {
    failures.push(`${name}: ${error.message}`);
    console.log(`not ok ${name}: ${error.message}`);
  }
}

if (failures.length) {
  console.log(`\n${failures.length} failed group(s) after ${((Date.now() - startedAt) / 1000).toFixed(1)}s:`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exit(1);
}
console.log(`\n${passed} ok`);

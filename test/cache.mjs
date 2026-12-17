// Offline history cache test: stubs DNS and global fetch so
// get_vehicle_history_summary's 6-hour URL cache (LRU 100, single-flight) can
// be exercised without any upstream request. Run with `node test/cache.mjs`;
// exits 0 and prints "cache ok" when green.
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { ToolError } from '../lib/tools.mjs';

const TTL_MS = 6 * 60 * 60 * 1000;
const HISTORY_MODULE = '../endpoints/carfax--~get_vehicle_history_summary.mjs';

const decodeUrl = (vin) => `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${vin}?format=json`;
const recallsUrl = (make, model, year) =>
  `https://api.nhtsa.gov/recalls/recallsByVehicle?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&modelYear=${year}`;
const complaintsUrl = (make, model, year) =>
  `https://api.nhtsa.gov/complaints/complaintsByVehicle?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&modelYear=${year}`;
const ratingsListUrl = (make, model, year) =>
  `https://api.nhtsa.gov/SafetyRatings/modelyear/${year}/make/${encodeURIComponent(make)}/model/${encodeURIComponent(model)}`;
const RATINGS_DETAIL_URL = 'https://api.nhtsa.gov/SafetyRatings/VehicleId/1';

function jsonResponse(payload) {
  const text = JSON.stringify(payload);
  return {
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    body: (async function* body() {
      yield Buffer.from(text, 'utf8');
    })(),
  };
}

const attempts = new Map();
let rejectOnceUrl = null;
let rejectedOnce = false;

function resetFixtures() {
  attempts.clear();
  rejectOnceUrl = null;
  rejectedOnce = false;
}

const count = (url) => attempts.get(url) ?? 0;
const totalAttempts = () => [...attempts.values()].reduce((sum, n) => sum + n, 0);

async function fetchStub(url) {
  const href = String(url);
  attempts.set(href, count(href) + 1);
  if (rejectOnceUrl && href === rejectOnceUrl && !rejectedOnce) {
    rejectedOnce = true;
    throw new TypeError('simulated upstream failure');
  }
  const decodeMatch = /\/DecodeVinValues\/([^?]+)\?format=json$/.exec(href);
  if (decodeMatch) {
    // Unique make/model per VIN so recalls/complaints/NCAP-list URLs differ per VIN.
    const suffix = decodeMatch[1].slice(-6);
    return jsonResponse({ Results: [{ ModelYear: '2020', Make: 'Honda', Model: `Model${suffix}` }] });
  }
  if (href.includes('/recalls/recallsByVehicle')) return jsonResponse({ Count: 0, results: [] });
  if (href.includes('/complaints/complaintsByVehicle')) return jsonResponse({ count: 0, results: [] });
  if (href.includes('/SafetyRatings/modelyear/')) return jsonResponse({ Results: [{ VehicleId: 1 }] });
  if (href === RATINGS_DETAIL_URL) {
    return jsonResponse({
      Results: [{
        OverallRating: '5',
        OverallFrontCrashRating: '5',
        OverallSideCrashRating: '5',
        RolloverRating: '4',
      }],
    });
  }
  throw new Error(`unexpected URL in fetch stub: ${href}`);
}

// Each scenario gets its own module instance (query string changes the ESM
// cache key), so the module-level URL cache starts empty per scenario.
let scenarioCounter = 0;
async function freshHandler(tag) {
  scenarioCounter += 1;
  const mod = await import(`${HISTORY_MODULE}?scenario=${tag}-${scenarioCounter}`);
  assert.equal(typeof mod.handler, 'function', `history module ${tag}: handler export`);
  return mod.handler;
}

const origLookup = dns.lookup;
const origFetch = globalThis.fetch;
const origNow = Date.now;
let clockPatched = false;

function patchClock(now) {
  Date.now = () => now;
  clockPatched = true;
}

try {
  dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
  globalThis.fetch = fetchStub;

  // (a) single-flight + cache hit
  {
    resetFixtures();
    const handler = await freshHandler('single-flight');
    const VIN = '1HGCM82633A300001';
    const suffix = VIN.slice(-6);
    const expectedUrls = [
      decodeUrl(VIN),
      recallsUrl('honda', `Model${suffix}`, 2020),
      complaintsUrl('honda', `Model${suffix}`, 2020),
      ratingsListUrl('honda', `Model${suffix}`, 2020),
      RATINGS_DETAIL_URL,
    ];
    const [first, second] = await Promise.all([handler({ vin: VIN }), handler({ vin: VIN })]);
    assert.equal(first.vin, VIN, 'single-flight: first result vin');
    assert.equal(second.vin, VIN, 'single-flight: second result vin');
    assert.equal(attempts.size, 5, `single-flight: expected 5 unique URLs, saw ${attempts.size}`);
    for (const url of expectedUrls) {
      assert.equal(count(url), 1, `single-flight: ${url} fetched ${count(url)} times, expected 1`);
    }
    const before = totalAttempts();
    const third = await handler({ vin: VIN });
    assert.equal(third.vin, VIN, 'single-flight: third result vin');
    assert.equal(totalAttempts(), before, 'single-flight: cache hit must not add fetches');
  }

  // (b) LRU cap of 100 URLs
  {
    resetFixtures();
    const handler = await freshHandler('lru');
    const vins = Array.from({ length: 26 }, (_, i) => `1HGCM82633A${100001 + i}`);
    for (const vin of vins) {
      const result = await handler({ vin });
      assert.equal(result.vin, vin, `lru: handler result for ${vin}`);
    }
    // 26 VINs * 4 unique URLs (decode, recalls, complaints, NCAP list) + 1 shared NCAP detail = 105.
    assert.equal(attempts.size, 105, `lru: expected 105 unique URLs, saw ${attempts.size}`);
    assert.equal(count(RATINGS_DETAIL_URL), 1, 'lru: shared NCAP detail should be fetched once');
    const firstDecode = decodeUrl(vins[0]);
    assert.equal(count(firstDecode), 1, 'lru: first VIN decode fetched once before eviction');
    await handler({ vin: vins[0] });
    assert.equal(count(firstDecode), 2, 'lru: first VIN decode should be refetched after LRU eviction');
  }

  // (c) failed fetch is not cached; single-flight entry is cleaned up
  {
    resetFixtures();
    const handler = await freshHandler('failure');
    const VIN = '1HGCM82633A400001';
    const decode = decodeUrl(VIN);
    rejectOnceUrl = decode;
    await assert.rejects(handler({ vin: VIN }), (err) => {
      assert.ok(err instanceof ToolError, 'failure: first call must throw ToolError');
      assert.equal(err.code, 'fetch_failure', `failure: expected fetch_failure, got ${err.code}`);
      return true;
    });
    const second = await handler({ vin: VIN });
    assert.equal(second.vin, VIN, 'failure: second call result vin');
    assert.equal(rejectedOnce, true, 'failure: stub should have rejected once');
    assert.equal(count(decode), 2, `failure: decode URL attempted ${count(decode)} times, expected 2`);
  }

  // (d) 6-hour TTL boundary
  {
    resetFixtures();
    const handler = await freshHandler('ttl');
    const VIN = '1HGCM82633A500001';
    const decode = decodeUrl(VIN);
    const BASE = 1_800_000_000_000;

    patchClock(BASE);
    await handler({ vin: VIN });
    assert.equal(count(decode), 1, 'ttl: initial fetch');
    assert.equal(attempts.size, 5, 'ttl: initial 5 URLs');
    const baseline = totalAttempts();

    patchClock(BASE + TTL_MS - 1);
    await handler({ vin: VIN });
    assert.equal(totalAttempts(), baseline, 'ttl: 6h-1ms must still be a cache hit');

    patchClock(BASE + TTL_MS + 1);
    await handler({ vin: VIN });
    assert.equal(count(decode), 2, 'ttl: 6h+1ms must refetch the expired entry');
  }

  console.log('cache ok');
} finally {
  dns.lookup = origLookup;
  globalThis.fetch = origFetch;
  if (clockPatched) Date.now = origNow;
}

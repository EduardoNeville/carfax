// Offline HTTP contract test: spawns server.mjs on a free 127.0.0.1 port and
// checks the baseline routes, response envelope, error shapes and validation
// paths without touching any upstream. Run with `node test/contract.mjs`;
// exits 0 and prints "contract ok" when green.
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SERVER_PATH = fileURLToPath(new URL('../server.mjs', import.meta.url));
const VIN = '1HGCM82633A004352';

const RAW_IDS = [
  'carfax--~get_carfax_value',
  'carfax--~get_dealer_details',
  'carfax--~get_estimated_payment',
  'carfax--~get_listing_detail',
  'carfax--~get_listing_photos',
  'carfax--~get_vehicle_highlights',
  'carfax--~get_vehicle_history_summary',
  'carfax--~get_vehicle_reviews',
  'carfax--~search_cars_by_body_type',
  'carfax--~search_new_car_listings',
  'carfax--~search_used_car_listings',
];
const SCHEMA_KEYS = RAW_IDS.map((id) => id.replace(/[^A-Za-z0-9._-]/g, '_'));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function assertError(response, status, code, label) {
  assert.equal(response.status, status, `${label}: status ${response.status}, expected ${status}`);
  const { body } = response;
  assert.deepEqual(Object.keys(body).sort(), ['error', 'ok'], `${label}: error envelope keys`);
  assert.equal(body.ok, false, `${label}: ok must be false`);
  assert.ok(body.error && typeof body.error === 'object' && !Array.isArray(body.error), `${label}: error must be an object`);
  assert.deepEqual(Object.keys(body.error).sort(), ['code', 'message'], `${label}: error keys`);
  assert.equal(body.error.code, code, `${label}: error code ${body.error.code}, expected ${code}`);
  assert.equal(typeof body.error.message, 'string', `${label}: message must be a string`);
  assert.ok(body.error.message.length > 0, `${label}: message must not be empty`);
}

function assertValueEnvelope(response, label) {
  assert.equal(response.status, 200, `${label}: status ${response.status}, expected 200`);
  const { body } = response;
  assert.deepEqual(Object.keys(body).sort(), ['data', 'endpoint', 'ok'], `${label}: success envelope keys`);
  assert.equal(body.ok, true, `${label}: ok must be true`);
  assert.equal(body.endpoint, 'carfax--~get_carfax_value', `${label}: endpoint`);
  assert.ok(body.data && typeof body.data === 'object', `${label}: data must be an object`);
  assert.equal(body.data.vin, VIN, `${label}: data.vin must be uppercase`);
  assert.equal(body.data.available, false, `${label}: data.available must be false`);
  assert.equal(body.data.onePrice, null, `${label}: data.onePrice must be null`);
  assert.ok(Array.isArray(body.data.gaps) && body.data.gaps.length > 0, `${label}: data.gaps must be non-empty`);
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [SERVER_PATH], {
  env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) },
  stdio: ['ignore', 'ignore', 'pipe'],
});

let stderr = '';
child.stderr.setEncoding('utf8');
child.stderr.on('data', (chunk) => {
  stderr = (stderr + chunk).slice(-8000);
});

async function request(path, { method = 'GET', body, rawBody } = {}) {
  const init = { method };
  if (rawBody !== undefined) {
    init.body = rawBody;
    init.headers = { 'content-type': 'application/json' };
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'content-type': 'application/json' };
  }
  const res = await fetch(`${base}${path}`, init);
  const text = await res.text();
  assert.match(
    res.headers.get('content-type') ?? '',
    /^application\/json\b/,
    `${method} ${path}: content-type is ${res.headers.get('content-type')}`,
  );
  assert.equal(res.headers.get('cache-control'), 'no-store', `${method} ${path}: cache-control`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    assert.fail(`${method} ${path}: body is not JSON: ${text.slice(0, 120)}`);
  }
  return { status: res.status, body: parsed, headers: res.headers };
}

try {
  // Wait for the spawned server to answer /health (up to ~5 s).
  const deadline = Date.now() + 5000;
  let ready = false;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) break;
    try {
      const probe = await fetch(`${base}/health`);
      await probe.text();
      if (probe.status === 200) {
        ready = true;
        break;
      }
    } catch {
      // not listening yet
    }
    await sleep(50);
  }
  assert.ok(ready, `server did not become ready on ${base}\n${stderr}`);

  // GET /health
  const health = await request('/health');
  assert.equal(health.status, 200, 'health: status');
  assert.deepEqual(Object.keys(health.body).sort(), ['endpoints', 'ok', 'provider', 'uptime_s'], 'health: keys');
  assert.equal(health.body.ok, true, 'health: ok');
  assert.equal(health.body.provider, 'carfax', 'health: provider');
  assert.equal(health.body.endpoints, 11, 'health: endpoints');
  assert.equal(typeof health.body.uptime_s, 'number', 'health: uptime_s must be a number');

  // GET /openapi.json
  const openapi = await request('/openapi.json');
  assert.equal(openapi.status, 200, 'openapi: status');
  assert.equal(openapi.body.openapi, '3.1.0', 'openapi: version');
  const paths = openapi.body.paths;
  assert.ok(paths && typeof paths === 'object', 'openapi: paths must be an object');
  const expectedPaths = ['/health', '/openapi.json', '/v1/run', ...RAW_IDS.map((id) => `/v1/run/${id}`)];
  assert.deepEqual(Object.keys(paths).sort(), expectedPaths.sort(), 'openapi: path list');
  assert.ok(paths['/health'].get, 'openapi: /health must have get');
  assert.ok(paths['/openapi.json'].get, 'openapi: /openapi.json must have get');
  assert.ok(paths['/v1/run'].post, 'openapi: /v1/run must have post');
  for (const id of RAW_IDS) {
    assert.ok(paths[`/v1/run/${id}`]?.post, `openapi: /v1/run/${id} must have post`);
  }
  const schemas = openapi.body.components?.schemas;
  assert.ok(schemas && typeof schemas === 'object', 'openapi: components.schemas must be an object');
  assert.deepEqual(Object.keys(schemas).sort(), [...SCHEMA_KEYS].sort(), 'openapi: component schema keys');
  for (const key of SCHEMA_KEYS) {
    const schema = schemas[key];
    assert.equal(schema.type, 'object', `openapi: schema ${key} type`);
    assert.ok(schema.properties && typeof schema.properties === 'object', `openapi: schema ${key} properties`);
  }

  // POST /v1/run envelope success
  const envelope = await request('/v1/run', {
    method: 'POST',
    body: { endpoint: 'carfax--~get_carfax_value', input: { vin: VIN.toLowerCase() } },
  });
  assertValueEnvelope(envelope, 'envelope get_carfax_value');

  // POST /v1/run/<raw id> direct success
  const direct = await request('/v1/run/carfax--~get_carfax_value', {
    method: 'POST',
    body: { vin: VIN.toLowerCase() },
  });
  assertValueEnvelope(direct, 'direct get_carfax_value');

  // Envelope input validation
  const missingEndpoint = await request('/v1/run', { method: 'POST', body: { input: {} } });
  assertError(missingEndpoint, 400, 'invalid_input', 'missing endpoint');
  const badInput = await request('/v1/run', {
    method: 'POST',
    body: { endpoint: 'carfax--~get_carfax_value', input: [] },
  });
  assertError(badInput, 400, 'invalid_input', 'array input');
  const directBadInput = await request('/v1/run/carfax--~get_carfax_value', { method: 'POST', body: [] });
  assertError(directBadInput, 400, 'invalid_input', 'direct array input');

  // Malformed JSON
  const malformed = await request('/v1/run', { method: 'POST', rawBody: '{"endpoint":' });
  assertError(malformed, 400, 'invalid_json', 'malformed JSON envelope');
  const malformedDirect = await request('/v1/run/carfax--~get_carfax_value', { method: 'POST', rawBody: '{' });
  assertError(malformedDirect, 400, 'invalid_json', 'malformed JSON direct');

  // Unknown endpoint id on both routes
  const unknownEnvelope = await request('/v1/run', {
    method: 'POST',
    body: { endpoint: 'carfax--~not_a_real_endpoint', input: {} },
  });
  assertError(unknownEnvelope, 404, 'unknown_endpoint', 'unknown endpoint via envelope');
  const unknownDirect = await request('/v1/run/carfax--~not_a_real_endpoint', { method: 'POST', body: {} });
  assertError(unknownDirect, 404, 'unknown_endpoint', 'unknown endpoint via direct route');

  // Body over the 64 KiB cap
  const oversized = JSON.stringify({
    endpoint: 'carfax--~get_carfax_value',
    input: { vin: 'A'.repeat(70 * 1024) },
  });
  const tooLarge = await request('/v1/run', { method: 'POST', rawBody: oversized });
  assertError(tooLarge, 413, 'body_too_large', 'oversized body');

  // Method and route errors
  const wrongMethod = await request('/v1/run');
  assertError(wrongMethod, 405, 'method_not_allowed', 'GET /v1/run');
  const unknownRoute = await request('/unknown-route');
  assertError(unknownRoute, 404, 'not_found', 'GET /unknown-route');

  // Handler-level validation happens before any upstream fetch
  const badVin = await request('/v1/run', {
    method: 'POST',
    body: { endpoint: 'carfax--~get_listing_detail', input: { vin: 'SHORT' } },
  });
  assertError(badVin, 400, 'invalid_input', 'get_listing_detail invalid vin');
  const badBodyType = await request('/v1/run', {
    method: 'POST',
    body: { endpoint: 'carfax--~search_cars_by_body_type', input: { body_type: 'Spaceship' } },
  });
  assertError(badBodyType, 400, 'invalid_input', 'search_cars_by_body_type invalid body_type');
  const badYear = await request('/v1/run', {
    method: 'POST',
    body: { endpoint: 'carfax--~get_vehicle_reviews', input: { make: 'honda', model: 'accord', year: '20' } },
  });
  assertError(badYear, 400, 'invalid_input', 'get_vehicle_reviews invalid year');

  console.log('contract ok');
} finally {
  if (child.exitCode === null) {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      sleep(2000),
    ]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
}

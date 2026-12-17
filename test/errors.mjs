// Offline error-contract tests: fetchDoc failure mapping, server ToolError
// normalization, OpenAPI error responses, and history gap sanitization. No
// external network; upstreams are stubbed per test and restored in finally.
import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fetchDoc, ToolError } from '../lib/tools.mjs';
import { HANDLERS } from '../handler.mjs';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const PRELOAD_URL = pathToFileURL(fileURLToPath(new URL('./fixtures/stub-upstream.mjs', import.meta.url))).href;
const SERVER_PATH = fileURLToPath(new URL('../server.mjs', import.meta.url));
const PUBLIC_IP = '93.184.216.34';

const namedError = (name, message) => Object.assign(new Error(message), { name });
const jsonResponse = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

// ---------------------------------------------------------------- (a) fetchDoc
async function testFetchDocFailureMapping() {
  const realFetch = globalThis.fetch;
  const realDnsLookup = dns.lookup;
  const url = `https://${PUBLIC_IP}/`;
  try {
    globalThis.fetch = async () => {
      throw namedError('TimeoutError', 'The operation was aborted due to timeout');
    };
    await assert.rejects(
      fetchDoc(url),
      (err) => err instanceof ToolError && err.code === 'timeout',
      'fetch TimeoutError should map to ToolError timeout',
    );

    const streamBody = (error) => ({
      status: 200,
      url,
      headers: new Headers({ 'content-type': 'text/plain' }),
      body: {
        async *[Symbol.asyncIterator]() {
          throw error;
        },
      },
    });

    globalThis.fetch = async () => streamBody(namedError('TimeoutError', 'The operation was aborted due to timeout'));
    await assert.rejects(
      fetchDoc(url),
      (err) => err instanceof ToolError && err.code === 'timeout',
      'body stream TimeoutError should map to ToolError timeout',
    );

    globalThis.fetch = async () => streamBody(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
    await assert.rejects(
      fetchDoc(url),
      (err) => err instanceof ToolError && err.code === 'fetch_failure',
      'generic body read error should map to ToolError fetch_failure',
    );
  } finally {
    globalThis.fetch = realFetch;
    dns.lookup = realDnsLookup;
  }
}

// ----------------------------------------------------------- (b)+(c) server
function startStubServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', PRELOAD_URL, SERVER_PATH], {
      cwd: REPO_ROOT,
      env: { ...process.env, HOST: '127.0.0.1', PORT: '0' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error(`stubbed server did not listen within 10s:\n${stderr}`));
    }, 10_000);

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (settled) return;
      const match = stderr.match(/\[carfax\] listening on http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, port: Number(match[1]), stderr: () => stderr });
      }
    });
    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.once('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`stubbed server exited before listening (code=${code}, signal=${signal}):\n${stderr}`));
    });
  });
}

async function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  let timer;
  const exited = new Promise((resolve) => child.once('exit', () => resolve(true)));
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), 3000);
  });
  child.kill('SIGTERM');
  const stopped = await Promise.race([exited, timedOut]);
  clearTimeout(timer);
  if (!stopped && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
}

async function postJson(base, path, body) {
  const res = await globalThis.fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

function errorCodesFor(doc, path, method, status) {
  const response = doc.paths?.[path]?.[method]?.responses?.[status];
  assert.ok(response, `${method.toUpperCase()} ${path} is missing response ${status}`);
  const codes = response.content?.['application/json']?.schema?.properties?.error?.properties?.code?.enum;
  assert.ok(Array.isArray(codes), `${method.toUpperCase()} ${path} ${status} has no error code enum`);
  return [...codes].sort();
}

async function testServerErrorContractAndOpenapi() {
  const { child, port } = await startStubServer();
  const base = `http://127.0.0.1:${port}`;
  try {
    // make=timeout -> fetchDoc timeout -> documented 502 timeout
    const timedOut = await postJson(base, '/v1/run', {
      endpoint: 'carfax--~get_vehicle_reviews',
      input: { make: 'timeout', model: 'accord', year: '2020' },
    });
    assert.equal(timedOut.status, 502);
    assert.equal(timedOut.json.ok, false);
    assert.equal(timedOut.json.error.code, 'timeout');
    assert.equal(timedOut.json.error.message, 'the upstream source did not answer in time');

    // make=honda -> fetch TypeError -> fetch_failure normalized to 502 upstream_error
    const failed = await postJson(base, '/v1/run', {
      endpoint: 'carfax--~get_vehicle_reviews',
      input: { make: 'honda', model: 'accord', year: '2020' },
    });
    assert.equal(failed.status, 502);
    assert.equal(failed.json.ok, false);
    assert.equal(failed.json.error.code, 'upstream_error');
    assert.equal(failed.json.error.message, 'the upstream source failed or returned no usable data');

    const wrongMethod = await globalThis.fetch(`${base}/v1/run`);
    assert.equal(wrongMethod.status, 405);
    assert.equal((await wrongMethod.json()).error.code, 'method_not_allowed');

    const missingRoute = await globalThis.fetch(`${base}/no-such-route`);
    assert.equal(missingRoute.status, 404);
    assert.equal((await missingRoute.json()).error.code, 'not_found');

    // /health
    const healthRes = await globalThis.fetch(`${base}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.provider, 'carfax');
    assert.equal(health.endpoints, 11);
    assert.equal(typeof health.uptime_s, 'number');

    // /openapi.json
    const openapiRes = await globalThis.fetch(`${base}/openapi.json`);
    assert.equal(openapiRes.status, 200);
    const doc = await openapiRes.json();
    assert.equal(doc.openapi, '3.1.0');

    assert.deepEqual(errorCodesFor(doc, '/health', 'get', 405), ['method_not_allowed']);
    assert.deepEqual(errorCodesFor(doc, '/openapi.json', 'get', 405), ['method_not_allowed']);

    const envelopeExpected = [
      [400, ['invalid_input', 'invalid_json']],
      [404, ['unknown_endpoint']],
      [405, ['method_not_allowed']],
      [413, ['body_too_large']],
      [429, ['rate_limited']],
      [500, ['internal']],
      [502, ['timeout', 'upstream_error']],
    ];
    for (const [status, codes] of envelopeExpected) {
      assert.deepEqual(errorCodesFor(doc, '/v1/run', 'post', status), codes, `/v1/run ${status}`);
    }

    const endpointPaths = Object.keys(doc.paths).filter((p) => p.startsWith('/v1/run/') && p !== '/v1/run');
    assert.equal(endpointPaths.length, 11, 'expected 11 endpoint paths');
    assert.equal(Object.keys(doc.paths).length, 14, 'expected 3 fixed paths + 11 endpoint paths');
    assert.equal(Object.keys(doc.components.schemas).length, 11, 'expected 11 component schemas');

    const endpointExpected = [
      [400, ['invalid_input', 'invalid_json', 'not_found']],
      [404, ['unknown_endpoint']],
      [405, ['method_not_allowed']],
      [413, ['body_too_large']],
      [429, ['rate_limited']],
      [500, ['internal']],
      [502, ['timeout', 'upstream_error']],
    ];
    for (const path of endpointPaths) {
      for (const [status, codes] of endpointExpected) {
        assert.deepEqual(errorCodesFor(doc, path, 'post', status), codes, `${path} ${status}`);
      }
    }
  } finally {
    await stopServer(child);
  }
}

// ------------------------------------------- (d) history gaps + reviews JSON
async function testHistoryGapsAndReviewsNonJson() {
  const realFetch = globalThis.fetch;
  const realDnsLookup = dns.lookup;
  try {
    dns.lookup = async () => [{ address: PUBLIC_IP, family: 4 }];
    let respond = (input) => {
      const url = String(input);
      if (url.includes('DecodeVinValues/1HGCM82633A004352')) {
        return jsonResponse({ Results: [{ ModelYear: '2020', Make: 'Honda', Model: 'Accord' }] });
      }
      if (url.includes('recallsByVehicle')) return jsonResponse({ Count: 0, results: [] });
      if (url.includes('complaintsByVehicle')) return jsonResponse({ count: 0, results: [] });
      if (url.includes('SafetyRatings/modelyear/2020/')) return jsonResponse({ Results: [{ VehicleId: 4242 }] });
      if (url.includes('SafetyRatings/VehicleId/4242')) {
        return new Response('{"error":"UPSTREAM_SECRET_BODY"}', {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }
      return jsonResponse({ error: 'unexpected URL in stub' }, 404);
    };
    globalThis.fetch = async (input) => respond(input);

    const history = await HANDLERS['carfax--~get_vehicle_history_summary']({ vin: '1HGCM82633A004352' });
    const gaps = history.gaps.join('\n');
    assert.equal(gaps.includes('UPSTREAM_SECRET_BODY'), false, 'upstream body leaked into gaps');
    assert.match(gaps, /NCAP ratings unavailable/i);
    assert.equal(history.safety_ratings, null);

    respond = () => new Response('<html>not json</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    await assert.rejects(
      HANDLERS['carfax--~get_vehicle_reviews']({ make: 'honda', model: 'accord', year: '2020' }),
      (err) => err instanceof ToolError && err.code === 'upstream_error',
      'non-JSON complaints body should throw ToolError upstream_error',
    );
  } finally {
    globalThis.fetch = realFetch;
    dns.lookup = realDnsLookup;
  }
}

await testFetchDocFailureMapping();
await testServerErrorContractAndOpenapi();
await testHistoryGapsAndReviewsNonJson();
console.log('errors ok');

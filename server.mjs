import http from 'node:http';
import { ToolError } from './lib/tools.mjs';
import { PROVIDER, ENDPOINTS, HANDLERS } from './handler.mjs';

const HOST = process.env.HOST || '0.0.0.0';
// PORT=0 asks the OS for an ephemeral port; only an unset/blank/invalid value falls back to 8787.
const rawPort = process.env.PORT;
const parsedPort = rawPort === undefined || rawPort.trim() === '' ? NaN : Number(rawPort);
const PORT = Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535 ? parsedPort : 8787;
const BODY_LIMIT = 64 * 1024;
const HANDLER_TIMEOUT_MS = 20_000;
const STARTED_AT = Date.now();

const BY_ID = new Map(ENDPOINTS.map((row) => [row.id, row]));

class BodyTooLarge extends Error {}

const errorBody = (code, message) => ({ ok: false, error: { code, message } });

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return; // keep draining so the 413 can still be written
      bytes += chunk.length;
      if (bytes > BODY_LIMIT) {
        tooLarge = true;
        chunks.length = 0;
        reject(new BodyTooLarge(`${BODY_LIMIT} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (!tooLarge) reject(err);
    });
  });
}

// The gateway times out at 25 s, so cap each handler at 20 s; a hung upstream
// cannot pin a request forever.
function withTimeout(promise, endpointId) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new ToolError('timeout', `${endpointId} exceeded ${HANDLER_TIMEOUT_MS} ms`)),
      HANDLER_TIMEOUT_MS,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const STATUS_FOR = { invalid_input: 400, not_found: 400, rate_limited: 429, timeout: 502, upstream_error: 502 };

// A ToolError's message can quote an upstream body (fetchDoc includes a 200-char
// head on non-2xx). Only codes whose messages are authored here reach the client.
function clientMessage(code, err) {
  if (code === 'invalid_input') return err.message;
  if (code === 'not_found') return /^upstream responded/.test(err.message) ? 'not found upstream' : err.message;
  if (code === 'rate_limited') return 'the upstream source is rate limiting; retry shortly';
  if (code === 'timeout') return 'the upstream source did not answer in time';
  return 'the upstream source failed or returned no usable data';
}

async function runHandler(endpointId, input) {
  const handler = HANDLERS[endpointId];
  if (!handler) return { status: 404, payload: errorBody('unknown_endpoint', 'unknown endpoint') };
  try {
    const data = await withTimeout(handler(input), endpointId);
    return { status: 200, payload: { ok: true, endpoint: endpointId, data } };
  } catch (err) {
    if (err instanceof ToolError) {
      // Undocumented codes (fetch_failure, dns_failure, blocked_target,
      // upstream_forbidden, ...) collapse into upstream_error so the wire
      // contract only exposes the codes documented in BRIEF/OpenAPI.
      const code = Object.hasOwn(STATUS_FOR, err.code) ? err.code : 'upstream_error';
      return { status: STATUS_FOR[code], payload: errorBody(code, clientMessage(code, err)) };
    }
    console.error(`[carfax] handler ${endpointId} threw ${err?.name ?? 'Error'}: ${err?.message ?? err}`);
    return { status: 500, payload: errorBody('internal', 'internal error') };
  }
}

async function parseJsonBody(req) {
  const raw = await readBody(req);
  try {
    return { value: JSON.parse(raw) };
  } catch {
    return { error: { status: 400, payload: errorBody('invalid_json', 'request body is not valid JSON') } };
  }
}

async function runEnvelope(req) {
  const parsed = await parseJsonBody(req);
  if (parsed.error) return parsed.error;
  const body = parsed.value;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { status: 400, payload: errorBody('invalid_input', 'body must be a JSON object with "endpoint" and "input"') };
  }
  if (typeof body.endpoint !== 'string' || !body.endpoint.trim()) {
    return { status: 400, payload: errorBody('invalid_input', 'endpoint is required and must be a non-empty string') };
  }
  const endpointId = body.endpoint.trim();
  if (!BY_ID.has(endpointId)) return { status: 404, payload: errorBody('unknown_endpoint', 'unknown endpoint') };
  const input = body.input ?? {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { status: 400, payload: errorBody('invalid_input', 'input must be an object') };
  }
  return runHandler(endpointId, input);
}

// Convenience route advertised by /openapi.json: POST /v1/run/<id> takes the
// endpoint's input schema as its whole body.
async function runDirect(req, endpointId) {
  if (!BY_ID.has(endpointId)) return { status: 404, payload: errorBody('unknown_endpoint', 'unknown endpoint') };
  const parsed = await parseJsonBody(req);
  if (parsed.error) return parsed.error;
  const input = parsed.value ?? {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { status: 400, payload: errorBody('invalid_input', 'input must be an object') };
  }
  return runHandler(endpointId, input);
}

async function route(req) {
  const pathname = new URL(req.url ?? '/', `http://${HOST}:${PORT}`).pathname;
  const method = req.method ?? 'GET';
  const allow = (path, verb = 'POST') => ({
    status: 405,
    payload: errorBody('method_not_allowed', `${path} accepts ${verb}`),
  });

  if (pathname === '/health') {
    if (method !== 'GET') return allow(pathname, 'GET');
    return {
      status: 200,
      payload: {
        ok: true,
        provider: PROVIDER.id,
        endpoints: ENDPOINTS.length,
        uptime_s: Math.round((Date.now() - STARTED_AT) / 1000),
      },
    };
  }
  if (pathname === '/openapi.json') {
    if (method !== 'GET') return allow(pathname, 'GET');
    return { status: 200, payload: openapi };
  }
  if (pathname === '/v1/run') {
    if (method !== 'POST') return allow(pathname);
    return runEnvelope(req);
  }
  if (pathname.startsWith('/v1/run/')) {
    if (method !== 'POST') return allow('/v1/run/<endpoint>');
    let endpointId;
    try {
      endpointId = decodeURIComponent(pathname.slice('/v1/run/'.length));
    } catch {
      return { status: 400, payload: errorBody('invalid_input', 'malformed endpoint path') };
    }
    return runDirect(req, endpointId);
  }
  return { status: 404, payload: errorBody('not_found', 'no such route') };
}

// ---------------------------------------------------------------- OpenAPI 3.1
// Derived from ENDPOINTS, never hand-typed: one path per row, one component
// schema per row's input.
function schemaKey(id) {
  return id.replace(/[^A-Za-z0-9._-]/g, '_');
}

const COMPONENT_NAMES = new Map(ENDPOINTS.map((row) => [row.id, schemaKey(row.id)]));
if (new Set(COMPONENT_NAMES.values()).size !== COMPONENT_NAMES.size) {
  throw new Error('endpoint ids collide after OpenAPI component-name sanitising');
}

const errorSchema = (codes) => {
  const list = Array.isArray(codes) ? codes : [codes];
  return {
    description: `Error envelope: ${list.join(', ')}`,
    content: {
      'application/json': {
        schema: {
          type: 'object',
          required: ['ok', 'error'],
          properties: {
            ok: { type: 'boolean' },
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: { code: { type: 'string', enum: list }, message: { type: 'string' } },
            },
          },
        },
      },
    },
  };
};

const successResponse = (endpointId) => ({
  description: 'Handler result',
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['ok', 'endpoint', 'data'],
        properties: {
          ok: { type: 'boolean' },
          endpoint: { type: 'string', enum: [endpointId] },
          data: { type: 'object', description: 'Endpoint-specific payload; CARFAX-only fields are null or empty with a `gaps` list.' },
        },
      },
    },
  },
});

function buildOpenapi() {
  const schemas = Object.fromEntries(ENDPOINTS.map((row) => [COMPONENT_NAMES.get(row.id), row.input]));
  const paths = {
    '/health': {
      get: {
        operationId: 'health',
        summary: 'Liveness probe',
        responses: {
          200: {
            description: 'Service is up',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['ok', 'provider', 'endpoints', 'uptime_s'],
                  properties: {
                    ok: { type: 'boolean' },
                    provider: { type: 'string' },
                    endpoints: { type: 'integer' },
                    uptime_s: { type: 'number' },
                  },
                },
              },
            },
          },
          405: errorSchema('method_not_allowed'),
        },
      },
    },
    '/openapi.json': {
      get: {
        operationId: 'openapi',
        summary: 'This document',
        responses: {
          200: { description: 'OpenAPI 3.1 document' },
          405: errorSchema('method_not_allowed'),
        },
      },
    },
    '/v1/run': {
      post: {
        operationId: 'run',
        summary: 'Run any endpoint by id',
        description: 'Envelope route: `input` is validated by the endpoint named in `endpoint`.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['endpoint', 'input'],
                properties: {
                  endpoint: { type: 'string', enum: ENDPOINTS.map((row) => row.id) },
                  input: { type: 'object', description: 'Schema of the selected endpoint (see components.schemas).' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Handler result', content: { 'application/json': { schema: { type: 'object' } } } },
          400: errorSchema(['invalid_input', 'invalid_json']),
          404: errorSchema('unknown_endpoint'),
          405: errorSchema('method_not_allowed'),
          413: errorSchema('body_too_large'),
          429: errorSchema('rate_limited'),
          500: errorSchema('internal'),
          502: errorSchema(['upstream_error', 'timeout']),
        },
      },
    },
  };

  for (const row of ENDPOINTS) {
    paths[`/v1/run/${row.id}`] = {
      post: {
        operationId: row.id,
        summary: row.name,
        description: `${row.description}\n\nFree stand-in: see the endpoint's \`gaps\` array for the CARFAX-only fields it cannot return.`,
        tags: [row.category],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: `#/components/schemas/${COMPONENT_NAMES.get(row.id)}` } } },
        },
        responses: {
          200: successResponse(row.id),
          400: errorSchema(['invalid_input', 'invalid_json', 'not_found']),
          404: errorSchema('unknown_endpoint'),
          405: errorSchema('method_not_allowed'),
          413: errorSchema('body_too_large'),
          429: errorSchema('rate_limited'),
          500: errorSchema('internal'),
          502: errorSchema(['upstream_error', 'timeout']),
        },
      },
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: `${PROVIDER.name} free stand-in`,
      version: '0.1.0',
      description: PROVIDER.description,
      license: { name: 'Unlicensed stand-in; upstream data belongs to NHTSA' },
    },
    servers: [{ url: `http://${HOST}:${PORT}` }],
    tags: [{ name: 'automotive', description: 'Vehicle data' }],
    paths,
    components: { schemas },
  };
}

const openapi = buildOpenapi();

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  const startedAt = Date.now();
  const pathname = (() => {
    try {
      return new URL(req.url ?? '/', `http://${HOST}:${PORT}`).pathname;
    } catch {
      return req.url ?? '/';
    }
  })();
  let result;
  try {
    result = await route(req);
  } catch (err) {
    if (err instanceof BodyTooLarge) {
      res.setHeader('connection', 'close');
      result = { status: 413, payload: errorBody('body_too_large', `request body exceeds ${BODY_LIMIT / 1024} KiB`) };
    } else {
      console.error(`[carfax] ${req.method} ${pathname} threw ${err?.name ?? 'Error'}: ${err?.message ?? err}`);
      result = { status: 500, payload: errorBody('internal', 'internal error') };
    }
  }

  const payload = JSON.stringify(result.payload);
  try {
    res.writeHead(result.status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(payload),
      'cache-control': 'no-store',
    });
    res.end(payload);
  } catch (err) {
    console.error(`[carfax] failed to write ${result.status} for ${pathname}: ${err?.message ?? err}`);
  }

  const endpoint = pathname.startsWith('/v1/run')
    ? (result.payload?.endpoint ?? result.payload?.error?.code ?? '-')
    : '-';
  console.error(`[carfax] ${req.method} ${pathname} -> ${result.status} endpoint=${endpoint} ${Date.now() - startedAt}ms`);

  if (result.status === 413) req.resume();
});

server.listen(PORT, HOST, () => {
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : PORT;
  console.error(`[carfax] listening on http://${HOST}:${port} (${ENDPOINTS.length} endpoints, provider=${PROVIDER.id})`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}

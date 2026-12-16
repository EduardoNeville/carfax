import { fetchDoc, ToolError } from '../lib/tools.mjs';

const TTL_MS = 6 * 60 * 60 * 1000;
// Complaint bodies reach ~2 MB, so cap at 100 URLs; Map insertion order is the LRU order.
const CACHE_MAX = 100;
const cache = new Map(); // url -> { at, body }
const inflight = new Map(); // url -> Promise<body>

async function getJson(url, opts = {}) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL_MS) {
    cache.delete(url);
    cache.set(url, hit);
    return hit.body;
  }
  if (inflight.has(url)) return inflight.get(url);
  const pending = (async () => {
    const { text } = await fetchDoc(url, { accept: 'application/json', ...opts });
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new ToolError('upstream_error', `non-JSON response from ${new URL(url).host}`);
    }
    cache.delete(url);
    cache.set(url, { at: Date.now(), body });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return body;
  })();
  inflight.set(url, pending);
  try {
    return await pending;
  } finally {
    inflight.delete(url);
  }
}

const isoDate = (s) => {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s ?? '').trim());
  if (m) return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return s ? String(s).trim() : null;
};
// NHTSA uses '' and 'Not Rated' for untested variants; neither is a rating.
const rating = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && String(v).trim() !== '' ? n : null;
};
const clip = (s, max) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
};

// fetchDoc puts a 200-char head of a non-2xx upstream body into err.message, and
// response gaps are client-visible, so only the failure class (err.code) is named.
const NCAP_FAILURE = {
  timeout: 'NHTSA did not answer in time',
  rate_limited: 'NHTSA is rate limiting',
  not_found: 'NHTSA has no NCAP rating for this model',
  upstream_error: 'NHTSA returned an error',
  fetch_failure: 'NHTSA could not be reached',
  dns_failure: 'NHTSA host could not be resolved',
  blocked_target: 'the NCAP host was blocked by the network guard',
  invalid_input: 'the NCAP request was rejected',
};
const ncapGap = (err) => {
  const reason = Object.hasOwn(NCAP_FAILURE, err?.code) ? NCAP_FAILURE[err.code] : 'the upstream request failed';
  return `NHTSA NCAP ratings unavailable: ${reason}`;
};

// NCAP only answers for a single body style; a multi-variant model list is reported as a gap rather than guessed.
async function safetyRatings(year, make, model) {
  const listUrl = `https://api.nhtsa.gov/SafetyRatings/modelyear/${year}/make/${encodeURIComponent(make)}/model/${encodeURIComponent(model)}`;
  const list = (await getJson(listUrl))?.Results ?? [];
  if (list.length !== 1) {
    return { ratings: null, note: `NHTSA rates ${list.length} body styles for this model; no single rating applies to this VIN` };
  }
  const detailUrl = `https://api.nhtsa.gov/SafetyRatings/VehicleId/${list[0].VehicleId}`;
  const detail = (await getJson(detailUrl))?.Results?.[0];
  if (!detail) return { ratings: null, note: 'no NHTSA NCAP crash-test detail for this vehicle' };
  return {
    ratings: {
      overall: rating(detail.OverallRating),
      front_crash: rating(detail.OverallFrontCrashRating),
      side_crash: rating(detail.OverallSideCrashRating),
      rollover: rating(detail.RolloverRating),
      source: detailUrl,
    },
    note: null,
  };
}

export const handler = async (input) => {
  const vin = String(input?.vin ?? '').trim().toUpperCase();
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) {
    throw new ToolError('invalid_input', 'vin must be a 17-character VIN (letters I, O and Q are not used)');
  }

  const decodeUrl = `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${vin}?format=json`;
  const decoded = (await getJson(decodeUrl))?.Results?.[0] ?? {};
  const year = Number(decoded.ModelYear) || null;
  const makeRaw = decoded.Make || null;
  const make = makeRaw ? makeRaw.toLowerCase() : null; // NHTSA matches make/model in its own casing
  const model = decoded.Model || null;
  if (!year || !make || !model) throw new ToolError('not_found', `NHTSA vPIC could not decode VIN ${vin}`);

  const recallsUrl = `https://api.nhtsa.gov/recalls/recallsByVehicle?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&modelYear=${year}`;
  const complaintsUrl = `https://api.nhtsa.gov/complaints/complaintsByVehicle?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&modelYear=${year}`;
  const [recallBody, complaintBody] = await Promise.all([
    getJson(recallsUrl),
    // complaint bodies for popular models run ~2 MB and take >12 s; raise the cap so the default timeout cannot clip them.
    getJson(complaintsUrl, { maxBytes: 8_000_000, timeoutMs: 25_000 }),
  ]);

  const recallRows = recallBody?.results ?? recallBody?.Results ?? [];
  const recalls = recallRows.slice(0, 25).map((r) => ({
    campaign: r.NHTSACampaignNumber || null,
    component: r.Component || null,
    summary: clip(r.Summary, 1200),
    reported: isoDate(r.ReportReceivedDate),
    park_it: typeof r.parkIt === 'boolean' ? r.parkIt : null,
    park_outside: typeof r.parkOutSide === 'boolean' ? r.parkOutSide : null,
  }));

  const complaintRows = complaintBody?.results ?? [];
  const count = (v) => Number(v) || 0;
  const totals = complaintRows.reduce(
    (t, r) => ({ crash: t.crash + (r.crash === true), fire: t.fire + (r.fire === true), injuries: t.injuries + count(r.numberOfInjuries), deaths: t.deaths + count(r.numberOfDeaths) }),
    { crash: 0, fire: 0, injuries: 0, deaths: 0 },
  );
  complaintRows.sort((a, b) => (Date.parse(b.dateComplaintFiled) || 0) - (Date.parse(a.dateComplaintFiled) || 0));
  const complaints = complaintRows.slice(0, 15).map((r) => ({
    date: isoDate(r.dateOfIncident || r.dateComplaintFiled),
    components: r.components || null,
    summary: clip(r.summary, 300),
    crash: r.crash === true,
    fire: r.fire === true,
  }));

  const { ratings, note: ratingsNote } = await safetyRatings(year, make, model).catch((err) => ({
    ratings: null,
    note: ncapGap(err),
  }));

  const gaps = ['accident, ownership, service and title-brand history are CARFAX-proprietary; no free public source'];
  if (ratingsNote) gaps.push(ratingsNote);

  const sources = [
    { name: 'NHTSA vPIC DecodeVinValues', url: decodeUrl },
    { name: 'NHTSA Recalls API', url: recallsUrl },
    { name: 'NHTSA Complaints API', url: complaintsUrl },
  ];
  if (ratings) sources.push({ name: 'NHTSA NCAP SafetyRatings', url: ratings.source });

  return {
    vin,
    generated_at: new Date().toISOString(),
    vehicle: { year, make: makeRaw, model },
    flags: {
      has_recalls: recalls.length > 0,
      has_complaints: complaintRows.length > 0,
      has_crash_complaints: totals.crash > 0,
      has_fire_complaints: totals.fire > 0,
    },
    recalls: { count: Number(recallBody?.Count ?? recallRows.length), items: recalls },
    complaints: { count: Number(complaintBody?.count ?? complaintRows.length), ...totals, items: complaints },
    safety_ratings: ratings,
    accidents: null,
    ownership: null,
    service_records: null,
    title_brand: null,
    sources,
    gaps,
  };
};

export const endpoint = {
  id: 'carfax--~get_vehicle_history_summary',
  provider: 'carfax',
  name: 'Get vehicle history summary',
  description: 'Get a summary of the vehicle history including accidents, ownership, service records, and vehicle use. Returns boolean flags for quick checks plus detailed history objects with dates, locations, and descriptions. The VIN must correspond to an active listing.',
  price_micros: 0,
  category: 'automotive',
  tags: ['free', 'no-markup', 'history'],
  handler,
  input: {
    queryParams: {
      additionalProperties: false,
      type: 'object',
      properties: {
        vin: {
          description: 'Vehicle Identification Number (VIN) of an active CARFAX listing. Obtain from search_used_car_listings results.',
          type: 'string',
        },
      },
      required: ['vin'],
    },
  },
};

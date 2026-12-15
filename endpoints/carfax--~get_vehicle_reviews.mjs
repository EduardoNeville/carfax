// Consumer reviews are a CARFAX editorial product with no free feed; NHTSA owner
// complaints are the only keyless public owner-voice data for make/model/year.
import { fetchDoc, ToolError } from '../lib/tools.mjs';

const COMPLAINTS = 'https://api.nhtsa.gov/complaints/complaintsByVehicle';
const REVIEW_CAP = 20;
const SUMMARY_MAX = 500;
const GAP = 'star ratings, review titles and category breakdowns are CARFAX-proprietary; these are NHTSA owner complaints, not star reviews';

const bad = (msg) => new ToolError('invalid_input', msg);

function text(v, name) {
  if (typeof v !== 'string') throw bad(`${name} is required and must be a string`);
  const s = v.trim();
  if (!s) throw bad(`${name} must not be empty`);
  if (s.length > 60) throw bad(`${name} must be at most 60 characters`);
  if (!/^[A-Za-z0-9 .\-/]+$/.test(s)) throw bad(`${name} may only contain letters, digits, spaces, and - . /`);
  return s;
}

function year(v) {
  const s = typeof v === 'number' ? String(v) : v;
  if (typeof s !== 'string' || !/^\d{4}$/.test(s.trim())) throw bad('year must be a 4-digit year (YYYY)');
  const y = Number(s.trim());
  if (y < 1980 || y > new Date().getFullYear() + 1) throw bad(`year must be between 1980 and ${new Date().getFullYear() + 1}`);
  return s.trim();
}

// NHTSA sends "12/07/2026" (month/day/year) -> "2026-12-07"; anything else is left out.
function isoDate(raw) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(raw ?? '').trim());
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12 || Number(m[2]) < 1 || Number(m[2]) > 31) return null;
  return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

const plain = (v) => String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const component = (v) => (Array.isArray(v) ? v.map(plain).filter(Boolean).join(', ') : plain(v)) || null;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export const handler = async (input) => {
  const body = input?.body ?? input ?? {};
  const make = text(body.make, 'make');
  const model = text(body.model, 'model');
  const yr = year(body.year);

  const url = `${COMPLAINTS}?make=${encodeURIComponent(make)}&model=${encodeURIComponent(model)}&modelYear=${encodeURIComponent(yr)}`;
  const doc = await fetchDoc(url, { accept: 'application/json', timeoutMs: 20_000, maxBytes: 8_000_000 });
  let json;
  try {
    json = JSON.parse(doc.text);
  } catch {
    throw new ToolError('upstream_invalid', 'NHTSA complaints returned a non-JSON body');
  }
  const rows = Array.isArray(json?.results) ? json.results : [];

  const byComponent = new Map();
  let crash = 0, fire = 0, injuries = 0, deaths = 0;
  for (const r of rows) {
    if (r?.crash === true) crash += 1;
    if (r?.fire === true) fire += 1;
    injuries += num(r?.numberOfInjuries);
    deaths += num(r?.numberOfDeaths);
    const c = component(r?.components);
    if (c) for (const key of c.split(',').map((s) => s.trim()).filter(Boolean)) byComponent.set(key, (byComponent.get(key) ?? 0) + 1);
  }

  const reviews = rows
    .map((r) => {
      const date = isoDate(r?.dateComplaintFiled);
      return {
        date,
        components: component(r?.components),
        title: null,
        comments: plain(r?.summary).slice(0, SUMMARY_MAX) || null,
        crash: r?.crash === true,
        fire: r?.fire === true,
        injuries: num(r?.numberOfInjuries),
        deaths: num(r?.numberOfDeaths),
        odi_number: r?.odiNumber ?? null,
        sort_key: date ?? '',
      };
    })
    .sort((a, b) => (a.sort_key === b.sort_key ? 0 : b.sort_key.localeCompare(a.sort_key)))
    .slice(0, REVIEW_CAP)
    .map(({ sort_key, ...r }) => r);

  return {
    make,
    model,
    year: yr,
    total_reviews: rows.length,
    average_rating: null,
    rating_distribution: null,
    category_ratings: null,
    reviews,
    stats: {
      complaint_count: rows.length,
      crash_complaints: crash,
      fire_complaints: fire,
      injuries,
      deaths,
      by_component: Object.fromEntries([...byComponent].sort((a, b) => b[1] - a[1]).slice(0, 8)),
    },
    sources: [{ name: 'NHTSA complaints', url }],
    gaps: [GAP],
  };
};

export const endpoint = {
  id: 'carfax--~get_vehicle_reviews',
  provider: 'carfax',
  name: 'Get vehicle reviews',
  description:
    'Get consumer reviews for a specific vehicle make, model, and year. Returns individual reviews with ratings, title, comments, and category breakdowns (Exterior, Interior, Performance, Family, Cost), plus aggregate statistics including total reviews, average rating, and distribution by star rating.',
  price_micros: 0,
  category: 'automotive',
  tags: ['free', 'no-markup', 'reviews'],
  handler,
  input: {
    body: {
      additionalProperties: false,
      type: 'object',
      properties: {
        year: { description: 'Vehicle model year as a 4-digit string (e.g. 2023).', type: 'string' },
        model: { description: 'Vehicle model (e.g. Camry, Civic, F-150). Must correspond to the specified make.', type: 'string' },
        make: { description: 'Vehicle make (e.g. Toyota, Honda, Ford).', type: 'string' },
      },
      required: ['make', 'model', 'year'],
    },
    bodyType: 'json',
  },
};

// NHTSA vPIC has no body-style facet at all, so a body type can never be turned
// into real model rows. The catalog is only filled when the caller also supplies
// make + a year, and body_type never filters or invents rows.
import { fetchDoc, ToolError } from '../lib/tools.mjs';

const VPIC = 'https://vpic.nhtsa.dot.gov/api/vehicles/';
const CATALOG_LIMIT = 50;
const NO_LISTINGS = 'CARFAX sells dealer inventory; no free public listings feed exists, so listings is empty';
const BODY_TYPES = ['SUV', 'Sedan', 'Truck', 'Pickup', 'Minivan', 'Coupe', 'Convertible', 'Wagon', 'Hatchback'];

const bad = (msg) => new ToolError('invalid_input', msg);

function optText(v, name) {
  if (v == null) return null;
  if (typeof v !== 'string') throw bad(`${name} must be a string`);
  const s = v.trim();
  if (!s) throw bad(`${name} must not be empty`);
  if (!/^[\w][\w .,&'/-]{0,63}$/.test(s)) throw bad(`${name} must be a short plain word or phrase`);
  return s;
}

function optYear(v, name) {
  if (v == null) return null;
  if (typeof v !== 'string' || !/^\d{4}$/.test(v.trim())) throw bad(`${name} must be a 4-digit year (YYYY)`);
  return v.trim();
}

function optZip(v) {
  if (v == null) return null;
  if (typeof v !== 'string' || !/^\d{5}$/.test(v.trim())) throw bad('zip must be a 5-digit US ZIP code');
  return v.trim();
}

function bodyType(v) {
  if (v == null) throw bad(`body_type is required; accepted values: ${BODY_TYPES.join(', ')}`);
  if (typeof v !== 'string') throw bad('body_type must be a string');
  const found = BODY_TYPES.find((b) => b.toLowerCase() === v.trim().toLowerCase());
  if (!found) throw bad(`body_type must be one of: ${BODY_TYPES.join(', ')}`);
  return found;
}

async function modelsForMakeYear(make, year) {
  const url = `${VPIC}GetModelsForMakeYear/make/${encodeURIComponent(make)}/modelyear/${year}?format=json`;
  const doc = await fetchDoc(url, { accept: 'application/json', timeoutMs: 20_000, maxBytes: 4_000_000 });
  let json;
  try {
    json = JSON.parse(doc.text);
  } catch {
    throw new ToolError('upstream_invalid', 'NHTSA vPIC returned a non-JSON body');
  }
  const rows = Array.isArray(json.Results) ? json.Results : [];
  return {
    url,
    rows: rows.filter((r) => r?.Model_Name).map((r) => ({ make: r.Make_Name ?? null, model: r.Model_Name, model_id: r.Model_ID ?? null })),
  };
}

export const handler = async (input) => {
  // The ODP spec wraps query params; accept either that or a flat object.
  const q = (input && input.queryParams) || input || {};
  const zip = optZip(q.zip);
  const type = bodyType(q.body_type);
  // The published spec has no make/year fields; they are honoured when present so
  // the caller can still get a real model catalog alongside the empty listing set.
  const make = optText(q.make, 'make');
  const year_min = optYear(q.year_min, 'year_min');
  const year_max = optYear(q.year_max, 'year_max');
  if (year_min && year_max && Number(year_min) > Number(year_max)) throw bad('year_min must not exceed year_max');

  const year = year_min || year_max;
  let catalog = [];
  let catalog_note;
  let sourceUrl = VPIC;
  if (make && year) {
    const found = await modelsForMakeYear(make, year);
    sourceUrl = found.url;
    catalog = found.rows.slice(0, CATALOG_LIMIT);
    catalog_note = `NHTSA vPIC model names for ${make}, model year ${year}${year_min && year_max ? ' (year_min used)' : ''}: `
      + `${found.rows.length} model(s), showing at most ${CATALOG_LIMIT}. vPIC does not tag models by body style, so these rows are not filtered by ${type}.`;
  } else {
    catalog_note = `vPIC has no body-style catalog, so no model rows can be derived from body_type "${type}"; supply make plus year_min or year_max to also receive the model catalog for that make`;
  }

  return {
    search: { zip, body_type: type, make, year_min, year_max },
    listings: [],
    totalListingCount: 0,
    page: null,
    rows: null,
    catalog,
    catalog_note,
    sources: [{ name: 'NHTSA vPIC', url: sourceUrl }],
    gaps: [
      NO_LISTINGS,
      `body_type "${type}" cannot be applied: NHTSA vPIC has no body-style facet and there are no listings to filter`,
    ],
  };
};

export const endpoint = {
  id: 'carfax--~search_cars_by_body_type',
  provider: 'carfax',
  name: 'Search cars by body type',
  description: 'Search for used cars filtered by body style. Returns paginated listings matching the specified body type with the same vehicle detail structure as the general search endpoint.',
  price_micros: 0,
  category: 'automotive',
  tags: ['free', 'no-markup', 'body-type'],
  handler: 'carfax--~search_cars_by_body_type',
  input: {
    queryParams: {
      additionalProperties: false,
      type: 'object',
      properties: {
        zip: {
          description: '5-digit US ZIP code for search location.',
          type: 'string',
        },
        body_type: {
          description: 'Vehicle body type filter. Accepted values: SUV, Sedan, Truck, Pickup, Minivan, Coupe, Convertible, Wagon, Hatchback.',
          type: 'string',
        },
      },
      required: ['body_type'],
    },
  },
};

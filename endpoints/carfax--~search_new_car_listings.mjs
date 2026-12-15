// Same constraint as the used search: no free public inventory feed exists, so
// `listings` is always empty. MSRP and dealer data have no keyless source either;
// the only real rows returned are NHTSA vPIC model names.
import { fetchDoc, ToolError } from '../lib/tools.mjs';

const VPIC = 'https://vpic.nhtsa.dot.gov/api/vehicles/';
const CATALOG_LIMIT = 50;
const NO_LISTINGS = 'CARFAX sells dealer inventory; no free public listings feed exists, so listings is empty';
// The ODP spec for this endpoint has no year field, so a catalog can only be
// produced from what vPIC publishes newest: the catalog therefore needs a year.
const CATALOG_YEAR = String(new Date().getUTCFullYear());

const bad = (msg) => new ToolError('invalid_input', msg);

function optText(v, name) {
  if (v == null) return null;
  if (typeof v !== 'string') throw bad(`${name} must be a string`);
  const s = v.trim();
  if (!s) throw bad(`${name} must not be empty`);
  if (!/^[\w][\w .,&'/-]{0,63}$/.test(s)) throw bad(`${name} must be a short plain word or phrase`);
  return s;
}

function optZip(v) {
  if (v == null) return null;
  if (typeof v !== 'string' || !/^\d{5}$/.test(v.trim())) throw bad('zip must be a 5-digit US ZIP code');
  return v.trim();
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
  const make = optText(q.make, 'make');
  const model = optText(q.model, 'model');

  let catalog = [];
  let catalog_note;
  let sourceUrl = VPIC;
  if (make) {
    const found = await modelsForMakeYear(make, CATALOG_YEAR);
    sourceUrl = found.url;
    const wanted = model && model.toLowerCase();
    const matched = wanted ? found.rows.filter((r) => r.model.toLowerCase().includes(wanted)) : found.rows;
    catalog = matched.slice(0, CATALOG_LIMIT);
    catalog_note = `NHTSA vPIC model names for ${make}, model year ${CATALOG_YEAR}: ${matched.length} match(es)`
      + `${model ? ` for model "${model}"` : ''}, showing at most ${CATALOG_LIMIT}. New-car availability and MSRP are not part of this catalog.`;
  } else {
    catalog_note = 'catalog needs make: NHTSA vPIC lists model names per make + model year, and this endpoint has no year filter, so the current model year is used';
  }

  return {
    search: { zip, make, model },
    listings: [],
    totalListingCount: 0,
    page: null,
    rows: null,
    catalog,
    catalog_note,
    sources: [{ name: 'NHTSA vPIC', url: sourceUrl }],
    gaps: [
      NO_LISTINGS,
      'new-vehicle MSRP, dealer inventory and dealer contact details have no free public source',
    ],
  };
};

export const endpoint = {
  id: 'carfax--~search_new_car_listings',
  provider: 'carfax',
  name: 'Search new car listings',
  description: 'Search for new car listings on CARFAX with optional make and model filters. Returns paginated results with vehicle details, MSRP pricing, and dealer information. New car listings may not have mileage or history indicators.',
  price_micros: 0,
  category: 'automotive',
  tags: ['free', 'no-markup', 'listings'],
  handler: 'carfax--~search_new_car_listings',
  input: {
    queryParams: {
      additionalProperties: false,
      type: 'object',
      properties: {
        zip: {
          description: '5-digit US ZIP code for search location.',
          type: 'string',
        },
        model: {
          description: 'Vehicle model to filter by (e.g. Civic, Camry, F-150). Must correspond to the specified make.',
          type: 'string',
        },
        make: {
          description: 'Vehicle make to filter by (e.g. Honda, Toyota, Ford).',
          type: 'string',
        },
      },
    },
  },
};

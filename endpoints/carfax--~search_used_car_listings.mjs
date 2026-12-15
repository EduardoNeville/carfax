// No free public car-listing feed exists (CARFAX, Cars.com, CarGurus, CarMax and
// friends are paywalled or bot-walled), so `listings` is always empty. The model
// catalog is real NHTSA vPIC data; price/mileage/dealer fields are reported as
// gaps instead of invented.
import { fetchDoc, ToolError } from '../lib/tools.mjs';

const VPIC = 'https://vpic.nhtsa.dot.gov/api/vehicles/';
const CATALOG_LIMIT = 50;
const NO_LISTINGS = 'CARFAX sells dealer inventory; no free public listings feed exists, so listings is empty';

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

function optInt(v, name, min, max) {
  if (v == null) return null;
  if (!Number.isInteger(v)) throw bad(`${name} must be an integer`);
  if (v < min || v > max) throw bad(`${name} must be between ${min} and ${max}`);
  return v;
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
  const trim = optText(q.trim, 'trim');
  const exterior_color = optText(q.exterior_color, 'exterior_color');
  const sort = optText(q.sort, 'sort');
  const year_min = optYear(q.year_min, 'year_min');
  const year_max = optYear(q.year_max, 'year_max');
  if (year_min && year_max && Number(year_min) > Number(year_max)) throw bad('year_min must not exceed year_max');
  const page = optInt(q.page, 'page', 1, 10_000) ?? 1;
  const rows = optInt(q.rows, 'rows', 1, 100) ?? 50;
  const radius = optInt(q.radius, 'radius', 1, 500);

  const year = year_min || year_max;
  let catalog = [];
  let catalog_note;
  let sourceUrl = VPIC;
  if (make && year) {
    const found = await modelsForMakeYear(make, year);
    sourceUrl = found.url;
    const wanted = model && model.toLowerCase();
    const matched = wanted ? found.rows.filter((r) => r.model.toLowerCase().includes(wanted)) : found.rows;
    catalog = matched.slice(0, CATALOG_LIMIT);
    catalog_note = `NHTSA vPIC model names for ${make}, model year ${year}${year_min && year_max ? ' (year_min used)' : ''}: `
      + `${matched.length} match(es)${model ? ` for model "${model}"` : ''}, showing at most ${CATALOG_LIMIT}`;
  } else {
    catalog_note = 'NHTSA vPIC publishes model names per make + model year, so catalog needs make and year_min or year_max; without them catalog is empty';
  }

  return {
    search: { zip, make, model, trim, exterior_color, sort, year_min, year_max, radius, page, rows },
    listings: [],
    totalListingCount: 0,
    page,
    rows,
    catalog,
    catalog_note,
    sources: [{ name: 'NHTSA vPIC', url: sourceUrl }],
    gaps: [
      NO_LISTINGS,
      'trim, exterior_color, zip, radius, sort, price and mileage filters cannot be applied: there are no listings to filter',
    ],
  };
};

export const endpoint = {
  id: 'carfax--~search_used_car_listings',
  provider: 'carfax',
  name: 'Search used car listings',
  description: 'Search for used car listings on CARFAX with various filters. Returns paginated results with vehicle details, pricing, CARFAX history indicators, dealer information, and images. Each listing includes VIN, price, mileage, year, trim, exterior/interior color, accident/service/owner history summaries, and reliability ratings. Paginates via integer page counter; each page returns up to `rows` listings. The exterior_color and trim filters match the site\'s Exterior Color and Trim facets; a color or trim the site does not recognize yields an empty listings array with totalListingCount 0 rather than an error. year_min and year_max bound the model year inclusively and may be used alone or together; a year_min greater than year_max, or a non-4-digit year, is rejected as invalid input before any request is made.',
  price_micros: 0,
  category: 'automotive',
  tags: ['free', 'no-markup', 'listings'],
  handler: 'carfax--~search_used_car_listings',
  input: {
    queryParams: {
      additionalProperties: false,
      type: 'object',
      properties: {
        zip: {
          description: '5-digit US ZIP code for search location.', type: 'string',
        },
        trim: {
          description: "Trim level filter matching the site's Trim facet for the selected model, written exactly as CARFAX lists it (case-sensitive, e.g. LE, XSE, Unspecified). Several trims may be combined as a comma-separated list (e.g. LE,XSE) to match any of them. Omit to return all trims.", type: 'string',
        },
        exterior_color: {
          description: "Exterior color filter as a color name, matching the site's Exterior Color facet; observed values include Black, Gray, White, Silver, Blue, Red, Beige, Green, Gold, Unspecified. Case-insensitive. Several colors may be combined as a comma-separated list (e.g. Gray,Red) to match any of them. Omit to return all colors.", type: 'string',
        },
        model: {
          description: 'Vehicle model to filter by (e.g. Camry, Civic, F-150). Must correspond to the specified make.', type: 'string',
        },
        page: {
          description: 'Page number for pagination (1-based).', type: 'integer',
        },
        sort: {
          description: 'Sort order for results.', type: 'string',
        },
        radius: {
          description: 'Search radius in miles from the ZIP code.', type: 'integer',
        },
        rows: {
          description: 'Number of results per page (max 100).', type: 'integer',
        },
        year_min: {
          description: 'Earliest model year to include, inclusive, as a 4-digit year (YYYY). May be used alone or with year_max. Omit for no lower bound.', type: 'string',
        },
        make: {
          description: 'Vehicle make to filter by (e.g. Toyota, Honda, Ford, BMW, Subaru).', type: 'string',
        },
        year_max: {
          description: 'Latest model year to include, inclusive, as a 4-digit year (YYYY). May be used alone or with year_min; must not be less than year_min. Omit for no upper bound.', type: 'string',
        },
      },
    },
  },
};

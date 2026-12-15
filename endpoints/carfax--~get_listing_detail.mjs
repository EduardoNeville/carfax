import { fetchDoc, ToolError } from '../lib/tools.mjs';

const decodeUrl = (vin) => `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValuesExtended/${vin}?format=json`;
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const BLANK = new Set(['', 'Not Applicable']);

const clean = (v) => {
  const s = typeof v === 'string' ? v.trim() : v;
  return s == null || BLANK.has(s) ? null : s;
};
// vPIC uses 0 for "unknown" in the numeric columns.
const positive = (v, parse, factor = 1) => {
  const n = Number.parseFloat(clean(v) ?? '') / factor;
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};

const prune = (o) => Object.fromEntries(Object.entries(o)
  .map(([k, v]) => [k, v && typeof v === 'object' ? prune(v) : v])
  .filter(([, v]) => v != null && v !== '' && !(typeof v === 'object' && !Object.keys(v).length)));

// One upstream decode; nothing else about a paid listing is reachable for free.
async function decode(vin) {
  const url = decodeUrl(vin);
  const { text } = await fetchDoc(url, { accept: 'application/json', maxBytes: 1_000_000 });
  let row;
  try { row = JSON.parse(text).Results?.[0]; } catch { throw new ToolError('upstream_error', 'NHTSA vPIC returned non-JSON'); }
  if (!row || (!clean(row.Make) && !clean(row.Model))) throw new ToolError('not_found', `NHTSA vPIC has no decoding for VIN ${vin}`);
  return { row, url };
}

const specsOf = (r) => prune({
  year: positive(r.ModelYear),
  make: clean(r.Make),
  model: clean(r.Model),
  trim: clean(r.Trim),
  series: clean(r.Series),
  body_class: clean(r.BodyClass),
  vehicle_type: clean(r.VehicleType),
  doors: positive(r.Doors),
  engine: {
    cylinders: positive(r.EngineCylinders),
    displacement_l: positive(r.DisplacementL),
    hp: positive(r.EngineHP),
    model: clean(r.EngineModel),
    fuel_type: clean(r.FuelTypePrimary),
  },
  drive_type: clean(r.DriveType),
  transmission: clean(r.TransmissionStyle),
  gvwr: clean(r.GVWR),
  manufacturer: clean(r.Manufacturer),
  plant: { city: clean(r.PlantCity), state: clean(r.PlantState), country: clean(r.PlantCountry) },
});

export const handler = async (input) => {
  const vin = clean(input?.vin)?.toUpperCase();
  if (!vin || !VIN.test(vin)) throw new ToolError('invalid_input', 'vin must be a 17-character VIN (letters I, O and Q are not used)');
  const zip = clean(input?.zip);
  if (zip !== null && !/^\d{5}$/.test(zip)) throw new ToolError('invalid_input', 'zip must be a 5-digit US ZIP code');

  const { row, url } = await decode(vin);
  return {
    vin,
    generated_at: new Date().toISOString(),
    specs: specsOf(row),
    dealer: null,
    pricing: null,
    photos: [],
    history: null,
    seller_comments: null,
    sources: [{ name: 'NHTSA vPIC VIN Decoder', url }],
    gaps: [
      'dealer, pricing, photos and history exist only on CARFAX paid listings',
      'zip accepted but unused: no free location source',
    ],
  };
};

export const endpoint = {
  id: 'carfax--~get_listing_detail',
  provider: 'carfax',
  name: 'Get listing detail',
  description: 'Retrieve full details for a specific vehicle listing by VIN. Returns comprehensive data including specs, dealer info with business hours, all images, ownership/accident/service history, pricing with CARFAX Value badge, reliability ratings, and seller comments. The VIN must correspond to an active listing on CARFAX.',
  price_micros: 0,
  category: 'automotive',
  tags: ['free', 'no-markup', 'listing'],
  handler,
  input: {
    queryParams: {
      additionalProperties: false,
      type: 'object',
      properties: {
        zip: {
          description: '5-digit US ZIP code for location-specific data such as distance to dealer.',
          type: 'string',
        },
        vin: {
          description: 'Vehicle Identification Number (VIN) of an active CARFAX listing. Obtain from search_used_car_listings or search_new_car_listings results.',
          type: 'string',
        },
      },
      required: ['vin'],
    },
  },
};

import { ToolError } from '../lib/tools.mjs';

// Photos are dealer-supplied images behind the listing page, which carfax.eu
// robots.txt disallows. No keyless source maps a VIN to photo URLs; no request is made.

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/i;

function requireVin(input) {
  const v = typeof input?.vin === 'string' ? input.vin.trim().toUpperCase() : '';
  if (!VIN_RE.test(v)) throw new ToolError('invalid_input', 'vin must be a 17-character VIN');
  return v;
}

export const handler = async (input) => {
  const vin = requireVin(input);
  return {
    vin,
    available: false,
    photos: [],
    photo_sizes: null,
    reason:
      'CARFAX listing photos are dealer-supplied on listing pages; no free public source',
    sources: [],
    gaps: [
      'gallery URLs (large 640x480, medium 344x258, small 120x90) only exist on an active listing page',
      'no keyless API returns per-VIN vehicle photos, and inventing URLs is never acceptable',
    ],
    generated_at: new Date().toISOString(),
  };
};

export const endpoint = {
  id: 'carfax--~get_listing_photos',
  provider: 'carfax',
  name: 'Get listing photos',
  description:
    'Retrieve the photo gallery for a specific vehicle listing including image URLs in multiple sizes (large 640x480, medium 344x258, small 120x90). The VIN must correspond to an active listing.',
  price_micros: 0,
  category: 'automotive',
  tags: ['free', 'no-markup', 'photos'],
  handler,
  input: {
    queryParams: {
      additionalProperties: false,
      type: 'object',
      properties: {
        vin: {
          description:
            'Vehicle Identification Number (VIN) of an active CARFAX listing. Obtain from search_used_car_listings results.',
          type: 'string',
        },
      },
      required: ['vin'],
    },
  },
};

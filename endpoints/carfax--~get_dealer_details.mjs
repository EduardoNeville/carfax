import { ToolError } from '../lib/tools.mjs';

// Dealer fields exist only on CARFAX listing pages, which carfax.eu robots.txt disallows.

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
    dealer: null,
    name: null,
    address: null,
    phone: null,
    business_hours: null,
    ratings: null,
    badges: null,
    photos: [],
    reason:
      'dealer records live on CARFAX listing pages, which are not publicly available',
    sources: [],
    gaps: [
      'seller name, address, phone and hours are listing-only, with no free VIN-keyed source',
    ],
    generated_at: new Date().toISOString(),
  };
};

export const endpoint = {
  id: 'carfax--~get_dealer_details',
  provider: 'carfax',
  name: 'Get dealer detail',
  description:
    'Extract seller/dealer information from a vehicle listing including name, address, phone, business hours, ratings, badge details, and photos. The VIN must correspond to an active listing.',
  price_micros: 0,
  category: 'automotive',
  tags: ['free', 'no-markup', 'dealer'],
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

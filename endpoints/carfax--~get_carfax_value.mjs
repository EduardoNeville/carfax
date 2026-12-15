import { ToolError } from '../lib/tools.mjs';

// CARFAX Value is attached to an active listing; carfax.com geo-redirects this
// host to carfax.eu, whose robots.txt disallows /*vhr and /*report/. No request is made.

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
    onePrice: null,
    listingPrice: null,
    valueBadge: null,
    priceComparison: [],
    monthlyPayment: null,
    reason:
      'CARFAX Value needs an active CARFAX listing; carfax.com geo-redirects this host to carfax.eu, whose robots.txt disallows the report paths',
    sources: [],
    gaps: [
      'onePrice, listingPrice and the GREAT/GOOD/FAIR/HIGH badge are only served on an active listing page',
      'price comparison factors and the valuation API are listing-only, keyed by CARFAX listing id',
    ],
    generated_at: new Date().toISOString(),
  };
};

export const endpoint = {
  id: 'carfax--~get_carfax_value',
  provider: 'carfax',
  name: 'Get Carfax value',
  description:
    'Extract CARFAX Value pricing data and ratings for a vehicle listing. Returns the CARFAX price estimate (onePrice), listing price, the value badge (GREAT, GOOD, FAIR, HIGH, or null when CARFAX has not assigned a badge to the listing), price comparison arrows explaining the valuation factors, and monthly payment estimate. The VIN must correspond to an active listing.',
  price_micros: 0,
  category: 'automotive',
  tags: ['free', 'no-markup', 'value'],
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

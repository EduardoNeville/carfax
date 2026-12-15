import { ToolError } from '../lib/tools.mjs';

// The estimate is listing price x CARFAX assumptions (10% down, market rate,
// 60 months). No free US listing price exists, so no request is made.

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
    loan_amount: null,
    down_payment_percent: null,
    interest_rate: null,
    term_months: null,
    monthly_payment: null,
    reason:
      'payment estimates derive from listing price, and no free listing price exists',
    sources: [],
    gaps: [
      'loan amount comes from a CARFAX listing price; no free public US listing inventory exists',
      'down payment percent, interest rate and term are unpublished CARFAX assumptions',
    ],
    generated_at: new Date().toISOString(),
  };
};

export const endpoint = {
  id: 'carfax--~get_estimated_payment',
  provider: 'carfax',
  name: 'Get estimated payment',
  description:
    'Get the estimated monthly payment for a vehicle listing including loan amount, down payment, interest rate, and term. Uses standard assumptions (10% down, current market rate, 60 months). The VIN must correspond to an active listing.',
  price_micros: 0,
  category: 'automotive',
  tags: ['free', 'no-markup', 'pricing'],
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

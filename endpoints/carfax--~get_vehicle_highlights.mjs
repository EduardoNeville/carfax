import { fetchDoc, ToolError } from '../lib/tools.mjs';

const decodeUrl = (vin) => `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValuesExtended/${vin}?format=json`;
const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const BLANK = new Set(['', 'Not Applicable']);

const clean = (v) => {
  const s = typeof v === 'string' ? v.trim() : v;
  return s == null || BLANK.has(s) ? null : s;
};

// vPIC safety/tech columns -> the option label a listing would show. A label appears
// only when vPIC actually populated its column, so unticked rows never leak in.
const DRIVER_ASSIST = {
  ABS: 'Anti-lock Braking System',
  AdaptiveCruiseControl: 'Adaptive Cruise Control',
  AdaptiveDrivingBeam: 'Adaptive Driving Beam',
  AutoReverseSystem: 'Automatic Reverse Braking',
  BlindSpotIntervention: 'Blind Spot Intervention',
  BlindSpotMon: 'Blind Spot Monitoring',
  CIB: 'Crash Imminent Braking',
  DaytimeRunningLight: 'Daytime Running Lights',
  DynamicBrakeSupport: 'Dynamic Brake Support',
  ESC: 'Electronic Stability Control',
  ForwardCollisionWarning: 'Forward Collision Warning',
  LaneCenteringAssistance: 'Lane Centering Assistance',
  LaneDepartureWarning: 'Lane Departure Warning',
  LaneKeepSystem: 'Lane Keeping System',
  ParkAssist: 'Park Assist',
  PedestrianAutomaticEmergencyBraking: 'Pedestrian Automatic Emergency Braking',
  RearCrossTrafficAlert: 'Rear Cross Traffic Alert',
  RearVisibilitySystem: 'Rear Visibility System',
  SemiautomaticHeadlampBeamSwitching: 'Semiautomatic Headlamp Beam Switching',
  TractionControl: 'Traction Control',
};

const OTHER = {
  AutomaticPedestrianAlertingSound: 'Automatic Pedestrian Alerting Sound',
  EntertainmentSystem: 'Entertainment System',
  KeylessIgnition: 'Keyless Ignition',
  NavigationSystem: 'Navigation System',
  Pretensioner: 'Seat Belt Pretensioners',
  SeatBeltsAll: 'Seat Belts',
  SteeringLocation: 'Steering Location',
  TPMS: 'Tire Pressure Monitoring System',
};

const labels = (row, map) => Object.entries(map)
  .filter(([field]) => clean(row[field]) !== null)
  .map(([, label]) => label);

async function decode(vin) {
  const url = decodeUrl(vin);
  const { text } = await fetchDoc(url, { accept: 'application/json', maxBytes: 1_000_000 });
  let row;
  try { row = JSON.parse(text).Results?.[0]; } catch { throw new ToolError('upstream_error', 'NHTSA vPIC returned non-JSON'); }
  if (!row || (!clean(row.Make) && !clean(row.Model))) throw new ToolError('not_found', `NHTSA vPIC has no decoding for VIN ${vin}`);
  return { row, url };
}

export const handler = async (input) => {
  const vin = clean(input?.vin)?.toUpperCase();
  if (!vin || !VIN.test(vin)) throw new ToolError('invalid_input', 'vin must be a 17-character VIN (letters I, O and Q are not used)');

  const { row, url } = await decode(vin);
  const top = labels(row, DRIVER_ASSIST);
  const other = labels(row, OTHER);
  return {
    vin,
    top_options: top,
    other_options: other,
    atoms: null,
    features: [...top, ...other].join(', '),
    sources: [{ name: 'NHTSA vPIC VIN Decoder', url }],
    gaps: ['standardised atom options are CARFAX-proprietary'],
  };
};

export const endpoint = {
  id: 'carfax--~get_vehicle_highlights',
  provider: 'carfax',
  name: 'Get vehicle highlights',
  description: 'Retrieve vehicle specification highlights and features including top options, other options, standardized atom options, and a comprehensive comma-separated features string. The VIN must correspond to an active listing.',
  price_micros: 0,
  category: 'automotive',
  tags: ['free', 'no-markup', 'highlights'],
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

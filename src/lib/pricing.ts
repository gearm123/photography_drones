// The single place for Tripframe prices. Pay and commission are private: only publicPricing() output leaves the server.

export type ServiceId = 'phone' | 'camera' | 'drone'

/** In display order. */
export const serviceTierNames: Record<ServiceId, string> = {
  phone: 'Phone photography',
  camera: 'Camera photography',
  drone: 'Drone photography',
}

export const serviceIds = Object.keys(serviceTierNames) as ServiceId[]

type CountryPricing = {
  currency: string
  commissionPercent: number
  roundTo: number
  defaultHours: number
  minHours: number
  maxHours: number
  payPerHour: Record<ServiceId, number>
}

const thailand: CountryPricing = {
  currency: 'THB',
  commissionPercent: 15,
  roundTo: 50,
  defaultHours: 2,
  minHours: 1,
  maxHours: 8,
  payPerHour: { phone: 1000, camera: 1700, drone: 2600 },
}

// Keys are lower case. Other countries use the fallback, which matches Thailand for now.
const byCountry = new Map<string, CountryPricing>([['thailand', thailand]])
const fallback = thailand

export function publicPricing(country: string) {
  const pricing = byCountry.get(country.trim().toLowerCase()) ?? fallback
  const { currency, commissionPercent, roundTo, defaultHours, minHours, maxHours, payPerHour } = pricing
  return {
    currency,
    defaultHours,
    minHours,
    maxHours,
    tiers: serviceIds.map((id) => ({
      id,
      name: serviceTierNames[id],
      // Whole-number arithmetic, so 1000 + 15% does not round up past 1150.
      hourlyPrice: Math.ceil((payPerHour[id] * (100 + commissionPercent)) / (100 * roundTo)) * roundTo,
    })),
  }
}

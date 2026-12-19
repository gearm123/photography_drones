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
  /** Internal only: what the photographer earns and our cut. Never sent to customers. */
  commissionPercent: number
  defaultHours: number
  minHours: number
  maxHours: number
  payPerHour: Record<ServiceId, number>
  /** What the customer pays: the first hour, then each extra hour. */
  prices: Record<ServiceId, { firstHourPrice: number; extraHourPrice: number }>
}

const thailand: CountryPricing = {
  currency: 'THB',
  commissionPercent: 15,
  defaultHours: 2,
  minHours: 1,
  maxHours: 8,
  payPerHour: { phone: 1000, camera: 1700, drone: 2600 },
  prices: {
    phone: { firstHourPrice: 1150, extraHourPrice: 600 },
    camera: { firstHourPrice: 2000, extraHourPrice: 1000 },
    drone: { firstHourPrice: 3000, extraHourPrice: 1500 },
  },
}

// Keys are lower case. Other countries use the fallback, which matches Thailand for now.
const byCountry = new Map<string, CountryPricing>([['thailand', thailand]])
const fallback = thailand

export function publicPricing(country: string) {
  const pricing = byCountry.get(country.trim().toLowerCase()) ?? fallback
  const { currency, defaultHours, minHours, maxHours, prices } = pricing
  return {
    currency,
    defaultHours,
    minHours,
    maxHours,
    tiers: serviceIds.map((id) => ({
      id,
      name: serviceTierNames[id],
      ...prices[id],
      // Older app builds read this: it is the first-hour price.
      hourlyPrice: prices[id].firstHourPrice,
    })),
  }
}

/** The one place a booking total is computed: first hour plus each extra hour. */
export function bookingTotal(tier: { firstHourPrice: number; extraHourPrice: number }, hours: number): number {
  return tier.firstHourPrice + tier.extraHourPrice * (hours - 1)
}

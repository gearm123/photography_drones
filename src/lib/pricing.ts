// The single place for Tripframe prices. Pay is private: only toPublicPricing() output leaves the server.
import type { QueryDatabase } from './publicPhotographerApi.ts'

export type ServiceId = 'phone' | 'camera' | 'drone'

/** In display order. */
export const serviceTierNames: Record<ServiceId, string> = {
  phone: 'Phone photography',
  camera: 'Camera photography',
  drone: 'Drone photography',
}

export const serviceIds = Object.keys(serviceTierNames) as ServiceId[]

export type TierConfig = {
  id: ServiceId
  name: string
  /** What the customer pays: the first hour, then each extra hour. */
  firstHourPrice: number
  extraHourPrice: number
  /** Internal only: what the photographer earns. Never sent to customers. */
  payFirstHour: number
  payExtraHour: number
}

export type PricingConfig = {
  country: string
  currency: string
  defaultHours: number
  minHours: number
  maxHours: number
  tiers: TierConfig[]
  active: boolean
}

/** Used when the database has no active row, and while prerendering. Matches the seeded Thailand row. */
export const defaultPricing: PricingConfig = {
  country: 'Thailand',
  currency: 'THB',
  defaultHours: 2,
  minHours: 1,
  maxHours: 8,
  active: true,
  tiers: [
    { id: 'phone', name: serviceTierNames.phone, firstHourPrice: 1150, extraHourPrice: 600, payFirstHour: 1000, payExtraHour: 500 },
    { id: 'camera', name: serviceTierNames.camera, firstHourPrice: 2000, extraHourPrice: 1000, payFirstHour: 1700, payExtraHour: 850 },
    { id: 'drone', name: serviceTierNames.drone, firstHourPrice: 3000, extraHourPrice: 1500, payFirstHour: 2600, payExtraHour: 1300 },
  ],
}

export function toPublicPricing(config: PricingConfig) {
  const { currency, defaultHours, minHours, maxHours, tiers } = config
  return {
    currency,
    defaultHours,
    minHours,
    maxHours,
    tiers: tiers.map((tier) => ({
      id: tier.id,
      name: tier.name,
      firstHourPrice: tier.firstHourPrice,
      extraHourPrice: tier.extraHourPrice,
      // Older app builds read this: it is the first-hour price.
      hourlyPrice: tier.firstHourPrice,
    })),
  }
}

/** The hardcoded defaults as public prices. The live prices come from loadPricing(). */
export function publicPricing(_country: string) {
  return toPublicPricing(defaultPricing)
}

/** The one place a booking total is computed: first hour plus each extra hour. */
export function bookingTotal(tier: { firstHourPrice: number; extraHourPrice: number }, hours: number): number {
  return tier.firstHourPrice + tier.extraHourPrice * (hours - 1)
}

const MAX_PRICE = 1_000_000
const MAX_HOURS = 24

function whole(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= max
}

/** Checks a config from the admin form or the database. Errors block saving; see pricingWarnings for the rest. */
export function validatePricing(input: unknown): { ok: true; value: PricingConfig } | { ok: false; error: string } {
  const body = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const country = typeof body.country === 'string' ? body.country.trim() : ''
  if (country.length < 2 || country.length > 60 || /[<>]/.test(country)) return { ok: false, error: 'Enter a country name.' }
  const currency = typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : ''
  if (!/^[A-Z]{3}$/.test(currency)) return { ok: false, error: 'Enter a 3-letter currency code, such as THB.' }
  const { defaultHours, minHours, maxHours } = body
  if (!whole(defaultHours, MAX_HOURS) || !whole(minHours, MAX_HOURS) || !whole(maxHours, MAX_HOURS)) {
    return { ok: false, error: `Hours must be whole numbers from 1 to ${MAX_HOURS}.` }
  }
  if (minHours > defaultHours || defaultHours > maxHours) return { ok: false, error: 'Hours must satisfy min ≤ default ≤ max.' }

  const given = Array.isArray(body.tiers) ? (body.tiers as Record<string, unknown>[]) : []
  const tiers: TierConfig[] = []
  for (const id of serviceIds) {
    const tier = given.find((item) => item?.id === id)
    const label = serviceTierNames[id]
    const { firstHourPrice, extraHourPrice, payFirstHour, payExtraHour } = tier ?? {}
    if (![firstHourPrice, extraHourPrice, payFirstHour, payExtraHour].every((value) => whole(value, MAX_PRICE))) {
      return { ok: false, error: `${label}: every price and pay must be a whole positive number.` }
    }
    if ((extraHourPrice as number) > (firstHourPrice as number)) {
      return { ok: false, error: `${label}: the extra-hour price cannot be higher than the first-hour price.` }
    }
    tiers.push({
      id,
      name: typeof tier?.name === 'string' && tier.name.trim() ? tier.name.trim().slice(0, 60) : label,
      firstHourPrice: firstHourPrice as number,
      extraHourPrice: extraHourPrice as number,
      payFirstHour: payFirstHour as number,
      payExtraHour: payExtraHour as number,
    })
  }
  return { ok: true, value: { country, currency, defaultHours, minHours, maxHours, tiers, active: body.active === true } }
}

/** Things worth a second look, which do not block saving. */
export function pricingWarnings(config: PricingConfig): string[] {
  return config.tiers.flatMap((tier) => [
    ...(tier.payFirstHour >= tier.firstHourPrice ? [`${tier.name}: first-hour pay is not below the customer price.`] : []),
    ...(tier.payExtraHour >= tier.extraHourPrice ? [`${tier.name}: extra-hour pay is not below the customer price.`] : []),
  ])
}

const CACHE_MS = 60_000
const cache = new Map<string, { at: number; value: PricingConfig }>()

export function clearPricingCache(): void {
  cache.clear()
}

/**
 * The active prices for a country, kept for 60 seconds per function instance.
 * An unknown or inactive country gets the Thailand row, then the hardcoded defaults. A database error also falls back.
 */
export async function loadPricing(db: QueryDatabase, country: string): Promise<PricingConfig> {
  const key = country.trim().toLowerCase()
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
  try {
    const found = await db.sql`
      SELECT country, currency, default_hours, min_hours, max_hours, tiers, active
      FROM pricing_configs
      WHERE active = true AND (lower(country) = ${key} OR lower(country) = 'thailand')
    `
    const configs = (Array.isArray(found) ? (found as Record<string, unknown>[]) : []).flatMap((row) => {
      const parsed = validatePricing({
        country: row.country,
        currency: row.currency,
        defaultHours: row.default_hours,
        minHours: row.min_hours,
        maxHours: row.max_hours,
        tiers: typeof row.tiers === 'string' ? JSON.parse(row.tiers) : row.tiers,
        active: row.active,
      })
      return parsed.ok ? [parsed.value] : []
    })
    const value = configs.find((item) => item.country.toLowerCase() === key) ?? configs.find((item) => item.country.toLowerCase() === 'thailand') ?? defaultPricing
    cache.set(key, { at: Date.now(), value })
    return value
  } catch (error) {
    console.error(`pricing read failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return defaultPricing
  }
}

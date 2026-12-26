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
  /** Whole units of the currency; null means the service's first-hour price. */
  noShowFee: number | null
  lateCancelFee: number | null
  /** A "now" booking cancels free this long after a photographer is assigned. */
  cancelFreeWindowNowMinutes: number
  /** A scheduled booking cancels free until this long before it starts. */
  cancelFreeHoursScheduled: number
}

export function noShowFee(config: PricingConfig, service: string): number {
  return config.noShowFee ?? config.tiers.find((tier) => tier.id === service)?.firstHourPrice ?? 0
}

export function lateCancelFee(config: PricingConfig, service: string): number {
  return config.lateCancelFee ?? config.tiers.find((tier) => tier.id === service)?.firstHourPrice ?? 0
}

/** Used when the database has no active row, or the build cannot read the live prices. */
export const defaultPricing: PricingConfig = {
  country: 'Thailand',
  currency: 'THB',
  defaultHours: 2,
  minHours: 1,
  maxHours: 8,
  active: true,
  noShowFee: null,
  lateCancelFee: null,
  cancelFreeWindowNowMinutes: 5,
  cancelFreeHoursScheduled: 24,
  tiers: [
    { id: 'phone', name: serviceTierNames.phone, firstHourPrice: 1690, extraHourPrice: 790, payFirstHour: 1000, payExtraHour: 500 },
    { id: 'camera', name: serviceTierNames.camera, firstHourPrice: 2990, extraHourPrice: 1490, payFirstHour: 2100, payExtraHour: 1040 },
    { id: 'drone', name: serviceTierNames.drone, firstHourPrice: 3500, extraHourPrice: 1750, payFirstHour: 2625, payExtraHour: 1310 },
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

let buildPricing: ReturnType<typeof toPublicPricing> | null = null

/** For the prerender only: the live prices it read from the pricing API. */
export function setBuildPricing(pricing: ReturnType<typeof toPublicPricing> | null): void {
  buildPricing = pricing
}

/** The prices written into prerendered pages: the live ones when the build read them, else the hardcoded defaults. */
export function publicPricing(_country: string) {
  return buildPricing ?? toPublicPricing(defaultPricing)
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
  const fee = (value: unknown) => (value == null ? null : whole(value, MAX_PRICE) ? value : undefined)
  const noShow = fee(body.noShowFee)
  const lateCancel = fee(body.lateCancelFee)
  if (noShow === undefined || lateCancel === undefined) return { ok: false, error: 'Fees must be whole positive numbers, or empty for the first-hour price.' }
  const windowMinutes = body.cancelFreeWindowNowMinutes ?? 5
  const windowHours = body.cancelFreeHoursScheduled ?? 24
  if (typeof windowMinutes !== 'number' || !Number.isInteger(windowMinutes) || windowMinutes < 0 || windowMinutes > 1440) {
    return { ok: false, error: 'The free cancel window for "now" bookings is 0 to 1440 whole minutes.' }
  }
  if (typeof windowHours !== 'number' || !Number.isInteger(windowHours) || windowHours < 0 || windowHours > 72) {
    return { ok: false, error: 'The free cancel time for scheduled bookings is 0 to 72 whole hours.' }
  }
  return {
    ok: true,
    value: {
      country, currency, defaultHours, minHours, maxHours, tiers, active: body.active === true,
      noShowFee: noShow, lateCancelFee: lateCancel, cancelFreeWindowNowMinutes: windowMinutes, cancelFreeHoursScheduled: windowHours,
    },
  }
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
      SELECT country, currency, default_hours, min_hours, max_hours, tiers, active, no_show_fee, late_cancel_fee, cancel_free_window_now_minutes, cancel_free_hours_scheduled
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
        noShowFee: row.no_show_fee,
        lateCancelFee: row.late_cancel_fee,
        cancelFreeWindowNowMinutes: row.cancel_free_window_now_minutes,
        cancelFreeHoursScheduled: row.cancel_free_hours_scheduled,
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

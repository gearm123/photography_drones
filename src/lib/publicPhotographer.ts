import { currencyOptions, parseRating, serviceOptions, type Currency, type ServiceTier } from './leadRules.ts'
import { launchRuleForMissingLocation, placeOf, type PublicPlace } from './publicPlace.ts'

export type PublicPhotographer = PublicPlace & {
  id: string
  name: string
  location: string
  workingAreas: string
  specialties: ServiceTier[]
  hourlyRateCents: number | null
  currency: Currency | null
  portfolioUrls: string[]
  rating: number
}

const serviceValues = new Set<string>(serviceOptions.map((option) => option.value))
const currencies = new Set<string>(currencyOptions.map((option) => option.value))

export function isServiceTier(value: string): value is ServiceTier {
  return serviceValues.has(value)
}

export function profileVisibility(lead: {
  id: string
  name: string
  location: string
  workingAreas: string
  specialties: string[]
  hourlyRateCents: string
  currency: string
  portfolioUrls: string[]
  status: string
  phoneNormalized?: string
  rating?: string
}): { publish: false } | { publish: true; active: boolean; profile: PublicPhotographer } {
  const kept = lead.status === 'approved' || lead.status === 'suspended' || lead.status === 'deactivated'
  if (!kept) return { publish: false }

  const name = lead.name.trim()
  const location = lead.location.trim()
  const workingAreas = lead.workingAreas.trim() || location
  const specialties = lead.specialties.filter(isServiceTier).slice(0, 4)
  const place = location ? placeOf(location) : launchRuleForMissingLocation(lead.phoneNormalized ?? null)
  if (name.length < 2 || !place) return { publish: false }

  const cents = Number(lead.hourlyRateCents)
  const hourlyRateCents = Number.isInteger(cents) && cents >= 100 && cents <= 1_000_000 ? cents : null
  const currency = currencies.has(lead.currency) ? (lead.currency as PublicPhotographer['currency']) : null

  return {
    publish: true,
    active: lead.status === 'approved',
    profile: {
      id: lead.id,
      name,
      location,
      ...place,
      workingAreas,
      specialties,
      rating: parseRating(lead.rating ?? '') ?? 3,
      hourlyRateCents: currency ? hourlyRateCents : null,
      currency: hourlyRateCents ? currency : null,
      portfolioUrls: lead.portfolioUrls.filter((url) => url.startsWith('https://') || url.startsWith('http://')).slice(0, 3),
    },
  }
}

export function toPublicPhotographer(row: Record<string, unknown>): PublicPhotographer | null {
  if (row.active === false) return null
  const specialties = list(row.specialties).filter(isServiceTier).slice(0, 4)
  const name = text(row.display_name)
  const location = text(row.location)
  const workingAreas = text(row.working_areas)
  const place = location ? placeOf(location) : launchRuleForMissingLocation()
  if (!name || !place) return null
  const cents = integer(row.hourly_rate_cents)
  const currency = text(row.currency)
  const validCurrency = currencies.has(currency) ? (currency as PublicPhotographer['currency']) : null
  return {
    id: text(row.photographer_id),
    name,
    location,
    ...place,
    workingAreas,
    specialties,
    rating: parseRating(text(row.rating)) ?? 3,
    hourlyRateCents: validCurrency ? cents : null,
    currency: cents ? validCurrency : null,
    portfolioUrls: list(row.portfolio_urls).filter((url) => url.startsWith('https://') || url.startsWith('http://')).slice(0, 3),
  }
}

function text(value: unknown): string {
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  return ''
}

function integer(value: unknown): number | null {
  if (typeof value === 'bigint') value = Number(value)
  if (typeof value === 'string' && value.trim()) value = Number(value)
  if (typeof value !== 'number' || !Number.isInteger(value)) return null
  if (value < 100 || value > 1_000_000) return null
  return value
}

function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => text(item)).filter(Boolean)
  return []
}

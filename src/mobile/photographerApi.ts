export type PublicPhotographer = {
  id: string
  name: string
  location: string
  country: string | null
  region: string | null
  locationMissing: boolean
  rating: number
  services: string[]
  workingAreas: string
  specialties: string[]
  hourlyRateCents: number | null
  currency: string | null
  portfolioUrls: string[]
  photoUrl: string | null
}

export async function fetchPhotographers(baseUrl: string, specialty?: string, region?: string): Promise<PublicPhotographer[]> {
  const url = new URL('/api/photographers', baseUrl)
  if (specialty) url.searchParams.set('specialty', specialty)
  if (region) url.searchParams.set('region', region)
  const body = await readJson(url)
  if (!Array.isArray(body.photographers)) throw new Error('The photographer list was incomplete.')
  return body.photographers.map(readPhotographer)
}

export async function fetchPhotographer(baseUrl: string, id: string): Promise<PublicPhotographer> {
  const body = await readJson(new URL(`/api/photographers/${encodeURIComponent(id)}`, baseUrl))
  return readPhotographer(body.photographer)
}

export type Pricing = {
  currency: string
  defaultHours: number
  minHours: number
  maxHours: number
  tiers: { id: string; name: string; firstHourPrice: number; extraHourPrice: number; hourlyPrice: number }[]
}

export async function fetchPricing(baseUrl: string, country?: string): Promise<Pricing> {
  const url = new URL('/api/pricing', baseUrl)
  if (country) url.searchParams.set('country', country)
  const body = (await readJson(url)) as Partial<Pricing>
  if (typeof body.currency !== 'string' || !Array.isArray(body.tiers)) throw new Error('The price list was incomplete.')
  return body as Pricing
}

async function readJson(url: URL): Promise<Record<string, unknown>> {
  const response = await fetch(url, { headers: { Accept: 'application/json' } })
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (!response.ok) {
    const message = typeof body.error === 'string' ? body.error : `Request failed (${response.status}).`
    throw new PhotographerApiError(message, response.status)
  }
  return body
}

function readPhotographer(value: unknown): PublicPhotographer {
  if (!value || typeof value !== 'object') throw new Error('The photographer profile was incomplete.')
  const row = value as Record<string, unknown>
  const privateKeys = ['email', 'phone', 'equipment', 'experience', 'availability', 'status']
  if (privateKeys.some((key) => key in row)) throw new Error('The photographer profile included private applicant details.')
  if (typeof row.id !== 'string' || typeof row.name !== 'string' || typeof row.location !== 'string') {
    throw new Error('The photographer profile was incomplete.')
  }
  return {
    id: row.id,
    name: row.name,
    location: row.location,
    country: typeof row.country === 'string' ? row.country : null,
    region: typeof row.region === 'string' ? row.region : null,
    locationMissing: row.locationMissing === true,
    rating: typeof row.rating === 'number' ? row.rating : 3,
    services: Array.isArray(row.services) ? row.services.filter((item): item is string => typeof item === 'string') : ['phone'],
    workingAreas: typeof row.workingAreas === 'string' ? row.workingAreas : '',
    specialties: Array.isArray(row.specialties) ? row.specialties.filter((item): item is string => typeof item === 'string') : [],
    hourlyRateCents: typeof row.hourlyRateCents === 'number' ? row.hourlyRateCents : null,
    currency: typeof row.currency === 'string' ? row.currency : null,
    portfolioUrls: Array.isArray(row.portfolioUrls) ? row.portfolioUrls.filter((item): item is string => typeof item === 'string') : [],
    photoUrl: typeof row.photoUrl === 'string' ? row.photoUrl : null,
  }
}

export class PhotographerApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'PhotographerApiError'
    this.status = status
  }
}

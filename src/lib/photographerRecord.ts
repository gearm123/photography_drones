export type PhotographerRecord = {
  id: string
  name: string
  email: string
  phone: string
  phoneNormalized: string
  rating: string
  location: string
  equipment: string
  experience: string
  availability: string
  workingAreas: string
  hourlyRateCents: string
  currency: string
  specialties: string[]
  portfolioUrls: string[]
  status: string
  createdAt: string
  lineId: string
  utmSource: string
  utmCampaign: string
  /** 'line' for applications made in LINE. */
  source: string
  samplePhotos: number
}

type LeadRow = Record<string, unknown>

function text(value: unknown): string {
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  return ''
}

function textList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => text(item)).filter(Boolean)
  const raw = text(value)
  if (!raw) return []
  if (raw.startsWith('{') && raw.endsWith('}')) {
    return raw
      .slice(1, -1)
      .split(',')
      .map((item) => item.trim().replace(/^"|"$/g, ''))
      .filter(Boolean)
  }
  return [raw]
}

export function mapPhotographer(row: LeadRow): PhotographerRecord {
  const portfolioUrls = textList(row.portfolio_urls)
  const portfolioUrl = text(row.portfolio_url)
  const specialties = textList(row.specialties)
  return {
    id: text(row.id),
    name: text(row.name),
    email: text(row.email),
    phone: text(row.phone),
    phoneNormalized: text(row.phone_normalized),
    rating: text(row.rating) || '3.0',
    location: text(row.location),
    equipment: text(row.equipment),
    experience: text(row.experience),
    availability: text(row.availability),
    workingAreas: text(row.working_areas),
    hourlyRateCents: text(row.hourly_rate_cents),
    currency: text(row.currency),
    // A sign-up with no specialty is stored as 'multiple'; only older rows without a phone fall back to it.
    specialties:
      specialties.length > 0 ? specialties : row.specialization === 'multiple' && row.phone ? [] : textList(row.specialization),
    portfolioUrls: portfolioUrls.length > 0 ? portfolioUrls : portfolioUrl ? [portfolioUrl] : [],
    status: text(row.status) || 'pending',
    createdAt: text(row.created_at),
    lineId: text(row.line_id),
    utmSource: text(row.utm_source),
    utmCampaign: text(row.utm_campaign),
    source: text(row.source),
    samplePhotos: Number(row.sample_photos) || 0,
  }
}

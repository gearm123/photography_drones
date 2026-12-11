import type { PhotographerRecord } from './photographerRecord.ts'

const PORTFOLIO_KEYS = ['portfolio', 'portfolio2', 'portfolio3'] as const

/**
 * The full edit body for a partial one: the stored record in the shape the edit
 * form sends, with only the fields present in `sent` replaced.
 */
export function mergePhotographerEdit(
  current: PhotographerRecord,
  sent: Record<string, unknown>,
): Record<string, unknown> {
  const stored: Record<string, unknown> = {
    name: current.name,
    email: current.email,
    phone: current.phone,
    lineId: current.lineId ?? '',
    location: current.location,
    equipment: current.equipment,
    experience: current.experience,
    availability: current.availability,
    workingAreas: current.workingAreas,
    hourlyRate: current.hourlyRateCents ? (Number(current.hourlyRateCents) / 100).toFixed(2) : '',
    currency: current.currency,
    specialties: current.specialties,
    portfolios: current.portfolioUrls,
  }
  // Single portfolio fields are only read when there is no list, so spread the stored list into them.
  if (!('portfolios' in sent) && PORTFOLIO_KEYS.some((key) => key in sent)) {
    delete stored.portfolios
    PORTFOLIO_KEYS.forEach((key, index) => {
      stored[key] = current.portfolioUrls[index] ?? ''
    })
  }
  return { ...stored, ...sent }
}

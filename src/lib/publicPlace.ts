import { israelCities, thailandPlaces } from './photographerChoices.ts'

export type PublicPlace = {
  country: 'Thailand' | 'Israel' | null
  region: string | null
  locationMissing: boolean
}

const samuiAreas = new Set(['Koh Samui', 'Chaweng', 'Lamai', 'Bophut', 'Maenam', 'Choeng Mon'])

export function placeOf(location: string): PublicPlace {
  if ((thailandPlaces as readonly string[]).includes(location)) {
    return { country: 'Thailand', region: samuiAreas.has(location) ? 'Koh Samui' : location, locationMissing: false }
  }
  const country = (israelCities as readonly string[]).includes(location) ? 'Israel' : null
  return { country, region: location, locationMissing: false }
}

/**
 * TEMPORARY LAUNCH RULE: publish a photographer with no location as being in Thailand
 * when their phone is Thai. Returns null when the rule does not apply.
 *
 * Publishing passes the normalized phone. Reading passes nothing, because public profiles
 * hold no phone and only a profile that passed this rule is stored with an empty location.
 * To remove the rule, make this return null.
 */
export function launchRuleForMissingLocation(phoneNormalized?: string | null): PublicPlace | null {
  if (phoneNormalized !== undefined && !phoneNormalized?.startsWith('+66')) return null
  return { country: 'Thailand', region: null, locationMissing: true }
}

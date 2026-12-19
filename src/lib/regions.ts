/** Launch regions. A booking is only accepted within MAX_REGION_KM of one of these. */
export type Region = {
  id: string
  name: string
  country: string
  lat: number
  lng: number
  timeZone: string
  /** Fixed UTC offset of the time zone, used to read a start time sent without one. */
  utcOffset: string
}

export const MAX_REGION_KM = 80

export const launchRegions: readonly Region[] = [
  { id: 'koh-samui', name: 'Koh Samui', country: 'Thailand', lat: 9.512, lng: 100.0136, timeZone: 'Asia/Bangkok', utcOffset: '+07:00' },
  { id: 'phuket', name: 'Phuket', country: 'Thailand', lat: 7.8804, lng: 98.3923, timeZone: 'Asia/Bangkok', utcOffset: '+07:00' },
  { id: 'bangkok', name: 'Bangkok', country: 'Thailand', lat: 13.7563, lng: 100.5018, timeZone: 'Asia/Bangkok', utcOffset: '+07:00' },
]

export function regionById(id: string): Region | null {
  return launchRegions.find((region) => region.id === id) ?? null
}

export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180
  const h = Math.sin(rad(bLat - aLat) / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(rad(bLng - aLng) / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(h))
}

/** The nearest launch region within 80 km, or null. */
export function regionFor(lat: number, lng: number): Region | null {
  let best: { region: Region; distance: number } | null = null
  for (const region of launchRegions) {
    const distance = distanceKm(lat, lng, region.lat, region.lng)
    if (distance <= MAX_REGION_KM && (!best || distance < best.distance)) best = { region, distance }
  }
  return best?.region ?? null
}

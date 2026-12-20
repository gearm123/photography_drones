import { averageRating, jobPay, noShowPay } from '../../src/lib/earnings.ts'
import { loadPricing } from '../../src/lib/pricing.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'

type Row = Record<string, unknown>
const rows = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : [])

/**
 * Writes the photographer's ledger entry for a finished booking: their pay from the pricing config and what was captured.
 * Once per booking, so calling it again changes nothing. Returns false when there is nobody to pay.
 */
export async function recordLedger(db: QueryDatabase, bookingId: string | number, kind: 'job' | 'no_show'): Promise<boolean> {
  const booking = rows(await db.sql`SELECT * FROM bookings WHERE id = ${Number(bookingId)} LIMIT 1`)[0]
  if (!booking?.assigned_photographer_id) return false
  const pricing = await loadPricing(db, String(booking.country ?? ''))
  const captured = Number(booking.captured_amount ?? 0)
  const stored = booking.photographer_pay == null ? null : Number(booking.photographer_pay)
  const pay = kind === 'job' ? (stored ?? jobPay(pricing, String(booking.service), Number(booking.hours))) : noShowPay(pricing, String(booking.service), captured)
  const done = await db.sql`
    INSERT INTO photographer_ledger (booking_id, photographer_id, kind, pay, captured, currency)
    VALUES (${Number(booking.id)}, ${Number(booking.assigned_photographer_id)}, ${kind}, ${pay}, ${captured}, ${String(booking.currency)})
    ON CONFLICT (booking_id) DO NOTHING
    RETURNING id
  `
  if (kind === 'job' && rows(done).length > 0) await db.sql`UPDATE bookings SET completed_at = COALESCE(completed_at, now()) WHERE id = ${Number(booking.id)}`
  return rows(done).length > 0
}

/** Sets the photographer's public rating to the average of their customers' ratings. Dispatch ranks on it. */
export async function updatePhotographerRating(db: QueryDatabase, photographerId: string | number): Promise<number | null> {
  const given = rows(await db.sql`SELECT rating FROM bookings WHERE assigned_photographer_id = ${Number(photographerId)} AND rating IS NOT NULL`)
  const average = averageRating(given.map((row) => Number(row.rating)))
  if (average === null) return null
  await db.sql`UPDATE photographer_profiles SET rating = ${average} WHERE photographer_id = ${Number(photographerId)}`
  await db.sql`UPDATE photographer_leads SET rating = ${average} WHERE id = ${Number(photographerId)}`
  return average
}

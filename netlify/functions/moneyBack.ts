import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'

/** The money-back offer in public/terms and public/refunds covers this many completed bookings. */
export const MONEY_BACK_BOOKINGS = 20

/** Whether the offer is still open. False when the count cannot be read, so it is never promised by mistake. */
export async function moneyBackOpen(db: QueryDatabase): Promise<boolean> {
  try {
    // completed_at is set when a session is done (not for a no-show) and stays through a later refund.
    const found = await db.sql`SELECT count(*) AS n FROM bookings WHERE completed_at IS NOT NULL OR status = 'completed'`
    const row = (Array.isArray(found) ? (found as Record<string, unknown>[]) : [])[0]
    return row !== undefined && Number(row.n) < MONEY_BACK_BOOKINGS
  } catch (error) {
    console.error(`money-back count failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return false
  }
}

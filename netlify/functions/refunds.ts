import { REFUND_WINDOW_MS } from '../../src/lib/earnings.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { refundBooking } from './bookingPayments.ts'
import { lineSettings, realLineApi } from './line.ts'
import { localize, nextMondayLabel, refundNotice, type RefundNotice } from './lineFlex.ts'

type Row = Record<string, unknown>
const rows = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : [])

/** Tells the photographer (in their language) about a problem report. Never throws: a failed message must not undo the decision. */
export type Notifier = (photographerId: string, notice: RefundNotice) => Promise<void>

export const noNotifier: Notifier = async () => {}

/** Pushes on LINE when MESSENGER=line is set up and the photographer is linked. */
export function lineNotifier(db: QueryDatabase): Notifier {
  return async (photographerId, notice) => {
    try {
      const settings = process.env.MESSENGER?.trim() === 'line' ? lineSettings() : null
      if (!settings) return
      const found = rows(await db.sql`SELECT channel, language FROM photographer_availability WHERE photographer_id = ${Number(photographerId)}`)[0]
      if (!found?.channel) return
      await realLineApi(settings.token).push(String(found.channel), localize([refundNotice(notice)], found.language === 'en' ? 'en' : 'th'))
    } catch (error) {
      console.error(`refund notice failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
  }
}

export type Decision = { type: 'full' } | { type: 'partial'; amount: number } | { type: 'reject' }
export type Resolved = { ok: true; status: 'refunded' | 'partial' | 'rejected'; refunded: number; photographerPay: number | null } | { ok: false; status: number; error: string }

/**
 * The admin's decision on an open problem report. Refund full or partial uses the existing PayPal refund and cuts the
 * photographer's pay for the job in proportion (full = 0); reject changes nothing. The booking goes back to completed.
 */
export async function resolveRefund(
  db: QueryDatabase,
  bookingId: string | number,
  decision: Decision,
  notify: Notifier = noNotifier,
  refund: typeof refundBooking = refundBooking,
  now: number = Date.now(),
): Promise<Resolved> {
  const id = Number(bookingId)
  const booking = rows(await db.sql`SELECT * FROM bookings WHERE id = ${id} LIMIT 1`)[0]
  if (!booking) return { ok: false, status: 404, error: 'Booking not found.' }
  if (booking.status !== 'refund_requested') return { ok: false, status: 409, error: 'There is no open problem report for this booking.' }

  const captured = Number(booking.captured_amount ?? 0)
  const left = captured - Number(booking.refunded_amount ?? 0)
  let amount = 0
  if (decision.type !== 'reject') {
    amount = decision.type === 'full' ? left : decision.amount
    if (!Number.isInteger(amount) || amount < 1 || amount > left) return { ok: false, status: 400, error: left < 1 ? 'Nothing is left to refund on this booking.' : `Enter a whole refund amount from 1 to ${left}.` }
  }
  const outcome = decision.type === 'reject' ? 'rejected' : amount >= left ? 'refunded' : 'partial'

  // Claim first, so two clicks cannot refund twice.
  const claimed = rows(await db.sql`
    UPDATE bookings SET status = 'completed', refund_status = ${outcome}, refund_resolved_at = now(), updated_at = now()
    WHERE id = ${id} AND status = 'refund_requested' RETURNING id
  `)
  if (claimed.length === 0) return { ok: false, status: 409, error: 'That report was already decided. Refresh.' }

  if (decision.type !== 'reject') {
    try {
      await refund(id, amount, db)
    } catch (error) {
      await db.sql`UPDATE bookings SET status = 'refund_requested', refund_status = 'requested', refund_resolved_at = NULL, updated_at = now() WHERE id = ${id}`
      return { ok: false, status: 409, error: error instanceof Error ? error.message : 'The refund failed.' }
    }
  }

  const ledger = rows(await db.sql`SELECT pay, currency, payout_id FROM photographer_ledger WHERE booking_id = ${id} AND kind = 'job' LIMIT 1`)[0]
  const currentPay = ledger ? Number(ledger.pay) : null
  let photographerPay = currentPay
  if (ledger && currentPay !== null && decision.type !== 'reject' && captured > 0) {
    const stillPaid = captured - Number(booking.refunded_amount ?? 0) - amount
    photographerPay = outcome === 'refunded' ? 0 : Math.max(0, Math.round((currentPay * stillPaid) / captured))
    await db.sql`UPDATE photographer_ledger SET pay = ${photographerPay} WHERE booking_id = ${id} AND payout_id IS NULL`
    await db.sql`UPDATE bookings SET photographer_pay = ${photographerPay}, updated_at = now() WHERE id = ${id}`
  }

  if (booking.assigned_photographer_id != null) {
    const completed = new Date((booking.completed_at ?? booking.updated_at) as string | Date).getTime()
    const date = nextMondayLabel(Math.max(completed, now - REFUND_WINDOW_MS))
    const pay = { amount: photographerPay ?? 0, currency: String(booking.currency) }
    await notify(String(booking.assigned_photographer_id), outcome === 'refunded' ? { kind: 'refunded' } : outcome === 'partial' ? { kind: 'partial', pay, date } : { kind: 'rejected', pay, date })
  }
  return { ok: true, status: outcome, refunded: amount, photographerPay }
}

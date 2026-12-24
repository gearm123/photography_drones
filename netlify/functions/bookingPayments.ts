import { lateCancelFee, type PricingConfig } from '../../src/lib/pricing.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { database } from './leadHttp.ts'
import { capturePaypalAuthorization, paypalSettings, refundPaypalCapture, reauthorizePaypal, voidPaypalAuthorization } from './paypal.ts'

type Row = Record<string, unknown>

/** PayPal only honors an authorization for 3 days; after that it must be reauthorized before capture. */
const HONOR_MS = 3 * 24 * 60 * 60 * 1000

async function load(db: QueryDatabase, bookingId: string | number): Promise<Row> {
  const found = await db.sql`SELECT * FROM bookings WHERE id = ${Number(bookingId)} LIMIT 1`
  const booking = (Array.isArray(found) ? (found as Row[]) : [])[0]
  if (!booking) throw new Error('Booking not found.')
  return booking
}

function settings() {
  const found = paypalSettings()
  if (!found) throw new Error('PayPal is not configured.')
  return found
}

async function reauthorize(db: QueryDatabase, booking: Row): Promise<string> {
  const authorizationId = await reauthorizePaypal(settings(), String(booking.authorization_id), Number(booking.total_amount), String(booking.currency))
  await db.sql`UPDATE bookings SET authorization_id = ${authorizationId}, authorized_at = now(), updated_at = now() WHERE id = ${Number(booking.id)}`
  return authorizationId
}

/**
 * Renews the hold of an assigned scheduled booking once, when it is over 3 days old. The booking is marked first,
 * so a failure is not retried; it throws, with the booking row, for the caller to report.
 */
export async function renewHold(bookingId: string | number, db: QueryDatabase = database()): Promise<{ failed: Row; reason: string } | null> {
  const claimed = await db.sql`
    UPDATE bookings SET hold_renewal_at = now()
    WHERE id = ${Number(bookingId)} AND hold_renewal_at IS NULL AND mode = 'scheduled' AND status IN ('assigned', 'en_route')
      AND authorization_id IS NOT NULL AND capture_id IS NULL AND voided_at IS NULL AND authorized_at < ${new Date(Date.now() - HONOR_MS)}
    RETURNING *
  `
  const booking = (Array.isArray(claimed) ? (claimed as Row[]) : [])[0]
  if (!booking) return null
  try {
    await reauthorize(db, booking)
    return null
  } catch (error) {
    return { failed: booking, reason: error instanceof Error ? error.message : 'unknown error' }
  }
}

/**
 * Captures all of the booking's held money, or only `amount` (whole currency units); the rest is released.
 * Reauthorizes first when the hold is older than 3 days.
 */
export async function captureBooking(bookingId: string | number, amount?: number, db: QueryDatabase = database()): Promise<number> {
  const booking = await load(db, bookingId)
  const total = Number(booking.total_amount)
  const value = amount ?? total
  if (!booking.authorization_id) throw new Error('This booking has no PayPal authorization.')
  if (booking.capture_id) throw new Error('This booking was already captured.')
  if (booking.voided_at) throw new Error('This booking was already voided.')
  if (!Number.isInteger(value) || value < 1 || value > total) throw new Error('The capture amount must be a whole number up to the total.')

  const paypal = settings()
  let authorizationId = String(booking.authorization_id)
  const heldSince = new Date(booking.authorized_at as string | Date).getTime()
  if (!Number.isFinite(heldSince) || Date.now() - heldSince > HONOR_MS) authorizationId = await reauthorize(db, booking)
  const captureId = await capturePaypalAuthorization(paypal, authorizationId, value, String(booking.currency))
  await db.sql`
    UPDATE bookings SET capture_id = ${captureId}, captured_amount = ${value}, paid_at = now(), updated_at = now()
    WHERE id = ${Number(booking.id)}
  `
  return value
}

/** Releases the hold. Nothing to do when there is no hold, or it was captured or voided already. */
export async function voidBooking(bookingId: string | number, db: QueryDatabase = database()): Promise<void> {
  const booking = await load(db, bookingId)
  if (!booking.authorization_id || booking.capture_id || booking.voided_at) return
  await voidPaypalAuthorization(settings(), String(booking.authorization_id))
  await db.sql`UPDATE bookings SET voided_at = now(), updated_at = now() WHERE id = ${Number(booking.id)}`
}

/** Refunds part or all of what is still unrefunded of the capture. */
export async function refundBooking(bookingId: string | number, amount?: number, db: QueryDatabase = database()): Promise<number> {
  const booking = await load(db, bookingId)
  if (!booking.capture_id) throw new Error('This booking has no captured payment to refund.')
  const left = Number(booking.captured_amount) - Number(booking.refunded_amount)
  const value = amount ?? left
  if (!Number.isInteger(value) || value < 1 || value > left) throw new Error(`The refund must be a whole number up to ${left}.`)
  await refundPaypalCapture(settings(), String(booking.capture_id), value, String(booking.currency))
  await db.sql`UPDATE bookings SET refunded_amount = refunded_amount + ${value}, updated_at = now() WHERE id = ${Number(booking.id)}`
  return value
}

/** Charges the fee and releases the rest, or just releases the hold when there is no fee. */
export async function settleCancellation(bookingId: string | number, fee: number, db: QueryDatabase = database()): Promise<void> {
  if (fee > 0) await captureBooking(bookingId, fee, db)
  else await voidBooking(bookingId, db)
}

export type CancelQuote = { cancellable: boolean; fee: number; free: boolean }

/** What cancelling this booking now costs the customer. */
export function cancelQuote(booking: Row, pricing: PricingConfig, now = Date.now()): CancelQuote {
  const status = String(booking.status)
  if (status === 'payment_pending' || status === 'searching') return { cancellable: true, fee: 0, free: true }
  if (status !== 'assigned' && status !== 'en_route') return { cancellable: false, fee: 0, free: false }
  const time = (value: unknown) => new Date(value as string | Date).getTime()
  const free =
    booking.mode === 'now'
      ? now - time(booking.assigned_at ?? booking.created_at) <= pricing.cancelFreeWindowNowMinutes * 60_000
      : time(booking.start_at) - now >= pricing.cancelFreeHoursScheduled * 3_600_000
  const fee = free || !booking.authorization_id ? 0 : Math.min(lateCancelFee(pricing, String(booking.service)), Number(booking.total_amount))
  return { cancellable: true, fee, free }
}

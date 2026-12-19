import { createHmac, timingSafeEqual } from 'node:crypto'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { airwallexProvider } from './airwallex.ts'
import { authorizeBooking } from './bookingApi.ts'
import { json, saveFailed } from './leadHttp.ts'

type Row = Record<string, unknown>

export async function airwallexWebhook(req: Request, db: QueryDatabase, origin: string): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' })
  const secret = process.env.AIRWALLEX_WEBHOOK_SECRET?.trim()
  if (!secret) return json(503, { error: 'Webhooks are not configured.' })

  // The signature covers the timestamp followed by the exact bytes received, so verify before parsing.
  const raw = await req.text()
  const expected = Buffer.from(
    createHmac('sha256', secret)
      .update((req.headers.get('x-timestamp') ?? '') + raw)
      .digest('hex'),
  )
  const sent = Buffer.from(req.headers.get('x-signature') ?? '')
  if (expected.length !== sent.length || !timingSafeEqual(expected, sent)) {
    return json(401, { error: 'Invalid signature.' })
  }

  let event: { name?: unknown; data?: { object?: { id?: unknown } } }
  try {
    event = JSON.parse(raw)
  } catch {
    return json(400, { error: 'Invalid event.' })
  }
  const name = event?.name
  const intentId = event?.data?.object?.id
  // A failed attempt leaves the intent payable, so the booking stays payment_pending.
  if (
    (name !== 'payment_intent.requires_capture' && name !== 'payment_intent.cancelled') ||
    typeof intentId !== 'string'
  ) {
    return json(200, { ok: true })
  }

  try {
    const found = await db.sql`
      SELECT b.*, p.name AS photographer_name
      FROM bookings b
      LEFT JOIN photographer_leads p ON p.id = COALESCE(b.assigned_photographer_id, b.photographer_id)
      WHERE b.payment_id = ${intentId} AND b.payment_provider = 'airwallex'
      LIMIT 1
    `
    const booking = (Array.isArray(found) ? (found as Row[]) : [])[0]
    // Answer 200 for an intent that is not ours, so Airwallex does not retry it.
    if (!booking) return json(200, { ok: true })

    if (name === 'payment_intent.cancelled') {
      // Also covers a hold that expired before it was captured.
      await db.sql`
        UPDATE bookings SET status = 'cancelled', updated_at = now()
        WHERE id = ${Number(booking.id)} AND status IN ('payment_pending', 'awaiting_payment', 'authorized')
      `
      return json(200, { ok: true })
    }

    const status = await authorizeBooking(booking, db, origin)
    if (status === 'cancelled' || status === 'expired') {
      // Paid after the booking was closed: release the hold. A failure here is retried by Airwallex.
      const provider = airwallexProvider()
      if (!provider) return json(503, { error: 'Payments are unavailable right now.' })
      await provider.cancel({
        id: String(booking.id),
        customerToken: String(booking.customer_token),
        totalAmount: Number(booking.total_amount),
        currency: String(booking.currency),
        paymentId: intentId,
      })
    }
    return json(200, { ok: true })
  } catch (error) {
    return saveFailed('airwallex webhook', error)
  }
}

import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { sendBookingPush } from '../../src/lib/expoPush.ts'
import { json, saveFailed } from './leadHttp.ts'
import { capturePaypalOrder, paypalSettings, verifyPaypalWebhook } from './paypal.ts'

type Row = Record<string, unknown>
type Resource = {
  id?: unknown
  amount?: { currency_code?: unknown; value?: unknown }
  invoice_id?: unknown
  supplementary_data?: { related_ids?: { order_id?: unknown } }
  purchase_units?: { amount?: { currency_code?: unknown; value?: unknown } }[]
}

export async function paypalWebhook(req: Request, db: QueryDatabase): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' })
  const settings = paypalSettings()
  if (!settings?.webhookId) return json(503, { error: 'Webhooks are not configured.' })

  let event: { event_type?: unknown; resource?: Resource }
  try {
    event = JSON.parse(await req.text())
  } catch {
    return json(400, { error: 'Invalid event.' })
  }

  try {
    if (!(await verifyPaypalWebhook(settings, req.headers, event))) return json(401, { error: 'Invalid signature.' })

    const type = event.event_type
    const resource = event.resource ?? {}
    if (type !== 'CHECKOUT.ORDER.APPROVED' && type !== 'PAYMENT.CAPTURE.COMPLETED') return json(200, { ok: true })
    const orderId = type === 'CHECKOUT.ORDER.APPROVED' ? resource.id : resource.supplementary_data?.related_ids?.order_id
    if (typeof orderId !== 'string') return json(200, { ok: true })

    const found = await db.sql`
      SELECT * FROM bookings WHERE payment_id = ${orderId} AND payment_provider = 'paypal' LIMIT 1
    `
    const booking = (Array.isArray(found) ? (found as Row[]) : [])[0]
    // Answer 200 for an order that is not ours, so PayPal does not retry it.
    if (!booking) return json(200, { ok: true })

    const paid = type === 'CHECKOUT.ORDER.APPROVED' ? resource.purchase_units?.[0]?.amount : resource.amount
    const matches =
      paid?.currency_code === String(booking.currency) &&
      Number(paid?.value) === Number(booking.total_amount) &&
      (type === 'CHECKOUT.ORDER.APPROVED' || resource.invoice_id == null || resource.invoice_id === booking.reference)

    if (type === 'CHECKOUT.ORDER.APPROVED') {
      if (booking.status !== 'payment_pending') return json(200, { ok: true })
      if (!matches) {
        await flag(db, booking, 'PayPal order amount or currency does not match this booking. Not captured.')
        return json(200, { ok: true })
      }
      await capturePaypalOrder(settings, orderId)
      return json(200, { ok: true })
    }

    if (!matches) {
      await flag(db, booking, `PayPal capture ${String(resource.id)} does not match this booking's amount or currency. Check PayPal.`)
      return json(200, { ok: true })
    }
    // The status condition makes a repeated event change nothing and send nothing.
    const updated = await db.sql`
      UPDATE bookings SET status = 'searching', paid_at = now(), updated_at = now()
      WHERE id = ${Number(booking.id)} AND status = 'payment_pending'
      RETURNING id
    `
    if (Array.isArray(updated) && updated.length > 0) {
      await sendBookingPush(booking, 'searching')
    } else if (!['searching', 'assigned', 'en_route', 'in_progress', 'completed', 'completed_no_show', 'confirmed'].includes(String(booking.status))) {
      await flag(db, booking, `PayPal payment arrived while the booking was ${String(booking.status)}. Refund or reopen it manually.`)
    }
    return json(200, { ok: true })
  } catch (error) {
    return saveFailed('paypal webhook', error)
  }
}

async function flag(db: QueryDatabase, booking: Row, note: string): Promise<void> {
  await db.sql`UPDATE bookings SET review_note = ${note}, updated_at = now() WHERE id = ${Number(booking.id)}`
}

import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { sendBookingPush } from '../../src/lib/expoPush.ts'
import { notify } from './bookingApi.ts'
import { json, saveFailed } from './leadHttp.ts'
import { dispatchStart } from './dispatch.ts'
import { logMessenger } from './dispatchStore.ts'
import { lineAdminNewBooking } from './adminLine.ts'
import { sendCustomerEmail } from './customerEmail.ts'
import { authorizePaypalOrder, createPaypalOrder, PaypalError, paypalReturnUrl, paypalSettings, verifyPaypalWebhook } from './paypal.ts'

type Row = Record<string, unknown>
type Resource = {
  id?: unknown
  amount?: { currency_code?: unknown; value?: unknown }
  invoice_id?: unknown
  supplementary_data?: { related_ids?: { order_id?: unknown } }
  purchase_units?: { amount?: { currency_code?: unknown; value?: unknown } }[]
}

export async function paypalWebhook(req: Request, db: QueryDatabase, origin: string): Promise<Response> {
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
    // Money is only held on approval; captures are made by captureBooking, which records them itself.
    if (type !== 'CHECKOUT.ORDER.APPROVED') return json(200, { ok: true })
    const orderId = resource.id
    if (typeof orderId !== 'string') return json(200, { ok: true })

    const found = await db.sql`
      SELECT * FROM bookings WHERE payment_id = ${orderId} AND payment_provider = 'paypal' LIMIT 1
    `
    const booking = (Array.isArray(found) ? (found as Row[]) : [])[0]
    // Answer 200 for an order that is not ours, so PayPal does not retry it.
    if (!booking) return json(200, { ok: true })

    const paid = resource.purchase_units?.[0]?.amount
    const matches = paid?.currency_code === String(booking.currency) && Number(paid?.value) === Number(booking.total_amount)

    if (booking.status !== 'payment_pending') return json(200, { ok: true })
    if (!matches) {
      await flag(db, booking, 'PayPal order amount or currency does not match this booking. Not authorized.')
      return json(200, { ok: true })
    }
    // The same order id returns the same authorization, so a retried event is harmless.
    let authorizationId: string
    try {
      authorizationId = await authorizePaypalOrder(settings, orderId)
    } catch (error) {
      // Network errors, 5xx and these 4xx can pass: answer an error so PayPal sends the event again.
      if (!(error instanceof PaypalError) || error.status >= 500 || [401, 408, 409, 429].includes(error.status)) throw error
      console.error(`paypal webhook: ${booking.reference}: ${error.message}`)
      await recover(db, settings, booking, orderId, error)
      return json(200, { ok: true })
    }
    // The status condition makes a repeated event change nothing and send nothing.
    const updated = await db.sql`
      UPDATE bookings SET status = 'searching', authorization_id = ${authorizationId}, authorized_at = now(), payment_error = NULL, updated_at = now()
      WHERE id = ${Number(booking.id)} AND status = 'payment_pending'
      RETURNING id
    `
    if (Array.isArray(updated) && updated.length > 0) {
      await sendBookingPush(booking, 'searching')
      await sendCustomerEmail(db, booking.id, 'authorized')
      await lineAdminNewBooking(db, booking.id)
      await dispatchStart(String(booking.id))
      // Only the admin sets payment_pending_at, on a manual booking whose notice went out when it was made.
      if (booking.payment_pending_at == null) await notify({ ...booking, status: 'searching' }, origin)
    }
    return json(200, { ok: true })
  } catch (error) {
    return saveFailed('paypal webhook', error)
  }
}

const REFUSALS = ['INSTRUMENT_DECLINED', 'PAYER_CANNOT_PAY', 'TRANSACTION_REFUSED', 'PAYER_ACTION_REQUIRED', 'PAYER_ACCOUNT_RESTRICTED', 'PAYER_ACCOUNT_LOCKED_OR_CLOSED', 'CARD_EXPIRED', 'CARD_CLOSED']

/** Gives the customer a new order to approve, since the refused one cannot be authorized. */
async function recover(db: QueryDatabase, settings: NonNullable<ReturnType<typeof paypalSettings>>, booking: Row, orderId: string, error: PaypalError): Promise<void> {
  const alert = (detail: string) => logMessenger(db).alertAdmin(`Payment problem on ${booking.reference}`, detail)
    .catch((failed) => console.error(`paypal alert failed: ${failed instanceof Error ? failed.message : 'unknown error'}`))
  // Money may already be held on this order, so a second one could charge the customer twice.
  if (error.issues.includes('ORDER_ALREADY_AUTHORIZED')) {
    await flag(db, booking, 'PayPal says this order is already authorized. Check it in PayPal.')
    return alert(error.message)
  }
  const kind = error.issues.some((issue) => REFUSALS.includes(issue)) ? 'declined' : 'failed'
  let order: { orderId: string; approveUrl: string }
  try {
    order = await createPaypalOrder(settings, {
      reference: String(booking.reference),
      totalAmount: Number(booking.total_amount),
      currency: String(booking.currency),
      payer: { name: String(booking.customer_name ?? ''), phone: String(booking.customer_phone ?? ''), email: String(booking.customer_email ?? '') },
      locale: booking.payment_locale == null ? undefined : String(booking.payment_locale),
      replaces: orderId,
    }, paypalReturnUrl(booking))
  } catch (failed) {
    if (booking.payment_error == null) {
      await db.sql`UPDATE bookings SET payment_error = ${kind} WHERE id = ${Number(booking.id)} AND status = 'payment_pending'`
      await alert(`${error.message} A new order could not be created yet.`)
    }
    throw failed
  }
  // updated_at stays, because the payment window that expires unpaid bookings counts from it.
  const saved = await db.sql`
    UPDATE bookings SET payment_id = ${order.orderId}, payment_link = ${order.approveUrl}, payment_error = ${kind}
    WHERE id = ${Number(booking.id)} AND payment_id = ${orderId} AND status = 'payment_pending'
    RETURNING id
  `
  if (kind === 'failed' && Array.isArray(saved) && saved.length > 0) await alert(`${error.message} The customer has a new payment link.`)
}

async function flag(db: QueryDatabase, booking: Row, note: string): Promise<void> {
  await db.sql`UPDATE bookings SET review_note = ${note}, updated_at = now() WHERE id = ${Number(booking.id)}`
}

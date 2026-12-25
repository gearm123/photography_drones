import { actionAllowed, bookingActions, bookingStatuses, bookingStatusLabel, type AdminBooking } from '../../src/lib/bookingStatus.ts'
import { bestEffortPhone } from '../../src/lib/leadRules.ts'
import { customerBookingUrl } from '../../src/lib/bookingLink.ts'
import { sendBookingPush } from '../../src/lib/expoPush.ts'
import { checkPaymentLink, PAYMENT_LINK_DOMAINS } from '../../src/lib/paymentLinks.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { json, readJson, saveFailed } from './leadHttp.ts'
import { paymentProvider } from './paymentProvider.ts'
import { createPaypalOrder, paypalReturnUrl, paypalSettings } from './paypal.ts'
import { lineAdminNewBooking } from './adminLine.ts'
import { sendCustomerEmail } from './customerEmail.ts'
import { recordLedger } from './earnings.ts'
import { refundBooking, settleCancellation } from './bookingPayments.ts'
import { lineNotifier, resolveRefund, type Decision, type Notifier } from './refunds.ts'
import { lateCancelFee, loadPricing } from '../../src/lib/pricing.ts'

type Row = Record<string, unknown>

export async function listBookings(req: Request, db: QueryDatabase): Promise<Response> {
  const status = new URL(req.url).searchParams.get('status') ?? ''
  if (status && !bookingStatuses.some((item) => item.value === status)) return json(400, { error: 'Unknown booking status.' })

  try {
    const found = await db.sql`
      SELECT b.*, p.name AS photographer_name, p.phone AS photographer_phone, p.phone_normalized AS photographer_phone_normalized
      FROM bookings b
      LEFT JOIN photographer_leads p ON p.id = COALESCE(b.assigned_photographer_id, b.photographer_id)
      WHERE ${status} = '' OR b.status = ${status}
      ORDER BY b.created_at DESC, b.id DESC
      LIMIT 500
    `
    return json(200, { bookings: rows(found).map(toAdminBooking) })
  } catch (error) {
    return saveFailed('admin bookings', error)
  }
}

export async function actOnBooking(req: Request, db: QueryDatabase, notify: Notifier = lineNotifier(db), refundFn = refundBooking): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  if (parsed.body.action === 'delete') return deleteBooking(req, db)
  if (parsed.body.action === 'refund') return refund(req, db, parsed.body.amount)
  if (parsed.body.action === 'refund_decision') return decideRefund(req, db, parsed.body, notify, refundFn)
  const rule = bookingActions.find((item) => item.value === parsed.body.action)
  if (!rule) return json(400, { error: 'Unknown booking action.' })

  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-2) ?? ''
  if (!/^\d{1,15}$/.test(id)) return json(404, { error: 'Booking not found.' })

  const needsLink = rule.value === 'send_link' || rule.value === 'replace_link'
  const link = needsLink ? checkPaymentLink(String(parsed.body.paymentLink ?? '')) : null
  if (needsLink && !link) {
    return json(400, { error: `Enter an https payment link from: ${Object.keys(PAYMENT_LINK_DOMAINS).join(', ')}.` })
  }

  try {
    const booking = rows(await db.sql`SELECT * FROM bookings WHERE id = ${Number(id)} LIMIT 1`)[0]
    if (!booking) return json(404, { error: 'Booking not found.' })
    const current = String(booking.status)
    if (!actionAllowed(rule.value, current)) {
      return json(409, { error: `"${rule.label}" is not possible for a booking that is ${bookingStatusLabel(current).toLowerCase()}.` })
    }

    const paypal = rule.value === 'paypal_confirm' ? paypalSettings() : null
    if (rule.value === 'paypal_confirm' && !paypal) return json(503, { error: 'PayPal is not configured.' })

    const usesProvider = rule.value === 'confirm' || (rule.value === 'cancel' && current !== 'confirmed')
    const provider = usesProvider ? paymentProvider(String(booking.payment_provider)) : null
    if (usesProvider && !provider) {
      return json(503, { error: 'The payment provider for this booking is not available.' })
    }

    // Change the status first, so two clicks cannot both capture or cancel the payment.
    const claimed = await db.sql`
      UPDATE bookings SET
        status = ${rule.to},
        payment_link = COALESCE(${link}, payment_link),
        paid_at = CASE WHEN ${rule.value === 'mark_paid'} THEN now() ELSE paid_at END,
        payment_pending_at = CASE WHEN ${rule.to === 'payment_pending'} THEN now() ELSE payment_pending_at END,
        updated_at = now()
      WHERE id = ${Number(id)} AND status = ${current}
      RETURNING id
    `
    if (rows(claimed).length === 0) return json(409, { error: 'That booking changed. Refresh and try again.' })

    if (paypal) {
      try {
        const order = await createPaypalOrder(paypal, {
          reference: String(booking.reference),
          totalAmount: Number(booking.total_amount),
          currency: String(booking.currency),
        }, paypalReturnUrl(booking))
        await db.sql`
          UPDATE bookings SET payment_provider = 'paypal', payment_id = ${order.orderId}, payment_link = ${order.approveUrl}, updated_at = now()
          WHERE id = ${Number(id)}
        `
      } catch (error) {
        console.error(`booking paypal order failed: ${error instanceof Error ? error.message : 'unknown error'}`)
        await db.sql`UPDATE bookings SET status = ${current}, updated_at = now() WHERE id = ${Number(id)}`
        return json(502, { error: 'PayPal refused. The booking was not changed.' })
      }
    }

    if (provider) {
      const payment = {
        id,
        customerToken: String(booking.customer_token),
        totalAmount: Number(booking.total_amount),
        currency: String(booking.currency),
        paymentId: booking.payment_id == null ? null : String(booking.payment_id),
      }
      try {
        await (rule.value === 'confirm' ? provider.capture(payment) : provider.cancel(payment))
      } catch (error) {
        console.error(`booking ${rule.value} payment failed: ${error instanceof Error ? error.message : 'unknown error'}`)
        await db.sql`UPDATE bookings SET status = ${current}, updated_at = now() WHERE id = ${Number(id)}`
        return json(502, { error: 'The payment provider refused. The booking was not changed.' })
      }
    }
    let charged = 0
    if (booking.payment_provider === 'paypal' && (rule.value === 'cancel' || rule.value === 'cancel_fee')) {
      try {
        const pricing = await loadPricing(db, String(booking.country ?? ''))
        const fee = rule.value === 'cancel_fee' && booking.authorization_id ? Math.min(lateCancelFee(pricing, String(booking.service)), Number(booking.total_amount)) : 0
        await settleCancellation(Number(id), fee, db)
        charged = fee
      } catch (error) {
        console.error(`booking cancel payment failed: ${error instanceof Error ? error.message : 'unknown error'}`)
        await db.sql`UPDATE bookings SET status = ${current}, updated_at = now() WHERE id = ${Number(id)}`
        return json(502, { error: 'PayPal refused. The booking was not changed.' })
      }
    }
    // The link-replacing action keeps the status, so it sends nothing.
    if (rule.value === 'complete') await recordLedger(db, id, 'job').catch((error) => console.error(`ledger failed: ${error instanceof Error ? error.message : 'unknown error'}`))
    if (rule.value !== 'replace_link') await sendBookingPush(booking, rule.to)
    if (rule.value === 'mark_paid') await lineAdminNewBooking(db, id)
    // A no-match booking has already had its email.
    if (rule.to === 'cancelled' && current !== 'no_match') await sendCustomerEmail(db, id, 'cancelled', moneyNote(booking, rule.value, charged))
    return json(200, { ok: true, status: rule.to })
  } catch (error) {
    return saveFailed('booking action', error)
  }
}

/** What the cancellation email says about the money. It only says "not charged" when that is certain. */
function moneyNote(booking: Row, action: string, charged: number): string {
  if (charged > 0) return `A late cancellation fee of ${charged} ${String(booking.currency)} was charged. The rest of the hold was released.`
  const paidOutside = booking.payment_provider === 'manual' && booking.paid_at != null
  const released = booking.payment_provider === 'paypal' || (action === 'cancel' && booking.status !== 'confirmed')
  return released && !paidOutside && !Number(booking.captured_amount ?? 0) ? 'You have not been charged.' : 'Reply to this email if you have a question about your payment.'
}

/** Refunds what is left of the captured payment, or the optional whole-unit `amount`. */
async function refund(req: Request, db: QueryDatabase, rawAmount: unknown): Promise<Response> {
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-2) ?? ''
  if (!/^\d{1,15}$/.test(id)) return json(404, { error: 'Booking not found.' })
  const amount = typeof rawAmount === 'number' ? rawAmount : undefined
  try {
    const refunded = await refundBooking(id, amount, db)
    return json(200, { ok: true, refunded })
  } catch (error) {
    console.error(`booking refund failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return json(409, { error: error instanceof Error ? error.message : 'The refund failed.' })
  }
}

/** Decides a customer's problem report: refund in full, refund part, or reject it. */
async function decideRefund(req: Request, db: QueryDatabase, body: Record<string, unknown>, notify: Notifier, refundFn: typeof refundBooking): Promise<Response> {
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-2) ?? ''
  if (!/^\d{1,15}$/.test(id)) return json(404, { error: 'Booking not found.' })
  const decision: Decision | null = body.decision === 'full' ? { type: 'full' } : body.decision === 'reject' ? { type: 'reject' } : body.decision === 'partial' && typeof body.amount === 'number' ? { type: 'partial', amount: body.amount } : null
  if (!decision) return json(400, { error: 'Choose full refund, partial refund with an amount, or reject.' })
  try {
    const result = await resolveRefund(db, id, decision, notify, refundFn)
    return result.ok ? json(200, result) : json(result.status, { error: result.error })
  } catch (error) {
    return saveFailed('refund decision', error)
  }
}

async function deleteBooking(req: Request, db: QueryDatabase): Promise<Response> {
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-2) ?? ''
  if (!/^\d{1,15}$/.test(id)) return json(404, { error: 'Booking not found.' })
  try {
    const removed = await db.sql`DELETE FROM bookings WHERE id = ${Number(id)} AND status = 'cancelled' RETURNING id`
    if (rows(removed).length === 0) return json(409, { error: 'Only cancelled bookings can be deleted.' })
    return json(200, { ok: true })
  } catch (error) {
    return saveFailed('booking delete', error)
  }
}

function toAdminBooking(row: Row): AdminBooking {
  const text = (value: unknown) => (value == null ? '' : String(value))
  const when = (value: unknown) => new Date(value as string | Date).toISOString()
  // wa.me wants the international number as digits only.
  const whatsapp = (phone: string) => (bestEffortPhone(phone) ?? phone).replace(/\D/g, '')
  return {
    id: text(row.id),
    reference: text(row.reference),
    paymentLink: text(row.payment_link),
    paidAt: row.paid_at ? when(row.paid_at) : '',
    createdAt: when(row.created_at),
    status: text(row.status),
    customerName: text(row.customer_name),
    customerPhone: text(row.customer_phone),
    customerWhatsapp: whatsapp(text(row.customer_phone)),
    photographerName: text(row.photographer_name),
    photographerWhatsapp: whatsapp(text(row.photographer_phone_normalized) || text(row.photographer_phone)),
    service: text(row.service),
    hours: Number(row.hours),
    total: Number(row.total_amount),
    currency: text(row.currency),
    startAt: when(row.start_at),
    meetingPoint: text(row.meeting_point),
    notes: text(row.notes),
    reviewNote: text(row.review_note),
    capturedAmount: Number(row.captured_amount ?? 0),
    refundedAmount: Number(row.refunded_amount ?? 0),
    rating: row.rating == null ? null : Number(row.rating),
    ratingComment: text(row.rating_comment),
    refundStatus: text(row.refund_status),
    refundReason: text(row.refund_reason),
    refundText: text(row.refund_text),
    refundRequestedAt: row.refund_requested_at ? when(row.refund_requested_at) : '',
    customerLink: customerBookingUrl({ id: row.id, customer_token: row.customer_token }, process.env.BOOKING_SITE_URL),
  }
}

function rows(value: unknown): Row[] {
  return Array.isArray(value) ? (value as Row[]) : []
}

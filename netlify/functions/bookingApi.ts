import { randomBytes, timingSafeEqual } from 'node:crypto'
import { submitBookingForm, type BookingNotice } from '../../src/lib/netlifyForm.ts'
import { bestEffortPhone } from '../../src/lib/leadRules.ts'
import { paymentProviderName } from '../../src/lib/paymentLinks.ts'
import { bookingTotal, loadPricing, serviceTierNames, toPublicPricing } from '../../src/lib/pricing.ts'
import { toPublicPhotographer } from '../../src/lib/publicPhotographer.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { EXPO_PUSH_TOKEN } from '../../src/lib/expoPush.ts'
import { airwallexCheckout } from './airwallex.ts'
import { json, readJson, saveFailed } from './leadHttp.ts'
import { paymentProvider } from './paymentProvider.ts'

type Row = Record<string, unknown>

const HOUR = 60 * 60 * 1000
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const unavailable = () => json(503, { error: 'Payments are unavailable right now.' })
const notFound = () => json(404, { error: 'Booking not found.' })

export async function createBooking(req: Request, db: QueryDatabase, origin: string): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  const provider = paymentProvider()
  if (!provider) return unavailable()

  const body = parsed.body
  const fields: Record<string, string> = {}
  const read = (key: string, max: number, min = 0) => {
    const value = typeof body[key] === 'string' ? body[key].trim().replace(/[<>]/g, '') : ''
    if (value.length < min) fields[key] = 'This field is required.'
    else if (value.length > max) fields[key] = `Use ${max} characters or fewer.`
    return value
  }
  const customerName = read('customerName', 80, 2)
  const customerPhone = read('customerPhone', 40, 1)
  const customerEmail = read('customerEmail', 120)
  const meetingPoint = read('meetingPoint', 300, 2)
  const notes = read('notes', 1000)
  const source = body.source == null || body.source === '' ? 'app' : body.source
  if (source !== 'web' && source !== 'app') fields.source = 'Source must be "web" or "app".'
  const pushToken = typeof body.pushToken === 'string' ? body.pushToken.trim() : ''
  if (body.pushToken != null && body.pushToken !== '' && !EXPO_PUSH_TOKEN.test(pushToken)) fields.pushToken = 'Enter a valid Expo push token.'
  if (customerPhone && customerPhone.replace(/\D/g, '').length < 6) fields.customerPhone = 'Enter a phone number.'
  if (customerEmail && !EMAIL.test(customerEmail)) fields.customerEmail = 'Enter a valid email address.'

  // A time zone is required, so the server cannot misread the customer's local time.
  const rawStart = typeof body.startAt === 'string' ? body.startAt : ''
  const startAt = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(rawStart) ? Date.parse(rawStart) : NaN
  if (!(startAt >= Date.now() + HOUR && startAt <= Date.now() + 7 * 24 * HOUR)) {
    fields.startAt = 'Choose a time between 1 hour and 7 days from now.'
  }

  try {
    const id = String(body.photographerId ?? '')
    const found = /^\d{1,15}$/.test(id)
      ? await db.sql`
          SELECT photographer_id, display_name, location, working_areas, specialties, hourly_rate_cents, currency, portfolio_urls, active, rating, services
          FROM photographer_profiles
          WHERE photographer_id = ${Number(id)} AND active = true
          LIMIT 1
        `
      : []
    const row = rows(found)[0]
    const photographer = row ? toPublicPhotographer(row) : null
    if (!photographer) fields.photographerId = 'That photographer is not available.'

    const pricing = toPublicPricing(await loadPricing(db, photographer?.country ?? ''))
    const tier = pricing.tiers.find((item) => item.id === body.service)
    if (!tier || (photographer && !photographer.services.includes(tier.id))) {
      fields.service = 'Choose a service this photographer offers.'
    }
    const hours = typeof body.hours === 'number' ? body.hours : NaN
    if (!Number.isInteger(hours) || hours < pricing.minHours || hours > pricing.maxHours) {
      fields.hours = `Choose ${pricing.minHours} to ${pricing.maxHours} whole hours.`
    }
    if (!photographer || !tier || Object.keys(fields).length > 0) {
      return json(400, { error: 'Check the highlighted fields.', fields })
    }

    const total = bookingTotal(tier, hours)
    const token = randomBytes(24).toString('base64url')
    const inserted = await db.sql`
      INSERT INTO bookings (
        customer_name, customer_phone, customer_email, photographer_id, region, country, service, hours,
        hourly_price, total_amount, currency, start_at, meeting_point, notes, payment_provider, customer_token, status, push_token, source
      )
      VALUES (
        ${customerName}, ${customerPhone}, ${customerEmail || null}, ${Number(photographer.id)}, ${photographer.region},
        ${photographer.country}, ${tier.id}, ${hours}, ${tier.firstHourPrice}, ${total}, ${pricing.currency},
        ${new Date(startAt)}, ${meetingPoint}, ${notes || null}, ${provider.name}, ${token}, ${provider.initialStatus}, ${pushToken || null}, ${source}
      )
      RETURNING *
    `
    const booking = rows(inserted)[0] ?? {}
    const bookingId = String(booking.id)
    const payment = await provider.createPayment({
      id: bookingId,
      customerToken: token,
      totalAmount: total,
      currency: pricing.currency,
      paymentId: null,
    })
    await db.sql`UPDATE bookings SET payment_id = ${payment.paymentId}, updated_at = now() WHERE id = ${Number(bookingId)}`
    // No payment page will follow, so the request itself is what has to reach the admin.
    if (provider.initialStatus === 'requested') await notify({ ...booking, photographer_name: photographer.name }, origin)
    return json(200, {
      bookingId,
      reference: String(booking.reference),
      customerToken: token,
      checkoutUrl: payment.checkoutUrl,
      total,
      currency: pricing.currency,
    })
  } catch (error) {
    return saveFailed('booking', error)
  }
}

export async function readBooking(req: Request, db: QueryDatabase): Promise<Response> {
  try {
    const booking = await findBooking(req, db, 0)
    return booking ? json(200, summary(booking)) : notFound()
  } catch (error) {
    return saveFailed('booking lookup', error)
  }
}

/** Lets a customer who lost the link find their booking with the reference and the phone number they booked with. */
export async function lookupBooking(req: Request, db: QueryDatabase): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  const reference = typeof parsed.body.reference === 'string' ? parsed.body.reference.trim().toUpperCase() : ''
  const phone = typeof parsed.body.phone === 'string' ? parsed.body.phone.replace(/\D/g, '') : ''
  if (!/^TF-\d{1,15}$/.test(reference) || phone.length < 6) return notFound()
  try {
    const booking = rows(await db.sql`SELECT id, customer_token, customer_phone FROM bookings WHERE reference = ${reference} LIMIT 1`)[0]
    if (!booking || String(booking.customer_phone).replace(/\D/g, '') !== phone) return notFound()
    return json(200, { bookingId: String(booking.id), customerToken: String(booking.customer_token) })
  } catch (error) {
    return saveFailed('booking lookup', error)
  }
}

export async function savePushToken(req: Request, db: QueryDatabase): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  try {
    const booking = await findBooking(req, db, 1)
    if (!booking) return notFound()
    const pushToken = typeof parsed.body.pushToken === 'string' ? parsed.body.pushToken.trim() : ''
    if (!EXPO_PUSH_TOKEN.test(pushToken)) return json(400, { error: 'Enter a valid Expo push token.', fields: { pushToken: 'Enter a valid Expo push token.' } })
    await db.sql`UPDATE bookings SET push_token = ${pushToken}, updated_at = now() WHERE id = ${Number(booking.id)}`
    return json(200, { ok: true })
  } catch (error) {
    return saveFailed('booking push token', error)
  }
}

export async function mockAuthorize(req: Request, db: QueryDatabase, origin: string): Promise<Response> {
  if (paymentProvider()?.name !== 'mock') return notFound()
  try {
    const booking = await findBooking(req, db, 1)
    if (!booking || booking.payment_provider !== 'mock') return notFound()

    const status = await authorizeBooking(booking, db, origin)
    if (status !== 'authorized') return json(409, { error: 'This booking can no longer be paid.' })
    return json(200, summary({ ...booking, status }))
  } catch (error) {
    return saveFailed('booking payment', error)
  }
}

/**
 * Moves a booking from awaiting_payment to authorized and sends the email notice.
 * The status condition makes a repeat change nothing and send nothing. Returns the status now stored.
 */
export async function authorizeBooking(booking: Row, db: QueryDatabase, origin: string): Promise<string> {
  const updated = await db.sql`
    UPDATE bookings SET status = 'authorized', updated_at = now()
    WHERE id = ${Number(booking.id)} AND status = 'awaiting_payment'
    RETURNING id
  `
  if (rows(updated).length === 0) {
    const current = await db.sql`SELECT status FROM bookings WHERE id = ${Number(booking.id)}`
    return String(rows(current)[0]?.status)
  }
  await notify({ ...booking, status: 'authorized' }, origin)
  return 'authorized'
}

/** A failed email never fails the booking; it is already saved and listed in /admin. */
async function notify(booking: Row, origin: string): Promise<void> {
  const notice = await submitBookingForm(toNotice(booking), origin)
  if (!notice.ok) console.error(`booking form notice failed: ${notice.error}`)
}

/** How the payment page should take this booking's payment. */
export async function readCheckout(req: Request, db: QueryDatabase): Promise<Response> {
  try {
    const booking = await findBooking(req, db, 1)
    if (!booking) return notFound()
    if (booking.status !== 'awaiting_payment') return json(409, { error: 'This booking can no longer be paid.' })
    if (booking.payment_provider === 'mock') return json(200, { provider: 'mock' })
    const checkout = booking.payment_id ? await airwallexCheckout(String(booking.payment_id)) : null
    if (!checkout) return unavailable()
    return json(200, {
      provider: 'airwallex',
      ...checkout,
      currency: String(booking.currency),
      countryCode: booking.country === 'Israel' ? 'IL' : 'TH',
    })
  } catch (error) {
    console.error(`booking checkout failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return unavailable()
  }
}

/** The booking in the URL, only when the token matches. `tail` is the number of path parts after the id. */
async function findBooking(req: Request, db: QueryDatabase, tail: number): Promise<Row | null> {
  const url = new URL(req.url)
  const id = url.pathname.split('/').filter(Boolean).at(-1 - tail) ?? ''
  if (!/^\d{1,15}$/.test(id)) return null
  const found = await db.sql`
    SELECT b.*, p.name AS photographer_name
    FROM bookings b
    JOIN photographer_leads p ON p.id = b.photographer_id
    WHERE b.id = ${Number(id)}
    LIMIT 1
  `
  const booking = rows(found)[0]
  if (!booking) return null
  const expected = Buffer.from(String(booking.customer_token))
  const sent = Buffer.from(url.searchParams.get('token') ?? '')
  return expected.length === sent.length && timingSafeEqual(expected, sent) ? booking : null
}

function summary(booking: Row) {
  const link = booking.status === 'payment_pending' && booking.payment_link ? String(booking.payment_link) : null
  return {
    reference: String(booking.reference),
    paymentLink: link,
    paymentProviderName: link ? paymentProviderName(link) : null,
    status: String(booking.status),
    total: Number(booking.total_amount),
    currency: String(booking.currency),
    service: String(booking.service),
    hours: Number(booking.hours),
    startAt: new Date(booking.start_at as string | Date).toISOString(),
    meetingPoint: String(booking.meeting_point),
    photographerName: String(booking.photographer_name),
  }
}

function toNotice(booking: Row): BookingNotice {
  const text = (value: unknown) => (value == null ? '' : String(value))
  const view = summary(booking)
  return {
    bookingId: text(booking.id),
    reference: view.reference,
    customerWhatsapp: `https://wa.me/${(bestEffortPhone(text(booking.customer_phone)) ?? text(booking.customer_phone)).replace(/\D/g, '')}`,
    customerName: text(booking.customer_name),
    phone: text(booking.customer_phone),
    email: text(booking.customer_email),
    photographer: view.photographerName,
    photographerId: text(booking.photographer_id),
    region: [booking.region, booking.country].map(text).filter(Boolean).join(', '),
    service: serviceTierNames[view.service as keyof typeof serviceTierNames] ?? view.service,
    hours: String(view.hours),
    // The launch market is Thailand, so the email shows Thai time.
    startAt: `${new Date(view.startAt).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok' })} (Thailand time)`,
    total: `${view.total} ${view.currency}`,
    meetingPoint: text(booking.meeting_point),
    notes: text(booking.notes),
  }
}

function rows(value: unknown): Row[] {
  return Array.isArray(value) ? (value as Row[]) : []
}

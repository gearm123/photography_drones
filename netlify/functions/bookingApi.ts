import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { submitBookingForm, type BookingNotice } from '../../src/lib/netlifyForm.ts'
import { bestEffortPhone } from '../../src/lib/leadRules.ts'
import { paymentProviderName } from '../../src/lib/paymentLinks.ts'
import { bookingTotal, loadPricing, serviceTierNames, toPublicPricing } from '../../src/lib/pricing.ts'
import { jobPay, REFUND_WINDOW_MS } from '../../src/lib/earnings.ts'
import { scheduledStart } from '../../src/lib/bookingRequest.ts'
import { canTransition } from '../../src/lib/bookingTransitions.ts'
import { parseRating } from '../../src/lib/leadRules.ts'
import { photoUrlFor } from '../../src/lib/photographerPhoto.ts'
import { regionById, regionFor, type Region } from '../../src/lib/regions.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { EXPO_PUSH_TOKEN, sendBookingPush } from '../../src/lib/expoPush.ts'
import { lineAdminNewBooking } from './adminLine.ts'
import { airwallexCheckout } from './airwallex.ts'
import { cancelQuote, settleCancellation } from './bookingPayments.ts'
import { sendCustomerEmail } from './customerEmail.ts'
import { updatePhotographerRating } from './earnings.ts'
import { noNotifier, type Notifier } from './refunds.ts'
import { json, readJson, saveFailed } from './leadHttp.ts'
import { paypalReturnUrl } from './paypal.ts'
import { paymentProvider } from './paymentProvider.ts'

type Row = Record<string, unknown>

/** A random four-digit PIN the customer tells the photographer on arrival. */
const newPin = () => String(randomInt(0, 10000)).padStart(4, '0')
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
  const location = typeof body.location === 'object' && body.location !== null ? (body.location as Record<string, unknown>) : {}
  const readLocation = (key: string, max: number, min = 0) => {
    const value = typeof location[key] === 'string' ? (location[key] as string).trim().replace(/[<>]/g, '') : ''
    if (value.length < min) fields[`location.${key}`] = 'This field is required.'
    else if (value.length > max) fields[`location.${key}`] = `Use ${max} characters or fewer.`
    return value
  }
  const placeName = readLocation('placeName', 300, 2)
  const notes = readLocation('notes', 1000)
  const mode = body.mode
  if (mode !== 'now' && mode !== 'scheduled') fields.mode = 'Mode must be "now" or "scheduled".'
  const source = body.source == null || body.source === '' ? 'app' : body.source
  if (source !== 'web' && source !== 'app') fields.source = 'Source must be "web" or "app".'
  const pushToken = typeof body.pushToken === 'string' ? body.pushToken.trim() : ''
  if (body.pushToken != null && body.pushToken !== '' && !EXPO_PUSH_TOKEN.test(pushToken)) fields.pushToken = 'Enter a valid Expo push token.'
  if (customerPhone && customerPhone.replace(/\D/g, '').length < 6) fields.customerPhone = 'Enter a phone number.'
  if (customerEmail && !EMAIL.test(customerEmail)) fields.customerEmail = 'Enter a valid email address.'

  // The region comes from the request, or from the nearest launch region within 80 km of the pin.
  const lat = typeof location.lat === 'number' ? location.lat : NaN
  const lng = typeof location.lng === 'number' ? location.lng : NaN
  const hasPoint = Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180
  let region: Region | null = null
  if (body.regionId != null && body.regionId !== '') {
    region = typeof body.regionId === 'string' ? regionById(body.regionId) : null
    if (!region) fields.regionId = 'Unknown region.'
  } else if (hasPoint) {
    region = regionFor(lat, lng)
    if (!region) fields['location'] = 'We do not operate in that area yet.'
  }
  if (!region && !fields.regionId && !fields.location) fields['location.lat'] = 'Send the location as lat and lng, or a regionId.'
  if (body.regionId != null && body.regionId !== '' && !hasPoint && (location.lat != null || location.lng != null)) fields['location.lat'] = 'Enter a valid lat and lng.'

  // 'now' means as soon as possible. A scheduled time without a zone is read in the region's time zone.
  let startAt: Date | null = null
  if (mode === 'now') startAt = new Date()
  else if (mode === 'scheduled' && region) {
    startAt = scheduledStart(body.startAt, region)
    if (!startAt) fields.startAt = 'Choose a time between 4 hours and 7 days from now.'
  }

  try {
    const config = await loadPricing(db, region?.country ?? '')
    const pricing = toPublicPricing(config)
    const tier = pricing.tiers.find((item) => item.id === body.service)
    if (!tier) fields.service = 'Choose a service.'
    const hours = typeof body.hours === 'number' ? body.hours : NaN
    if (!Number.isInteger(hours) || hours < pricing.minHours || hours > pricing.maxHours) {
      fields.hours = `Choose ${pricing.minHours} to ${pricing.maxHours} whole hours.`
    }
    if (!region || !startAt || !tier || Object.keys(fields).length > 0) {
      return json(400, { error: 'Check the highlighted fields.', fields })
    }

    const total = bookingTotal(tier, hours)
    // What the photographer earns, saved with the booking so later pricing changes do not alter it.
    const photographerPay = jobPay(config, tier.id, hours)
    const token = randomBytes(24).toString('base64url')
    const inserted = await db.sql`
      INSERT INTO bookings (
        customer_name, customer_phone, customer_email, region, region_id, country, service, hours,
        hourly_price, total_amount, currency, start_at, mode, lat, lng, place_name, location_notes, meeting_point, notes,
        payment_provider, customer_token, status, push_token, source, pin, photographer_pay
      )
      VALUES (
        ${customerName}, ${customerPhone}, ${customerEmail || null}, ${region.name}, ${region.id},
        ${region.country}, ${tier.id}, ${hours}, ${tier.firstHourPrice}, ${total}, ${pricing.currency},
        ${startAt}, ${mode}, ${hasPoint ? lat : null}, ${hasPoint ? lng : null}, ${placeName}, ${notes || null}, ${placeName}, ${notes || null},
        ${provider.name}, ${token}, ${provider.initialStatus}, ${pushToken || null}, ${source}, ${newPin()},
        ${photographerPay}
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
      reference: String(booking.reference),
      returnUrl: paypalReturnUrl({ id: bookingId, customer_token: token, source }),
      payer: { name: customerName, phone: customerPhone, email: customerEmail },
      locale: typeof body.locale === 'string' ? body.locale : undefined,
    })
    // A PayPal checkoutUrl is also the payment link the customer is sent to.
    const paymentLink = provider.name === 'paypal' ? payment.checkoutUrl : null
    await db.sql`UPDATE bookings SET payment_id = ${payment.paymentId}, payment_link = COALESCE(${paymentLink}, payment_link), payment_locale = ${typeof body.locale === 'string' ? body.locale.slice(0, 35) : null}, updated_at = now() WHERE id = ${Number(bookingId)}`
    // No payment page will follow, so the request itself is what has to reach the admin.
    if (provider.name === 'manual') await notify(booking, origin)
    return json(200, {
      bookingId,
      reference: String(booking.reference),
      customerToken: token,
      checkoutUrl: payment.checkoutUrl,
      status: String(booking.status),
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
    return booking ? json(200, summary(booking, new URL(req.url).origin)) : notFound()
  } catch (error) {
    return saveFailed('booking lookup', error)
  }
}

/** The customer rates a completed booking once, 1 to 5 stars and an optional comment. */
export async function rateBooking(req: Request, db: QueryDatabase): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  const rating = parsed.body.rating
  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    return json(400, { error: 'Choose 1 to 5 stars.', fields: { rating: 'Choose 1 to 5 stars.' } })
  }
  const comment = typeof parsed.body.comment === 'string' ? parsed.body.comment.trim().replace(/[<>]/g, '') : ''
  if (comment.length > 1000) return json(400, { error: 'Use 1000 characters or fewer.', fields: { comment: 'Use 1000 characters or fewer.' } })
  try {
    const booking = await findBooking(req, db, 1)
    if (!booking) return notFound()
    if (!['completed', 'refund_requested'].includes(String(booking.status)) || booking.assigned_photographer_id == null) return json(409, { error: 'You can rate a booking once it is completed.' })
    // The condition makes a second rating change nothing.
    const saved = await db.sql`
      UPDATE bookings SET rating = ${rating}, rating_comment = ${comment || null}, rated_at = now(), updated_at = now()
      WHERE id = ${Number(booking.id)} AND rating IS NULL
      RETURNING id
    `
    if (rows(saved).length === 0) return json(409, { error: 'This booking was already rated.' })
    await updatePhotographerRating(db, String(booking.assigned_photographer_id))
    return json(200, { ok: true })
  } catch (error) {
    return saveFailed('booking rating', error)
  }
}

export const refundReasons = ['no_show', 'left_early', 'poor_quality', 'behavior', 'other'] as const

/** When the customer's 48-hour window to report a problem closes: counted from the completion. */
const windowEnd = (booking: Row): Date | null => {
  const done = booking.completed_at ?? booking.updated_at
  return done == null ? null : new Date(new Date(done as string | Date).getTime() + REFUND_WINDOW_MS)
}

/** The customer reports a problem with a completed job, within 48 hours, once. The photographer's pay is held until admin decides. */
export async function requestRefund(req: Request, db: QueryDatabase, notify: Notifier = noNotifier): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  const reason = String(parsed.body.reason ?? '')
  if (!(refundReasons as readonly string[]).includes(reason)) return json(400, { error: 'Choose what went wrong.', fields: { reason: 'Choose what went wrong.' } })
  const description = typeof parsed.body.description === 'string' ? parsed.body.description.trim().replace(/[<>]/g, '') : ''
  if (description.length > 1000) return json(400, { error: 'Use 1000 characters or fewer.', fields: { description: 'Use 1000 characters or fewer.' } })
  if (reason === 'other' && description.length < 3) return json(400, { error: 'Please describe the problem.', fields: { description: 'Please describe the problem.' } })
  try {
    const booking = await findBooking(req, db, 1)
    if (!booking) return notFound()
    if (booking.refund_status != null) return json(409, { error: 'A problem was already reported for this booking.' })
    if (booking.status !== 'completed' || booking.assigned_photographer_id == null) return json(409, { error: 'You can report a problem once the job is completed.' })
    const closes = windowEnd(booking)
    if (!closes || closes.getTime() <= Date.now()) return json(409, { error: 'The 48 hours to report a problem have passed.' })
    // The conditions make a second report, or one after the window, change nothing.
    const saved = await db.sql`
      UPDATE bookings SET status = 'refund_requested', refund_status = 'requested', refund_reason = ${reason}, refund_text = ${description || null},
        refund_requested_at = now(), updated_at = now()
      WHERE id = ${Number(booking.id)} AND status = 'completed' AND refund_status IS NULL AND COALESCE(completed_at, updated_at) + interval '48 hours' > now()
      RETURNING id
    `
    if (rows(saved).length === 0) return json(409, { error: 'This booking can no longer be reported.' })
    await notify(String(booking.assigned_photographer_id), { kind: 'requested', reference: String(booking.reference) })
    return json(200, { ok: true, refundRequestStatus: 'requested' })
  } catch (error) {
    return saveFailed('refund request', error)
  }
}

/** What cancelling costs right now, so the app can show it before the customer confirms. */
export async function cancelPreview(req: Request, db: QueryDatabase): Promise<Response> {
  try {
    const booking = await findBooking(req, db, 1)
    if (!booking) return notFound()
    const quote = cancelQuote(booking, await loadPricing(db, String(booking.country ?? '')))
    return json(200, { ...quote, currency: String(booking.currency), status: String(booking.status) })
  } catch (error) {
    return saveFailed('booking cancel preview', error)
  }
}

/** Cancels for the customer: free before assignment or inside the free window, otherwise the late-cancel fee is captured. */
export async function cancelBooking(req: Request, db: QueryDatabase): Promise<Response> {
  try {
    const booking = await findBooking(req, db, 1)
    if (!booking) return notFound()
    const current = String(booking.status)
    const quote = cancelQuote(booking, await loadPricing(db, String(booking.country ?? '')))
    if (!quote.cancellable || !canTransition(current, 'cancelled')) return json(409, { error: 'This booking can no longer be cancelled.' })

    // Change the status first, so two taps cannot both charge.
    const claimed = await db.sql`
      UPDATE bookings SET status = 'cancelled', updated_at = now()
      WHERE id = ${Number(booking.id)} AND status = ${current}
      RETURNING id
    `
    if (rows(claimed).length === 0) return json(409, { error: 'This booking changed. Refresh and try again.' })
    try {
      await settleCancellation(Number(booking.id), quote.fee, db)
    } catch (error) {
      console.error(`booking cancel payment failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      await db.sql`UPDATE bookings SET status = ${current}, updated_at = now() WHERE id = ${Number(booking.id)}`
      return json(502, { error: 'The payment could not be released. The booking was not cancelled.' })
    }
    await sendBookingPush(booking, 'cancelled')
    return json(200, { ok: true, status: 'cancelled', fee: quote.fee, currency: String(booking.currency) })
  } catch (error) {
    return saveFailed('booking cancel', error)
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
    if (status !== 'searching') return json(409, { error: 'This booking can no longer be paid.' })
    return json(200, summary({ ...booking, status }, new URL(req.url).origin))
  } catch (error) {
    return saveFailed('booking payment', error)
  }
}

/**
 * Moves a booking from payment_pending to searching (paid) and sends the email notice.
 * The status condition makes a repeat change nothing and send nothing. Returns the status now stored.
 */
export async function authorizeBooking(booking: Row, db: QueryDatabase, origin: string): Promise<string> {
  if (!canTransition('payment_pending', 'searching')) return String(booking.status)
  const updated = await db.sql`
    UPDATE bookings SET status = 'searching', paid_at = now(), updated_at = now()
    WHERE id = ${Number(booking.id)} AND status = 'payment_pending'
    RETURNING id
  `
  if (rows(updated).length === 0) {
    const current = await db.sql`SELECT status FROM bookings WHERE id = ${Number(booking.id)}`
    return String(rows(current)[0]?.status)
  }
  await notify({ ...booking, status: 'searching' }, origin)
  await sendCustomerEmail(db, booking.id, 'authorized')
  await lineAdminNewBooking(db, booking.id)
  return 'searching'
}

/** A failed email never fails the booking; it is already saved and listed in /admin. */
export async function notify(booking: Row, origin: string, changes: Partial<BookingNotice> = {}): Promise<void> {
  try {
    const notice = await submitBookingForm({ ...toNotice(booking), ...changes }, origin)
    if (!notice.ok) console.error(`booking form notice failed: ${notice.error}`)
  } catch (error) {
    console.error(`booking form notice failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

/** How the payment page should take this booking's payment. */
export async function readCheckout(req: Request, db: QueryDatabase): Promise<Response> {
  try {
    const booking = await findBooking(req, db, 1)
    if (!booking) return notFound()
    if (booking.status !== 'payment_pending') return json(409, { error: 'This booking can no longer be paid.' })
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
    SELECT b.*, p.name AS photographer_name, p.phone AS photographer_phone, p.phone_normalized AS photographer_phone_normalized,
      pp.rating AS photographer_rating, ph.version AS photographer_photo_version
    FROM bookings b
    LEFT JOIN photographer_leads p ON p.id = b.assigned_photographer_id
    LEFT JOIN photographer_profiles pp ON pp.photographer_id = p.id
    LEFT JOIN photographer_photos ph ON ph.photographer_id = p.id
    WHERE b.id = ${Number(id)}
    LIMIT 1
  `
  const booking = rows(found)[0]
  if (!booking) return null
  const expected = Buffer.from(String(booking.customer_token))
  const sent = Buffer.from(url.searchParams.get('token') ?? '')
  return expected.length === sent.length && timingSafeEqual(expected, sent) ? booking : null
}

/** Statuses from which the customer may see who their photographer is. */
const photographerVisible = ['assigned', 'en_route', 'in_progress', 'completed', 'refund_requested', 'completed_no_show', 'confirmed']

const isoOrNull = (value: unknown) => (value == null ? null : new Date(value as string | Date).toISOString())

export function summary(booking: Row, origin = '') {
  const link = booking.status === 'payment_pending' && booking.payment_link ? String(booking.payment_link) : null
  const num = (value: unknown) => (value == null ? null : Number(value))
  const assigned = booking.assigned_photographer_id != null && photographerVisible.includes(String(booking.status))
  // Only the assigned photographer, only after assignment: first name, photo, rating and a WhatsApp link.
  const phone = String(booking.photographer_phone_normalized || bestEffortPhone(String(booking.photographer_phone ?? '')) || '').replace(/\D/g, '')
  const photographer = assigned
    ? {
        firstName: String(booking.photographer_name ?? '').trim().split(/\s+/)[0] ?? '',
        photoUrl: origin ? photoUrlFor(origin, String(booking.assigned_photographer_id), booking.photographer_photo_version) : null,
        rating: parseRating(String(booking.photographer_rating ?? '')),
        whatsappUrl: phone ? `https://wa.me/${phone}` : null,
      }
    : null
  return {
    reference: String(booking.reference),
    paymentLink: link,
    paymentProviderName: link ? paymentProviderName(link) : null,
    checkoutAvailable: booking.status === 'payment_pending' && (booking.payment_provider === 'mock' || booking.payment_provider === 'airwallex'),
    status: String(booking.status),
    // Set when PayPal refused an approved order; paymentLink then leads to a new one.
    paymentError: booking.status === 'payment_pending' && (booking.payment_error === 'declined' || booking.payment_error === 'failed') ? booking.payment_error : null,
    total: Number(booking.total_amount),
    currency: String(booking.currency),
    service: String(booking.service),
    hours: Number(booking.hours),
    mode: String(booking.mode),
    startAt: new Date(booking.start_at as string | Date).toISOString(),
    // When the current search began (again after a photographer leaves), so the app's search timer survives being reopened.
    searchStartedAt: isoOrNull(booking.dispatch_started_at ?? booking.authorized_at ?? booking.paid_at ?? booking.created_at),
    regionId: booking.region_id == null ? null : String(booking.region_id),
    location: {
      lat: num(booking.lat),
      lng: num(booking.lng),
      placeName: String(booking.place_name ?? booking.meeting_point ?? ''),
      notes: booking.location_notes == null ? null : String(booking.location_notes),
    },
    etaMinutes: num(booking.eta_minutes),
    // The photographer's check-in, and the paid session (starts at the correct PIN, runs for the booked hours).
    photographerCheckedIn: booking.checked_in_at != null,
    photographerCheckedInAt: booking.checked_in_at == null ? null : new Date(booking.checked_in_at as string | Date).toISOString(),
    sessionStartedAt: booking.session_started_at == null ? null : new Date(booking.session_started_at as string | Date).toISOString(),
    sessionEndsAt: booking.session_started_at == null ? null : new Date(new Date(booking.session_started_at as string | Date).getTime() + Number(booking.hours) * 3_600_000).toISOString(),
    pin: booking.pin == null ? null : String(booking.pin),
    // Completed jobs: until when the customer can report a problem, and what became of the report (requested, refunded, partial, rejected).
    refundWindowEndsAt: ['completed', 'refund_requested'].includes(String(booking.status)) ? windowEnd(booking)?.toISOString() ?? null : null,
    refundRequestStatus: booking.refund_status == null ? null : String(booking.refund_status),
    rating: num(booking.rating),
    ratingComment: booking.rating_comment == null ? null : String(booking.rating_comment),
    photographer,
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
    photographer: 'Not assigned yet',
    photographerId: text(booking.assigned_photographer_id),
    region: [booking.region, booking.country].map(text).filter(Boolean).join(', '),
    service: serviceTierNames[view.service as keyof typeof serviceTierNames] ?? view.service,
    hours: String(view.hours),
    // The launch market is Thailand, so the email shows Thai time.
    startAt: `${view.mode === 'now' ? 'ASAP, ' : ''}${new Date(view.startAt).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok' })} (Thailand time)`,
    total: `${view.total} ${view.currency}`,
    meetingPoint: view.location.placeName,
    notes: view.location.notes ?? '',
  }
}

function rows(value: unknown): Row[] {
  return Array.isArray(value) ? (value as Row[]) : []
}

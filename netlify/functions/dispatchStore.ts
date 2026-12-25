// The real storage, messenger and payments behind the dispatch engine.
import { lineAdminAlert } from './adminLine.ts'
import { sendCustomerEmail } from './customerEmail.ts'
import { sendBookingPush } from '../../src/lib/expoPush.ts'
import { submitAlertForm } from '../../src/lib/netlifyForm.ts'
import { loadPricing, noShowFee } from '../../src/lib/pricing.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { captureBooking, renewHold, voidBooking } from './bookingPayments.ts'
import { recordLedger } from './earnings.ts'
import type { BookingRec, Candidate, Deps, Messenger, Offer, Payments, Reliability, Store } from './dispatchEngine.ts'

const siteOrigin = () => process.env.DEPLOY_PRIME_URL || process.env.URL || 'https://photography-invite.netlify.app'

type Row = Record<string, unknown>
const rows = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : [])
const text = (value: unknown) => (value == null ? '' : String(value))
const date = (value: unknown) => (value == null ? null : new Date(value as string | Date))
const num = (value: unknown) => (value == null ? null : Number(value))

function toBooking(row: Row): BookingRec {
  return {
    id: text(row.id),
    reference: text(row.reference),
    status: text(row.status),
    mode: row.mode === 'now' ? 'now' : 'scheduled',
    service: text(row.service),
    hours: Number(row.hours),
    photographerPay: row.photographer_pay == null ? null : Number(row.photographer_pay),
    startAt: date(row.start_at)!,
    regionName: row.region == null ? null : text(row.region),
    country: row.country == null ? null : text(row.country),
    lat: num(row.lat),
    lng: num(row.lng),
    placeName: text(row.place_name ?? row.meeting_point),
    notes: row.location_notes == null ? null : text(row.location_notes),
    customerName: text(row.customer_name),
    customerPhone: text(row.customer_phone),
    customerToken: text(row.customer_token),
    pushToken: row.push_token == null ? null : text(row.push_token),
    pin: row.pin == null ? null : text(row.pin),
    assignedPhotographerId: row.assigned_photographer_id == null ? null : text(row.assigned_photographer_id),
    assignedAt: date(row.assigned_at),
    etaMinutes: num(row.eta_minutes),
    checkedInAt: date(row.checked_in_at),
    sessionStartedAt: date(row.session_started_at),
    checkedInLat: num(row.checked_in_lat),
    checkedInLng: num(row.checked_in_lng),
    checkInUnverified: row.checkin_unverified === true,
    pinAttempts: Number(row.pin_attempts ?? 0),
    dispatchStartedAt: date(row.dispatch_started_at),
    wave: Number(row.dispatch_wave ?? 0),
    adminAlertedAt: date(row.admin_alerted_at),
  }
}

function toOffer(row: Row): Offer {
  return {
    id: text(row.id),
    bookingId: text(row.booking_id),
    photographerId: text(row.photographer_id),
    wave: Number(row.wave),
    sentAt: date(row.sent_at)!,
    respondedAt: date(row.responded_at),
    response: row.response == null ? null : (text(row.response) as Offer['response']),
    etaMinutes: num(row.eta_minutes),
  }
}

export function sqlStore(db: QueryDatabase): Store {
  return {
    async booking(id) {
      const found = rows(await db.sql`SELECT * FROM bookings WHERE id = ${Number(id)} LIMIT 1`)[0]
      return found ? toBooking(found) : null
    },

    async update(id, patch, whileStatus) {
      const has = (key: keyof BookingRec) => key in patch
      const p = patch as Record<string, unknown>
      const statuses = whileStatus ? `,${whileStatus.join(',')},` : ''
      const done = await db.sql`
        UPDATE bookings SET
          status = CASE WHEN ${has('status')} THEN ${text(p.status)}::text ELSE status END,
          assigned_photographer_id = CASE WHEN ${has('assignedPhotographerId')} THEN ${(p.assignedPhotographerId as string | null) ?? null}::bigint ELSE assigned_photographer_id END,
          assigned_at = CASE WHEN ${has('assignedAt')} THEN ${(p.assignedAt as Date | null) ?? null}::timestamptz ELSE assigned_at END,
          eta_minutes = CASE WHEN ${has('etaMinutes')} THEN ${(p.etaMinutes as number | null) ?? null}::integer ELSE eta_minutes END,
          checked_in_at = CASE WHEN ${has('checkedInAt')} THEN ${(p.checkedInAt as Date | null) ?? null}::timestamptz ELSE checked_in_at END,
          checked_in_lat = CASE WHEN ${has('checkedInLat')} THEN ${(p.checkedInLat as number | null) ?? null}::double precision ELSE checked_in_lat END,
          checked_in_lng = CASE WHEN ${has('checkedInLng')} THEN ${(p.checkedInLng as number | null) ?? null}::double precision ELSE checked_in_lng END,
          session_started_at = CASE WHEN ${has('sessionStartedAt')} THEN ${(p.sessionStartedAt as Date | null) ?? null}::timestamptz ELSE session_started_at END,
          checkin_unverified = CASE WHEN ${has('checkInUnverified')} THEN ${p.checkInUnverified === true}::boolean ELSE checkin_unverified END,
          pin_attempts = CASE WHEN ${has('pinAttempts')} THEN ${Number(p.pinAttempts ?? 0)}::integer ELSE pin_attempts END,
          dispatch_started_at = CASE WHEN ${has('dispatchStartedAt')} THEN ${(p.dispatchStartedAt as Date | null) ?? null}::timestamptz ELSE dispatch_started_at END,
          dispatch_wave = CASE WHEN ${has('wave')} THEN ${Number(p.wave ?? 0)}::integer ELSE dispatch_wave END,
          admin_alerted_at = CASE WHEN ${has('adminAlertedAt')} THEN ${(p.adminAlertedAt as Date | null) ?? null}::timestamptz ELSE admin_alerted_at END,
          updated_at = now()
        WHERE id = ${Number(id)} AND (${statuses}::text = '' OR ${statuses}::text LIKE '%,' || status || ',%')
        RETURNING id
      `
      return rows(done).length > 0
    },

    // One statement, so two photographers accepting together cannot both win.
    async claim(bookingId, photographerId, etaMinutes, at) {
      const done = await db.sql`
        UPDATE bookings SET assigned_photographer_id = ${Number(photographerId)}, assigned_at = ${at}, eta_minutes = ${etaMinutes},
          status = 'assigned', updated_at = now()
        WHERE id = ${Number(bookingId)} AND status = 'searching' AND assigned_photographer_id IS NULL
        RETURNING id
      `
      return rows(done).length > 0
    },

    async candidates() {
      const found = rows(await db.sql`
        SELECT l.id, l.phone, l.phone_normalized, pp.display_name, pp.location, pp.active, pp.rating, pp.services,
          COALESCE(av.available, false) AS available, av.channel,
          COALESCE(av.language, 'th') AS language,
          EXISTS (SELECT 1 FROM photographer_payout_methods pm WHERE pm.photographer_id = l.id AND pm.method = 'bank') AS payout_ready,
          COALESCE(r.accepted, 0) AS accepted, COALESCE(r.declined, 0) AS declined, COALESCE(r.ignored, 0) AS ignored,
          COALESCE(r.cancelled_after_accept, 0) AS cancelled_after_accept, COALESCE(r.no_show_by_photographer, 0) AS no_show_by_photographer
        FROM photographer_profiles pp
        JOIN photographer_leads l ON l.id = pp.photographer_id
        LEFT JOIN photographer_availability av ON av.photographer_id = pp.photographer_id
        LEFT JOIN photographer_reliability r ON r.photographer_id = pp.photographer_id
        WHERE pp.active = true AND l.status = 'approved'
      `)
      const busy = rows(await db.sql`
        SELECT assigned_photographer_id, start_at, hours FROM bookings
        WHERE assigned_photographer_id IS NOT NULL AND status IN ('assigned', 'en_route', 'in_progress')
      `)
      return found.map((row): Candidate => ({
        id: text(row.id),
        name: text(row.display_name),
        phone: text(row.phone_normalized || row.phone),
        location: text(row.location),
        active: row.active === true,
        rating: Number(row.rating ?? 3),
        services: Array.isArray(row.services) ? (row.services as unknown[]).map(text) : ['phone'],
        available: row.available === true,
        channel: row.channel == null ? null : text(row.channel),
        language: row.language === 'en' ? 'en' : 'th',
        payoutReady: row.payout_ready === true,
        reliability: {
          accepted: Number(row.accepted), declined: Number(row.declined), ignored: Number(row.ignored),
          cancelledAfterAccept: Number(row.cancelled_after_accept), noShowByPhotographer: Number(row.no_show_by_photographer),
        },
        busy: busy.filter((b) => text(b.assigned_photographer_id) === text(row.id)).map((b) => ({ start: date(b.start_at)!, hours: Number(b.hours) })),
      }))
    },

    async offers(bookingId) {
      return rows(await db.sql`SELECT * FROM dispatch_offers WHERE booking_id = ${Number(bookingId)} ORDER BY id`).map(toOffer)
    },

    async offer(id) {
      const found = rows(await db.sql`SELECT * FROM dispatch_offers WHERE id = ${Number(id)} LIMIT 1`)[0]
      return found ? toOffer(found) : null
    },

    async addOffers(bookingId, photographerIds, wave, at) {
      const added: Offer[] = []
      for (const id of photographerIds) {
        const row = rows(await db.sql`
          INSERT INTO dispatch_offers (booking_id, photographer_id, wave, sent_at) VALUES (${Number(bookingId)}, ${Number(id)}, ${wave}, ${at}) RETURNING *
        `)[0]
        if (row) added.push(toOffer(row))
      }
      return added
    },

    async respond(offerId, response, at, etaMinutes) {
      await db.sql`
        UPDATE dispatch_offers SET response = ${response}, responded_at = ${at}, eta_minutes = ${etaMinutes ?? null}
        WHERE id = ${Number(offerId)} AND response IS NULL
      `
    },

    async bump(photographerId, field) {
      await db.sql`INSERT INTO photographer_reliability (photographer_id) VALUES (${Number(photographerId)}) ON CONFLICT DO NOTHING`
      const by = (name: keyof Reliability) => (name === field ? 1 : 0)
      await db.sql`
        UPDATE photographer_reliability SET
          accepted = accepted + ${by('accepted')}, declined = declined + ${by('declined')}, ignored = ignored + ${by('ignored')},
          cancelled_after_accept = cancelled_after_accept + ${by('cancelledAfterAccept')},
          no_show_by_photographer = no_show_by_photographer + ${by('noShowByPhotographer')}
        WHERE photographer_id = ${Number(photographerId)}
      `
    },

    async channelOf(photographerId) {
      const found = rows(await db.sql`SELECT channel FROM photographer_availability WHERE photographer_id = ${Number(photographerId)}`)[0]
      return found?.channel == null ? null : text(found.channel)
    },

    async openBookings() {
      return rows(await db.sql`SELECT * FROM bookings WHERE status IN ('searching', 'assigned', 'en_route') ORDER BY id`).map(toBooking)
    },
  }
}

/** The default messenger: everything goes to the dispatch_outbox table, which /admin can read. */
export function logMessenger(db: QueryDatabase): Messenger {
  const write = async (kind: string, recipient: string, subject: string, body: string) => {
    await db.sql`INSERT INTO dispatch_outbox (kind, recipient, subject, body) VALUES (${kind}, ${recipient}, ${subject}, ${body})`
  }
  const when = (b: BookingRec) => (b.mode === 'now' ? 'as soon as possible' : b.startAt.toISOString())
  return {
    name: 'log',
    isLinked: () => true,
    async sendOffer(to, booking, offer) {
      await write('offer', `photographer:${to.id}`, `Offer ${offer.id}: ${booking.service} in ${booking.regionName ?? 'your area'}`,
        `${booking.hours}h ${booking.service}, ${when(booking)}, at ${booking.placeName}. Reply with your ETA to accept.`)
    },
    async sendAssignment(to, booking, details) {
      // The PIN is deliberately absent: the customer gives it in person.
      await write('assignment', `photographer:${to.id}`, `You have ${booking.reference}`,
        `Customer ${details.customerFirstName}${details.whatsappUrl ? `, WhatsApp ${details.whatsappUrl}` : ''}. ${booking.placeName}${booking.lat != null ? ` (${booking.lat}, ${booking.lng})` : ''}. ${booking.notes ?? ''}`.trim())
    },
    async sendTaken(to, booking) {
      await write('taken', `photographer:${to.id}`, `${booking.reference} was taken`, 'Another photographer accepted first.')
    },
    async notifyCustomer(booking, event) {
      await write('customer', `booking:${booking.id}`, `${booking.reference}: ${event}`, `Status update for ${booking.customerName}.`)
      await sendBookingPush({ id: booking.id, reference: booking.reference, push_token: booking.pushToken, customer_token: booking.customerToken, meeting_point: booking.placeName }, event)
      // A booking can be assigned and dropped more than once, so those two are sent once per assignment.
      if (event === 'assigned' || event === 'photographer_dropped') await sendCustomerEmail(db, booking.id, event, '', booking.assignedAt)
      if (event === 'no_match') await sendCustomerEmail(db, booking.id, event)
    },
    async alertAdmin(subject, detail) {
      console.error(`dispatch alert: ${subject}`)
      await write('admin', 'admin', subject, detail)
      const sent = await submitAlertForm(subject, detail, siteOrigin())
      if (!sent.ok) console.error(`dispatch alert email failed: ${sent.error}`)
      await lineAdminAlert(db, subject, detail)
    },
  }
}

export function sqlPayments(db: QueryDatabase): Payments {
  return {
    async capture(bookingId, amount) {
      const done = rows(await db.sql`SELECT capture_id FROM bookings WHERE id = ${Number(bookingId)}`)[0]
      if (done?.capture_id) return
      await captureBooking(bookingId, amount, db)
    },
    async void(bookingId) {
      await voidBooking(bookingId, db)
    },
    async renewHold(bookingId) {
      const problem = await renewHold(bookingId, db)
      // The engine raises the admin alert, which is also the email.
      if (problem) throw new Error(problem.reason)
    },
    async noShowFee(booking) {
      const total = Number(rows(await db.sql`SELECT total_amount FROM bookings WHERE id = ${Number(booking.id)}`)[0]?.total_amount ?? 0)
      return Math.min(noShowFee(await loadPricing(db, booking.country ?? ''), booking.service), total)
    },
    async ledger(bookingId, kind) {
      await recordLedger(db, bookingId, kind)
    },
  }
}

export function sqlDeps(db: QueryDatabase, messenger: Messenger = logMessenger(db)): Deps {
  return { store: sqlStore(db), messenger, payments: sqlPayments(db), now: () => Date.now() }
}

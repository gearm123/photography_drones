import { randomBytes } from 'node:crypto'
import { actionIsDispatchSimulation, type DispatchAdminAction } from '../../src/lib/dispatchAdmin.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import {
  acceptOffer, arriveBooking, assignableCandidates, completeBooking, customerNoShow, declineOffer, dispatchConfig, enRoute, manualAssign, photographerArrived, photographerAtLocation, redispatch,
  type Deps,
} from './dispatchEngine.ts'
import { configuredDeps, sqlLineStore } from './lineStore.ts'
import { publishRichMenu } from './lineRichMenu.ts'
import { lineSettings, realLineApi } from './line.ts'
import { onboardingMessage, payoutLink, welcomeMessages } from './lineBot.ts'
import { markOnboardingSent } from './onboardingTracking.ts'
import { linkLineUser, suggestMatch, unlinkedPhotographers } from './lineOnboarding.ts'
import { bankDetailsCard, localize } from './lineFlex.ts'
import { createPayoutToken } from './payoutOnboarding.ts'
import { decryptText, payoutKey } from './payoutCrypto.ts'
import { maskPayout, type PayoutDetails } from '../../src/lib/earnings.ts'
import { json, readJson, saveFailed } from './leadHttp.ts'
import { launchRegions, regionByIdOrName } from '../../src/lib/regions.ts'
import { bestEffortPhone } from '../../src/lib/leadRules.ts'
import { paypalSettings } from './paypal.ts'

type Row = Record<string, unknown>
const rows = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : [])
const text = (value: unknown) => (value == null ? '' : String(value))
const iso = (value: unknown) => (value ? new Date(value as string | Date).toISOString() : null)

/** Simulations move real bookings through the flow, including capturing money, so they are off against live PayPal. */
const simulationAllowed = () => paypalSettings()?.env !== 'live'

export async function listDispatch(db: QueryDatabase, deps: Deps = configuredDeps(db)): Promise<Response> {
  try {
    const found = rows(await db.sql`
      SELECT b.*, p.name AS photographer_name FROM bookings b
      LEFT JOIN photographer_leads p ON p.id = b.assigned_photographer_id
      WHERE b.status IN ('searching', 'assigned', 'en_route', 'in_progress', 'payment_issue')
        OR (b.status IN ('completed', 'completed_no_show', 'no_match') AND b.updated_at > now() - interval '2 days')
      ORDER BY b.start_at, b.id
      LIMIT 300
    `)
    const offers = rows(await db.sql`
      SELECT o.*, p.name AS photographer_name FROM dispatch_offers o JOIN photographer_leads p ON p.id = o.photographer_id
      WHERE o.booking_id IN (
        SELECT id FROM bookings WHERE status IN ('searching', 'assigned', 'en_route', 'in_progress', 'payment_issue')
          OR (status IN ('completed', 'completed_no_show', 'no_match') AND updated_at > now() - interval '2 days')
      )
      ORDER BY o.id
    `)
    const candidates = await deps.store.candidates()
    const bookings = []
    for (const row of found) {
      const record = (await deps.store.booking(text(row.id)))!
      const lat = row.lat == null ? null : Number(row.lat)
      const lng = row.lng == null ? null : Number(row.lng)
      const digits = (bestEffortPhone(record.customerPhone) ?? record.customerPhone).replace(/\D/g, '')
      bookings.push({
        id: text(row.id),
        reference: text(row.reference),
        status: text(row.status),
        service: text(row.service),
        hours: Number(row.hours),
        mode: text(row.mode),
        startAt: iso(row.start_at),
        placeName: text(row.place_name ?? row.meeting_point),
        mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(lat != null && lng != null ? `${lat},${lng}` : text(row.place_name ?? row.meeting_point))}`,
        region: record.regionName ?? '',
        notes: record.notes,
        photographerPay: record.photographerPay,
        whatsappUrl: digits ? `https://wa.me/${digits}` : null,
        customerName: text(row.customer_name),
        customerPhone: text(row.customer_phone),
        assignedPhotographer: row.assigned_photographer_id == null ? null : { id: text(row.assigned_photographer_id), name: text(row.photographer_name) },
        etaMinutes: row.eta_minutes == null ? null : Number(row.eta_minutes),
        checkedInAt: iso(row.checked_in_at),
        checkInUnverified: row.checkin_unverified === true,
        noShowAllowed: record.status === 'en_route' && record.checkedInAt != null && deps.now() - record.checkedInAt.getTime() >= dispatchConfig.customerNoShowAfterMs,
        rating: row.rating == null ? null : Number(row.rating),
        ratingComment: row.rating_comment == null ? null : text(row.rating_comment),
        pinAttempts: Number(row.pin_attempts ?? 0),
        capturedAmount: Number(row.captured_amount ?? 0),
        refundedAmount: Number(row.refunded_amount ?? 0),
        currency: text(row.currency),
        offers: offers.filter((o) => text(o.booking_id) === text(row.id)).map((o) => ({
          id: text(o.id), photographerId: text(o.photographer_id), photographerName: text(o.photographer_name), wave: Number(o.wave),
          sentAt: iso(o.sent_at), respondedAt: iso(o.responded_at), response: o.response == null ? null : text(o.response),
          etaMinutes: o.eta_minutes == null ? null : Number(o.eta_minutes),
        })),
        eligible: record.status === 'searching' ? (await assignableCandidates(deps, record, candidates)).map((c) => ({ id: c.id, name: c.name, rating: c.rating, onLine: Boolean(c.channel) })) : [],
      })
    }
    return json(200, { bookings, simulation: simulationAllowed() })
  } catch (error) {
    return saveFailed('admin dispatch', error)
  }
}

export async function dispatchAction(req: Request, db: QueryDatabase, deps: Deps = configuredDeps(db)): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-2) ?? ''
  if (!/^\d{1,15}$/.test(id)) return json(404, { error: 'Booking not found.' })
  const action = parsed.body.action as DispatchAdminAction
  if (actionIsDispatchSimulation(action) && !simulationAllowed()) return json(403, { error: 'Simulations are off while PayPal is live.' })
  const fail = (message: string, status = 409) => json(status, { error: message })

  try {
    const booking = await deps.store.booking(id)
    if (!booking) return json(404, { error: 'Booking not found.' })
    const pending = (await deps.store.offers(id)).find((offer) => !offer.response)
    const photographerId = booking.assignedPhotographerId

    switch (action) {
      case 'assign': {
        const result = await manualAssign(deps, id, text(parsed.body.photographerId), Number(parsed.body.etaMinutes) || 20)
        return result.ok ? json(200, { ok: true }) : fail(result.error === 'not_eligible' ? 'That photographer is not eligible for this booking.' : 'This booking is not searching.')
      }
      case 'arrived': {
        // The customer's PIN, typed by the admin. It goes through the same check and attempt limit as in LINE.
        const pin = text(parsed.body.pin).trim()
        if (!/^\d{4}$/.test(pin)) return fail("Type the customer's 4-digit PIN.", 400)
        if (!photographerId || (booking.status !== 'assigned' && booking.status !== 'en_route')) return fail('Only an assigned or en route booking can be marked arrived.')
        if (booking.status === 'assigned') await enRoute(deps, id)
        const result = await arriveBooking(deps, id, photographerId, pin)
        if (result.ok) return json(200, { ok: true })
        if (result.error === 'wrong_pin') return fail(`Wrong PIN. ${result.attemptsLeft} attempts left.`)
        if (result.error === 'locked') return fail('The PIN is locked after too many wrong attempts.')
        if (result.error === 'payment_issue') return fail('The payment could not be captured. The booking is now in Payment issue.')
        return fail('This booking cannot be marked arrived.')
      }
      case 'photographer_here':
        return (await photographerArrived(deps, id)) ? json(200, { ok: true }) : fail('Only an assigned or en route booking can be checked in.')
      case 'customer_no_show': {
        let result
        try {
          result = await customerNoShow(deps, id)
        } catch (error) {
          console.error(`admin no-show payment failed: ${error instanceof Error ? error.message : 'unknown error'}`)
          return fail('The no-show fee could not be charged. The booking was not changed.', 502)
        }
        if (result.ok) return json(200, { ok: true, fee: result.fee })
        return fail(result.error === 'too_early' ? 'Wait 15 minutes after the photographer arrived.' : 'This needs an en route booking where the photographer is there.')
      }
      case 'redispatch':
        return (await redispatch(deps, id)) ? json(200, { ok: true }) : fail('This booking cannot be re-dispatched from its status.')
      case 'simulate_accept': {
        let offerId = pending?.id
        if (!offerId) {
          // Test mode: with no open offer, give the approved test photographer the booking directly.
          const tester = rows(await db.sql`SELECT id FROM photographer_leads WHERE name = 'Gil Akrish (TEST)' AND status = 'approved' LIMIT 1`)[0]
          if (!tester) return fail('There is no open offer, and the approved test photographer "Gil Akrish (TEST)" was not found.')
          offerId = (await deps.store.addOffers(id, [text(tester.id)], 1, new Date()))[0]?.id
        }
        if (!offerId) return fail('There is no open offer to accept.')
        const result = await acceptOffer(deps, offerId, 20)
        return result.ok ? json(200, { ok: true }) : fail(`The offer could not be accepted (${result.error}).`)
      }
      case 'simulate_decline':
        return pending && (await declineOffer(deps, pending.id)) ? json(200, { ok: true }) : fail('There is no open offer to decline.')
      case 'simulate_checkin': {
        // Without booking coordinates the check-in is accepted and flagged as unverified.
        const spot = booking.lat != null && booking.lng != null ? { lat: booking.lat, lng: booking.lng } : (launchRegions.find((item) => item.name === booking.regionName) ?? launchRegions[0]!)
        if (booking.status === 'assigned') await enRoute(deps, id)
        const result = await photographerAtLocation(deps, id, spot.lat, spot.lng)
        return result.within ? json(200, { ok: true }) : fail('The check-in was not recorded. The booking must be assigned or en route.')
      }
      case 'simulate_pin': {
        if (booking.status === 'assigned') await enRoute(deps, id)
        const result = photographerId && booking.pin ? await arriveBooking(deps, id, photographerId, booking.pin) : { ok: false as const, error: 'not_allowed' as const }
        return result.ok ? json(200, { ok: true }) : fail(`The PIN step failed (${result.error}).`)
      }
      case 'simulate_noshow': {
        // Pretend the check-in was 16 minutes ago so the 15 minute rule is met.
        if (booking.status === 'en_route' && booking.checkedInAt) await deps.store.update(id, { checkedInAt: new Date(Date.now() - 16 * 60_000) }, ['en_route'])
        const result = await customerNoShow(deps, id)
        return result.ok ? json(200, { ok: true, fee: result.fee }) : fail('A no-show needs an en route booking that was checked in.')
      }
      case 'job_done':
      case 'simulate_done':
        return (await completeBooking(deps, id)) ? json(200, { ok: true }) : fail('Only an in-progress booking can be completed.')
      default:
        return json(400, { error: 'Unknown dispatch action.' })
    }
  } catch (error) {
    return saveFailed('admin dispatch action', error)
  }
}

/** Availability and reliability counters for every active photographer. */
export async function listPhotographerDispatch(db: QueryDatabase): Promise<Response> {
  try {
    const found = rows(await db.sql`
      SELECT l.id, COALESCE(av.available, false) AS available, (av.channel IS NOT NULL) AS line_linked,
        COALESCE(r.accepted, 0) AS accepted, COALESCE(r.declined, 0) AS declined, COALESCE(r.ignored, 0) AS ignored,
        COALESCE(r.cancelled_after_accept, 0) AS cancelled_after_accept, COALESCE(r.no_show_by_photographer, 0) AS no_show_by_photographer
      FROM photographer_leads l
      LEFT JOIN photographer_availability av ON av.photographer_id = l.id
      LEFT JOIN photographer_reliability r ON r.photographer_id = l.id
    `)
    const methods = rows(await db.sql`SELECT photographer_id, method, details_encrypted FROM photographer_payout_methods`)
    const secret = payoutKey()
    const payoutOf = (id: string) => {
      const found = methods.find((row) => text(row.photographer_id) === id)
      if (!found || text(found.method) !== 'bank') return { payoutComplete: false, payoutMasked: null }
      try {
        return { payoutComplete: true, payoutMasked: secret ? maskPayout(JSON.parse(decryptText(text(found.details_encrypted), secret)) as PayoutDetails) : null }
      } catch {
        return { payoutComplete: true, payoutMasked: null }
      }
    }
    const given = rows(await db.sql`
      SELECT assigned_photographer_id AS id, reference, rating, rating_comment, rated_at FROM bookings
      WHERE rating IS NOT NULL AND assigned_photographer_id IS NOT NULL ORDER BY rated_at DESC NULLS LAST, id DESC
    `)
    const ratingsOf = (id: string) => {
      const mine = given.filter((row) => text(row.id) === id)
      const average = mine.length === 0 ? null : Math.round((mine.reduce((sum, row) => sum + Number(row.rating), 0) / mine.length) * 10) / 10
      return {
        ratingAverage: average,
        ratingCount: mine.length,
        latestRatings: mine.slice(0, 5).map((row) => ({ reference: text(row.reference), rating: Number(row.rating), comment: row.rating_comment == null ? null : text(row.rating_comment), ratedAt: iso(row.rated_at) })),
      }
    }
    return json(200, {
      photographers: found.map((row) => ({
        ...ratingsOf(text(row.id)),
        ...payoutOf(text(row.id)),
        id: text(row.id), available: row.available === true, lineLinked: row.line_linked === true, accepted: Number(row.accepted), declined: Number(row.declined), ignored: Number(row.ignored),
        cancelledAfterAccept: Number(row.cancelled_after_accept), noShowByPhotographer: Number(row.no_show_by_photographer),
      })),
    })
  } catch (error) {
    return saveFailed('admin photographer dispatch', error)
  }
}

export async function setAvailability(req: Request, db: QueryDatabase): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-2) ?? ''
  if (!/^\d{1,15}$/.test(id) || typeof parsed.body.available !== 'boolean') return json(400, { error: 'Send { available: true | false }.' })
  try {
    await db.sql`
      INSERT INTO photographer_availability (photographer_id, available, updated_at) VALUES (${Number(id)}, ${parsed.body.available}, now())
      ON CONFLICT (photographer_id) DO UPDATE SET available = EXCLUDED.available, updated_at = now()
    `
    return json(200, { ok: true })
  } catch (error) {
    return saveFailed('photographer availability', error)
  }
}

/** Unlinks a photographer's LINE account; they link again with a new personal link. */
export async function unlinkLine(req: Request, db: QueryDatabase): Promise<Response> {
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-2) ?? ''
  if (!/^\d{1,15}$/.test(id)) return json(404, { error: 'Photographer not found.' })
  try {
    await sqlLineStore(db).unlink(id)
    return json(200, { ok: true })
  } catch (error) {
    return saveFailed('line unlink', error)
  }
}

const siteUrl = () => process.env.URL || 'https://photography-invite.netlify.app'
const LINE_BOT_ID = () => process.env.LINE_BOT_BASIC_ID?.trim() || '@955tdsfq'

/** A new single-use link for an approved photographer. Opening it sends "LINK <token>" to the bot. Older unused links stop working. */
export async function createLineLink(req: Request, db: QueryDatabase): Promise<Response> {
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-2) ?? ''
  if (!/^\d{1,15}$/.test(id)) return json(404, { error: 'Photographer not found.' })
  try {
    const found = rows(await db.sql`SELECT id FROM photographer_leads WHERE id = ${Number(id)} AND status = 'approved'`)
    if (found.length === 0) return json(404, { error: 'Only an approved photographer can get a LINE link.' })
    const token = randomBytes(18).toString('base64url')
    await db.sql`DELETE FROM line_link_tokens WHERE photographer_id = ${Number(id)} AND used_at IS NULL`
    await db.sql`INSERT INTO line_link_tokens (token, photographer_id) VALUES (${token}, ${Number(id)})`
    return json(200, { url: `https://line.me/R/oaMessage/${LINE_BOT_ID()}/?${encodeURIComponent(`LINK ${token}`)}` })
  } catch (error) {
    return saveFailed('line link', error)
  }
}

/** LINE users who added the bot without a valid link (with what they entered in the form and a suggested match), and the approved photographers that have no LINE account yet. */
export async function listUnlinkedLineUsers(db: QueryDatabase): Promise<Response> {
  try {
    const users = rows(await db.sql`
      SELECT line_user_id, display_name, last_seen_at, language, entered_name, entered_phone, submitted_at, onboarding_sent_at, onboarding_send_ok, form_opened_at FROM line_unlinked_users ORDER BY last_seen_at DESC LIMIT 100
    `)
    const photographers = await unlinkedPhotographers(db)
    return json(200, {
      users: users.map((row) => ({
        userId: text(row.line_user_id),
        displayName: row.display_name == null ? null : text(row.display_name),
        seenAt: iso(row.last_seen_at),
        language: row.language == null ? null : text(row.language),
        enteredName: row.entered_name == null ? null : text(row.entered_name),
        enteredPhone: row.entered_phone == null ? null : text(row.entered_phone),
        submittedAt: iso(row.submitted_at),
        onboardingSentAt: iso(row.onboarding_sent_at),
        onboardingSendOk: row.onboarding_send_ok == null ? null : row.onboarding_send_ok === true,
        formOpenedAt: iso(row.form_opened_at),
        suggestion: suggestMatch(row.entered_phone == null ? null : text(row.entered_phone), photographers),
      })),
      photographers: photographers.map((item) => ({ id: item.id, name: item.name })),
    })
  } catch (error) {
    return saveFailed('unlinked line users', error)
  }
}

const lineApiNow = () => {
  const line = lineSettings()
  return line ? realLineApi(line.token) : null
}

/** Links an unlinked LINE user to a photographer chosen by the admin (or confirmed from the suggestion). */
export async function assignLineUser(req: Request, db: QueryDatabase): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  const { userId, photographerId } = parsed.body
  if (typeof userId !== 'string' || !userId || typeof photographerId !== 'string' || !/^\d{1,15}$/.test(photographerId)) {
    return json(400, { error: 'Send { userId, photographerId }.' })
  }
  try {
    const result = await linkLineUser(db, lineApiNow(), userId, photographerId)
    return result.ok ? json(200, { ok: true, messaged: result.messaged }) : json(result.status, { error: result.error })
  } catch (error) {
    return saveFailed('line assign', error)
  }
}

/** The one-click Confirm: links the user to the photographer whose phone matches what they entered. Re-checked here, not trusted from the page. */
export async function confirmLineUser(req: Request, db: QueryDatabase): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  const { userId } = parsed.body
  if (typeof userId !== 'string' || !userId) return json(400, { error: 'Send { userId }.' })
  try {
    const user = rows(await db.sql`SELECT entered_phone FROM line_unlinked_users WHERE line_user_id = ${userId}`)[0]
    const match = suggestMatch(user?.entered_phone == null ? null : text(user.entered_phone), await unlinkedPhotographers(db))
    if (!match) return json(409, { error: 'No single photographer matches this phone any more. Choose one from the list.' })
    const result = await linkLineUser(db, lineApiNow(), userId, match.id)
    return result.ok ? json(200, { ok: true, messaged: result.messaged }) : json(result.status, { error: result.error })
  } catch (error) {
    return saveFailed('line confirm', error)
  }
}

/** Sends the onboarding to one unlinked user, or to everyone who has not sent the form yet: the Thai welcome card with their form link. */
export async function sendOnboarding(req: Request, db: QueryDatabase): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  const line = lineApiNow()
  if (!line) return json(503, { error: 'LINE is not configured.' })
  const one = typeof parsed.body.userId === 'string' ? parsed.body.userId : ''
  if (!one && parsed.body.all !== true) return json(400, { error: 'Send { userId } or { all: true }.' })
  try {
    const targets = rows(await db.sql`
      SELECT line_user_id, language FROM line_unlinked_users
      WHERE ${one} <> '' AND line_user_id = ${one} OR (${one} = '' AND submitted_at IS NULL)
      ORDER BY last_seen_at DESC LIMIT 200
    `)
    const store = sqlLineStore(db)
    let sent = 0
    let failed = 0
    for (const target of targets) {
      const userId = text(target.line_user_id)
      const language = target.language === 'en' ? 'en' : target.language === 'th' ? 'th' : null
      try {
        const card = await welcomeMessages(store, userId, language, siteUrl())
        await line.push(userId, card)
        await markOnboardingSent(db, { userId }, true)
        sent += 1
      } catch (error) {
        await markOnboardingSent(db, { userId }, false)
        failed += 1
        console.error(`line onboarding failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      }
    }
    return json(200, { ok: true, sent, failed })
  } catch (error) {
    return saveFailed('line onboarding', error)
  }
}

/** The onboarding overview: approved photographers in Thailand, where each one stands, and how many LINE users wait to be linked. */
export async function listOnboarding(db: QueryDatabase): Promise<Response> {
  try {
    const found = rows(await db.sql`
      SELECT l.id, l.name, l.location, l.phone, l.phone_normalized, COALESCE(av.available, false) AS available, (av.channel IS NOT NULL) AS line_linked,
        av.onboarding_sent_at, av.onboarding_send_ok, av.form_opened_at, av.form_submitted_at
      FROM photographer_leads l LEFT JOIN photographer_availability av ON av.photographer_id = l.id
      WHERE l.status = 'approved'
    `)
    const banks = new Set(rows(await db.sql`SELECT photographer_id FROM photographer_payout_methods WHERE method = 'bank'`).map((row) => text(row.photographer_id)))
    const waiting = Number(rows(await db.sql`SELECT count(*) AS n FROM line_unlinked_users`)[0]?.n ?? 0)
    const list = found
      .filter((row) => regionByIdOrName(text(row.location))?.country === 'Thailand' || text(row.phone_normalized || row.phone).startsWith('+66'))
      .map((row) => {
        const id = text(row.id)
        const line = row.line_linked === true
        const bank = banks.has(id)
        const available = row.available === true
        const stage = !line ? 'not_on_line' : available ? 'ready' : 'ready_unavailable'
        return {
          id, name: text(row.name), island: text(row.location), line, bank, available, stage,
          onboardingSentAt: iso(row.onboarding_sent_at),
          onboardingSendOk: row.onboarding_send_ok == null ? null : row.onboarding_send_ok === true,
          formOpenedAt: iso(row.form_opened_at),
          formSubmittedAt: iso(row.form_submitted_at),
        }
      })
    const order = ['ready_unavailable', 'not_on_line', 'ready']
    list.sort((a, b) => order.indexOf(a.stage) - order.indexOf(b.stage) || a.name.localeCompare(b.name))
    const count = (stage: string) => list.filter((item) => item.stage === stage).length
    return json(200, {
      counts: { ready: count('ready'), readyUnavailable: count('ready_unavailable'), notOnLine: count('not_on_line'), unlinkedWaiting: waiting },
      photographers: list,
    })
  } catch (error) {
    return saveFailed('onboarding overview', error)
  }
}

/** Sends (or re-sends) the onboarding to a photographer on LINE: the "You're all set" card (bank details are asked after the first job). */
export async function sendPhotographerOnboarding(req: Request, db: QueryDatabase): Promise<Response> {
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-2) ?? ''
  if (!/^\d{1,15}$/.test(id)) return json(404, { error: 'Photographer not found.' })
  const line = lineApiNow()
  if (!line) return json(503, { error: 'LINE is not configured.' })
  try {
    const found = rows(await db.sql`
      SELECT l.name, av.channel, av.language FROM photographer_leads l LEFT JOIN photographer_availability av ON av.photographer_id = l.id
      WHERE l.id = ${Number(id)} AND l.status = 'approved'
    `)[0]
    if (!found) return json(404, { error: 'Only an approved photographer can get the onboarding.' })
    if (!found.channel) return json(409, { error: 'Not on LINE yet — send them the add-friend link.' })
    const language = found.language === 'en' ? 'en' : 'th'
    const person = { id, name: text(found.name).split(/\s+/)[0] ?? '', language } as const
    const card = await onboardingMessage(sqlLineStore(db), person, siteUrl())
    try {
      await line.push(text(found.channel), localize([card], language))
    } catch (error) {
      await markOnboardingSent(db, { photographerId: id }, false)
      throw error
    }
    await markOnboardingSent(db, { photographerId: id }, true)
    return json(200, { ok: true, sent: 'all-set' })
  } catch (error) {
    return saveFailed('photographer onboarding', error)
  }
}

/** Publishes the photographer rich menu on the LINE channel and reports the default menu id LINE now returns. */
export async function setupLineMenu(): Promise<Response> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim()
  if (!token) return json(503, { error: 'LINE_CHANNEL_ACCESS_TOKEN is not set.' })
  try {
    return json(200, await publishRichMenu(token))
  } catch (error) {
    return json(502, { error: error instanceof Error ? error.message : 'LINE did not accept the menu.' })
  }
}

/** Sends the payout form link again, in LINE, with a new single-use token. */
export async function resendPayoutLink(req: Request, db: QueryDatabase): Promise<Response> {
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-2) ?? ''
  if (!/^\d{1,15}$/.test(id)) return json(404, { error: 'Photographer not found.' })
  const line = lineSettings()
  if (!line) return json(503, { error: 'LINE is not configured.' })
  try {
    const found = rows(await db.sql`
      SELECT l.name, av.channel, av.language FROM photographer_leads l LEFT JOIN photographer_availability av ON av.photographer_id = l.id
      WHERE l.id = ${Number(id)} AND l.status = 'approved'
    `)[0]
    if (!found) return json(404, { error: 'Only an approved photographer can get a payout link.' })
    if (!found.channel) return json(409, { error: 'This photographer is not linked to LINE yet.' })
    const link = payoutLink(siteUrl(), await createPayoutToken(db, id))
    try {
      await realLineApi(line.token).push(text(found.channel), localize([bankDetailsCard(text(found.name).split(/\s+/)[0] ?? '', link)], found.language === 'en' ? 'en' : 'th'))
    } catch (error) {
      await markOnboardingSent(db, { photographerId: id }, false)
      throw error
    }
    await markOnboardingSent(db, { photographerId: id }, true)
    return json(200, { ok: true })
  } catch (error) {
    return saveFailed('payout link', error)
  }
}

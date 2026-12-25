// The dispatch engine. It holds the rules only: storage, messaging, payment and the clock come in through Deps,
// so every rule can be tested with in-memory fakes.
import { canTransition } from '../../src/lib/bookingTransitions.ts'
import { distanceKm, launchRegions, unplacedRegionIds } from '../../src/lib/regions.ts'
import { launchRuleForMissingLocation, placeOf } from '../../src/lib/publicPlace.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export const dispatchConfig = {
  wave1Size: 5,
  wave2AfterMs: 2 * MINUTE,
  /** A "now" booking nobody accepted by then is a no_match. */
  nowNoMatchAfterMs: 30 * MINUTE,
  scheduledAlertBeforeMs: 6 * HOUR,
  /** A scheduled booking nobody accepted by then is a no_match. */
  scheduledNoMatchBeforeMs: 2 * HOUR,
  holdRenewBeforeMs: 24 * HOUR,
  checkInRadiusMeters: 300,
  customerNoShowAfterMs: 15 * MINUTE,
  photographerLateGraceMs: 30 * MINUTE,
  pinMaxAttempts: 5,
  /** A booking blocks a photographer for its hours plus this much travel and rest. */
  busyBufferMs: HOUR,
}

export type BookingRec = {
  id: string
  reference: string
  status: string
  mode: 'now' | 'scheduled'
  service: string
  hours: number
  /** What the photographer earns, saved when the booking was made. Null for older bookings. */
  photographerPay: number | null
  startAt: Date
  regionName: string | null
  country: string | null
  lat: number | null
  lng: number | null
  placeName: string
  notes: string | null
  customerName: string
  customerPhone: string
  customerToken: string
  pushToken: string | null
  pin: string | null
  assignedPhotographerId: string | null
  assignedAt: Date | null
  etaMinutes: number | null
  checkedInAt: Date | null
  /** When the correct PIN was entered: the paid session starts here and runs for the booked hours. */
  sessionStartedAt: Date | null
  /** Where the photographer shared their location when checking in. */
  checkedInLat: number | null
  checkedInLng: number | null
  /** True when the booking had no coordinates, so the check-in could not be verified. */
  checkInUnverified: boolean
  pinAttempts: number
  dispatchStartedAt: Date | null
  wave: number
  adminAlertedAt: Date | null
}

export type Reliability = { accepted: number; declined: number; ignored: number; cancelledAfterAccept: number; noShowByPhotographer: number }

export type Candidate = {
  id: string
  name: string
  phone: string
  /** Profile location as shown publicly; empty for the temporary unplaced rule. */
  location: string
  active: boolean
  rating: number
  services: string[]
  available: boolean
  channel: string | null
  /** The language of bot messages to this photographer. */
  language: 'en' | 'th' | 'both'
  /** Payout details are on file. Without them no offers are sent. */
  payoutReady: boolean
  reliability: Reliability
  /** Bookings already assigned to this photographer. */
  busy: { start: Date; hours: number }[]
}

export type Offer = {
  id: string
  bookingId: string
  photographerId: string
  wave: number
  sentAt: Date
  respondedAt: Date | null
  response: 'accepted' | 'declined' | 'expired' | null
  etaMinutes: number | null
}

export type Messenger = {
  name: string
  /** Whether offers can reach this photographer. The "log" messenger links everyone. */
  isLinked(candidate: Pick<Candidate, 'id' | 'channel'>): boolean
  sendOffer(to: Candidate, booking: BookingRec, offer: Offer): Promise<void>
  /** Never contains the PIN: the customer gives it in person. */
  sendAssignment(to: Candidate, booking: BookingRec, details: { customerFirstName: string; whatsappUrl: string | null }): Promise<void>
  sendTaken(to: Candidate, booking: BookingRec): Promise<void>
  notifyCustomer(booking: BookingRec, event: string): Promise<void>
  alertAdmin(subject: string, detail: string): Promise<void>
}

export type Store = {
  booking(id: string): Promise<BookingRec | null>
  /** Applies the patch only while the booking is in one of `whileStatus` (any status when omitted). */
  update(id: string, patch: Partial<BookingRec>, whileStatus?: string[]): Promise<boolean>
  /** The atomic first-accept: assigns only if the booking is still searching and unassigned. */
  claim(bookingId: string, photographerId: string, etaMinutes: number, at: Date): Promise<boolean>
  candidates(): Promise<Candidate[]>
  offers(bookingId: string): Promise<Offer[]>
  offer(id: string): Promise<Offer | null>
  addOffers(bookingId: string, photographerIds: string[], wave: number, at: Date): Promise<Offer[]>
  respond(offerId: string, response: 'accepted' | 'declined' | 'expired', at: Date, etaMinutes?: number): Promise<void>
  bump(photographerId: string, field: keyof Reliability): Promise<void>
  openBookings(): Promise<BookingRec[]>
  /** The photographer's LINE user id, or null when they are not on LINE. */
  channelOf(photographerId: string): Promise<string | null>
}

export type Payments = {
  /** Captures the booking's held money: all of it, or `amount` with the rest released. */
  capture(bookingId: string, amount?: number): Promise<void>
  void(bookingId: string): Promise<void>
  /** Renews an old hold, at most once per booking. Throws when the renewal fails. */
  renewHold(bookingId: string): Promise<void>
  noShowFee(booking: BookingRec): Promise<number>
  /** Records the photographer's earnings for a finished booking. */
  ledger(bookingId: string, kind: 'job' | 'no_show'): Promise<void>
}

export type Deps = { store: Store; messenger: Messenger; payments: Payments; now: () => number }

// ---- Eligibility and ranking ----

function regionMatches(booking: BookingRec, candidate: Candidate): boolean {
  const place = candidate.location ? placeOf(candidate.location) : launchRuleForMissingLocation()
  if (!place) return false
  // The temporary rule: a photographer with no location may take jobs in the launch regions of their country.
  if (place.locationMissing) {
    const region = launchRegions.find((item) => item.name.toLowerCase() === booking.regionName?.toLowerCase())
    return Boolean(region && unplacedRegionIds.includes(region.id) && region.country === place.country && region.country === booking.country)
  }
  return place.region?.toLowerCase() === booking.regionName?.toLowerCase()
}

function overlaps(booking: BookingRec, candidate: Candidate): boolean {
  const start = booking.startAt.getTime()
  const end = start + booking.hours * HOUR + dispatchConfig.busyBufferMs
  return candidate.busy.some((other) => {
    const otherStart = other.start.getTime()
    return start < otherStart + other.hours * HOUR + dispatchConfig.busyBufferMs && otherStart < end
  })
}

/** The rules that also hold when the admin assigns by hand: active, region, service and no overlap. */
export function isAssignable(booking: BookingRec, candidate: Candidate): boolean {
  return candidate.active && regionMatches(booking, candidate) && candidate.services.includes(booking.service) && !overlaps(booking, candidate)
}

export function isEligible(booking: BookingRec, candidate: Candidate, messenger: Messenger): boolean {
  return (
    isAssignable(booking, candidate) &&
    messenger.isLinked(candidate) &&
    (booking.mode !== 'now' || candidate.available)
  )
}

export function reliabilityScore(r: Reliability): number {
  const good = r.accepted + 1
  return good / (good + r.declined + r.ignored + 2 * r.cancelledAfterAccept + 3 * r.noShowByPhotographer)
}

/** Best first: rating, then reliability, then id so the order is always the same. */
export function ranked(candidates: Candidate[]): Candidate[] {
  return [...candidates].sort(
    (a, b) => b.rating - a.rating || reliabilityScore(b.reliability) - reliabilityScore(a.reliability) || Number(a.id) - Number(b.id),
  )
}

// ---- Dispatch ----

/** Photographers never get the PIN or the customer's surname or tokens. */
const forPhotographer = (booking: BookingRec): BookingRec => ({ ...booking, pin: null, customerToken: '', pushToken: null, customerName: booking.customerName.trim().split(/\s+/)[0] ?? '' })

async function notifyStatus(d: Deps, booking: BookingRec, event: string): Promise<void> {
  await d.messenger.notifyCustomer(booking, event)
}

/** Offers a searching booking to photographers. Photographers who declined or accepted and left are skipped. */
export async function dispatchStart(d: Deps, bookingId: string): Promise<{ offered: number }> {
  const booking = await d.store.booking(bookingId)
  if (!booking || booking.status !== 'searching') return { offered: 0 }
  const at = new Date(d.now())
  await d.store.update(bookingId, { dispatchStartedAt: at, wave: 1 }, ['searching'])
  const fresh = { ...booking, dispatchStartedAt: at, wave: 1 }
  const skip = await previouslyOut(d, bookingId)
  const pool = ranked((await d.store.candidates()).filter((c) => !skip.has(c.id) && isEligible(fresh, c, d.messenger)))
  return { offered: await sendOffers(d, fresh, pool.slice(0, dispatchConfig.wave1Size), 1) }
}

/** Those who declined this booking, or took it and then dropped it. */
async function previouslyOut(d: Deps, bookingId: string): Promise<Set<string>> {
  const offers = await d.store.offers(bookingId)
  return new Set(offers.filter((o) => o.response === 'declined' || o.response === 'accepted').map((o) => o.photographerId))
}

async function sendOffers(d: Deps, booking: BookingRec, to: Candidate[], wave: number): Promise<number> {
  if (to.length === 0) return 0
  const offers = await d.store.addOffers(booking.id, to.map((c) => c.id), wave, new Date(d.now()))
  for (const offer of offers) {
    const target = to.find((c) => c.id === offer.photographerId)
    if (target) await d.messenger.sendOffer(target, forPhotographer(booking), offer)
  }
  return offers.length
}

/** Wave 2 goes to everyone eligible who has not been offered this round. */
async function sendWave2(d: Deps, booking: BookingRec): Promise<number> {
  const start = booking.dispatchStartedAt?.getTime() ?? 0
  const offers = await d.store.offers(booking.id)
  const asked = new Set(offers.filter((o) => o.sentAt.getTime() >= start).map((o) => o.photographerId))
  const skip = await previouslyOut(d, booking.id)
  await d.store.update(booking.id, { wave: 2 }, ['searching'])
  const pool = ranked((await d.store.candidates()).filter((c) => !asked.has(c.id) && !skip.has(c.id) && isEligible(booking, c, d.messenger)))
  return sendOffers(d, { ...booking, wave: 2 }, pool, 2)
}

export type AcceptResult = { ok: true } | { ok: false; error: 'unknown_offer' | 'already_answered' | 'taken' | 'bad_eta' }

/** First accept wins. No money moves here: the payment is captured when the photographer arrives. */
export async function acceptOffer(d: Deps, offerId: string, etaMinutes: number): Promise<AcceptResult> {
  if (!Number.isInteger(etaMinutes) || etaMinutes < 1 || etaMinutes > 480) return { ok: false, error: 'bad_eta' }
  const offer = await d.store.offer(offerId)
  if (!offer) return { ok: false, error: 'unknown_offer' }
  if (offer.response) return { ok: false, error: 'already_answered' }
  const at = new Date(d.now())
  if (!(await d.store.claim(offer.bookingId, offer.photographerId, etaMinutes, at))) {
    await d.store.respond(offerId, 'expired', at)
    return { ok: false, error: 'taken' }
  }
  await d.store.respond(offerId, 'accepted', at, etaMinutes)
  await d.store.bump(offer.photographerId, 'accepted')
  await closeOtherOffers(d, offer.bookingId, offer, at)

  const booking = (await d.store.booking(offer.bookingId))!
  const winner = (await d.store.candidates()).find((c) => c.id === offer.photographerId)
  if (winner) {
    const digits = booking.customerPhone.replace(/\D/g, '')
    await d.messenger.sendAssignment(winner, forPhotographer(booking), {
      customerFirstName: booking.customerName.trim().split(/\s+/)[0] ?? '',
      whatsappUrl: digits ? `https://wa.me/${digits}` : null,
    })
  }
  await notifyStatus(d, booking, 'assigned')
  return { ok: true }
}

export async function declineOffer(d: Deps, offerId: string): Promise<boolean> {
  const offer = await d.store.offer(offerId)
  if (!offer || offer.response) return false
  await d.store.respond(offerId, 'declined', new Date(d.now()))
  await d.store.bump(offer.photographerId, 'declined')
  return true
}

/**
 * Everyone else with an open offer is told it is taken. One who sat on it for over 2 minutes counts as ignoring it.
 * The winner's own other offer (left open when the admin assigns by hand) is closed without either.
 */
async function closeOtherOffers(d: Deps, bookingId: string, winner: Offer | null, at: Date, tellTaken = true): Promise<void> {
  const booking = await d.store.booking(bookingId)
  const candidates = await d.store.candidates()
  for (const other of await d.store.offers(bookingId)) {
    if (other.response || other.id === winner?.id) continue
    await d.store.respond(other.id, 'expired', at)
    if (other.photographerId === winner?.photographerId) continue
    if (at.getTime() - other.sentAt.getTime() > dispatchConfig.wave2AfterMs) await d.store.bump(other.photographerId, 'ignored')
    const target = candidates.find((c) => c.id === other.photographerId)
    if (tellTaken && target && booking) await d.messenger.sendTaken(target, forPhotographer(booking))
  }
}

// ---- During the job ----

async function move(d: Deps, bookingId: string, to: string, patch: Partial<BookingRec> = {}): Promise<BookingRec | null> {
  const booking = await d.store.booking(bookingId)
  if (!booking || !canTransition(booking.status, to)) return null
  return (await d.store.update(bookingId, { ...patch, status: to }, [booking.status])) ? { ...booking, ...patch, status: to } : null
}

export async function enRoute(d: Deps, bookingId: string): Promise<boolean> {
  const booking = await move(d, bookingId, 'en_route')
  if (booking) await notifyStatus(d, booking, 'en_route')
  return Boolean(booking)
}

/**
 * Records the first check-in. With coordinates on the booking it must be within the radius; without them
 * it is accepted as shared and flagged as unverified.
 */
export async function photographerAtLocation(d: Deps, bookingId: string, lat: number, lng: number): Promise<{ within: boolean; distanceMeters: number | null; unverified?: boolean }> {
  const booking = await d.store.booking(bookingId)
  if (!booking || (booking.status !== 'assigned' && booking.status !== 'en_route') || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { within: false, distanceMeters: null }
  }
  const unverified = booking.lat == null || booking.lng == null
  const distanceMeters = unverified ? null : Math.round(distanceKm(lat, lng, booking.lat!, booking.lng!) * 1000)
  const within = unverified || distanceMeters! <= dispatchConfig.checkInRadiusMeters
  if (within && !booking.checkedInAt) {
    await d.store.update(bookingId, { checkedInAt: new Date(d.now()), checkedInLat: lat, checkedInLng: lng, checkInUnverified: unverified }, ['assigned', 'en_route'])
  }
  return { within, distanceMeters, ...(unverified ? { unverified } : {}) }
}

/**
 * "I've arrived": records the check-in time only (no location), which starts the 15-minute no-show timer.
 * The booking moves to en_route without telling the customer "on the way". Calling it again changes nothing.
 */
export async function photographerArrived(d: Deps, bookingId: string): Promise<boolean> {
  const booking = await d.store.booking(bookingId)
  if (!booking || (booking.status !== 'assigned' && booking.status !== 'en_route')) return false
  if (booking.checkedInAt) return true
  return d.store.update(bookingId, { status: 'en_route', checkedInAt: new Date(d.now()) }, ['assigned', 'en_route'])
}

export type ArriveResult =
  | { ok: true }
  | { ok: false; error: 'not_allowed' | 'locked' | 'payment_issue' }
  | { ok: false; error: 'wrong_pin'; attemptsLeft: number }

/** The customer gives the PIN in person. The right PIN captures the full payment and starts the shoot. */
export async function arriveBooking(d: Deps, bookingId: string, photographerId: string, pin: string): Promise<ArriveResult> {
  const booking = await d.store.booking(bookingId)
  if (!booking || booking.status !== 'en_route' || booking.assignedPhotographerId !== photographerId || !booking.pin) {
    return { ok: false, error: 'not_allowed' }
  }
  if (booking.pinAttempts >= dispatchConfig.pinMaxAttempts) return { ok: false, error: 'locked' }
  if (pin.trim() !== booking.pin) {
    const attempts = booking.pinAttempts + 1
    await d.store.update(bookingId, { pinAttempts: attempts }, ['en_route'])
    if (attempts >= dispatchConfig.pinMaxAttempts) await d.messenger.alertAdmin(`PIN locked on ${booking.reference}`, 'Too many wrong PIN attempts.')
    return { ok: false, error: 'wrong_pin', attemptsLeft: dispatchConfig.pinMaxAttempts - attempts }
  }
  return startShoot(d, booking, 'en_route')
}

async function startShoot(d: Deps, booking: BookingRec, from: string): Promise<ArriveResult> {
  try {
    await d.payments.capture(booking.id)
  } catch (error) {
    // The photographer is there but the money could not be taken: stop and let the customer retry the payment.
    const text = error instanceof Error ? error.message : 'unknown error'
    await move(d, booking.id, 'payment_issue')
    await d.messenger.alertAdmin(`Payment issue on ${booking.reference}`, `Capture at arrival failed: ${text}`)
    return { ok: false, error: 'payment_issue' }
  }
  // A correct PIN is also proof of arrival.
  const moved = await d.store.update(booking.id, { status: 'in_progress', checkedInAt: booking.checkedInAt ?? new Date(d.now()), sessionStartedAt: new Date(d.now()) }, [from])
  if (moved) await notifyStatus(d, booking, 'in_progress')
  return moved ? { ok: true } : { ok: false, error: 'not_allowed' }
}

/** The customer retries after a payment_issue; on success the shoot starts. */
export async function retryPayment(d: Deps, bookingId: string): Promise<ArriveResult> {
  const booking = await d.store.booking(bookingId)
  if (!booking || booking.status !== 'payment_issue') return { ok: false, error: 'not_allowed' }
  return startShoot(d, booking, 'payment_issue')
}

/** Allowed 15 minutes or more after a valid check-in, and only before the PIN was used. */
export async function customerNoShow(d: Deps, bookingId: string): Promise<{ ok: true; fee: number } | { ok: false; error: 'not_allowed' | 'too_early' }> {
  const booking = await d.store.booking(bookingId)
  if (!booking || booking.status !== 'en_route' || !booking.checkedInAt) return { ok: false, error: 'not_allowed' }
  if (d.now() - booking.checkedInAt.getTime() < dispatchConfig.customerNoShowAfterMs) return { ok: false, error: 'too_early' }
  const fee = await d.payments.noShowFee(booking)
  // Capturing the fee releases the rest of the hold; with no fee the whole hold is released.
  if (fee > 0) await d.payments.capture(booking.id, fee)
  else await d.payments.void(booking.id)
  const moved = await move(d, bookingId, 'completed_no_show')
  if (moved) {
    await earn(d, moved, 'no_show')
    await notifyStatus(d, moved, 'completed_no_show')
  }
  return moved ? { ok: true, fee } : { ok: false, error: 'not_allowed' }
}

/** A failed ledger entry never blocks the job; it is raised to admin, who can fix it. */
async function earn(d: Deps, booking: BookingRec, kind: 'job' | 'no_show'): Promise<void> {
  try {
    await d.payments.ledger(booking.id, kind)
  } catch (error) {
    await d.messenger.alertAdmin(`Earnings entry failed for ${booking.reference}`, error instanceof Error ? error.message : 'unknown error')
  }
}

export async function completeBooking(d: Deps, bookingId: string): Promise<boolean> {
  const booking = await move(d, bookingId, 'completed')
  if (booking) {
    await earn(d, booking, 'job')
    await notifyStatus(d, booking, 'completed')
  }
  return Boolean(booking)
}

// ---- Dropping out and timeouts ----

async function unassign(d: Deps, booking: BookingRec, penalty: keyof Reliability | null): Promise<boolean> {
  if (!booking.assignedPhotographerId || !canTransition(booking.status, 'searching')) return false
  const reset = { status: 'searching', assignedPhotographerId: null, assignedAt: null, etaMinutes: null, checkedInAt: null, checkedInLat: null, checkedInLng: null, checkInUnverified: false, pinAttempts: 0 }
  if (!(await d.store.update(booking.id, reset, [booking.status]))) return false
  if (penalty) {
    await d.store.bump(booking.assignedPhotographerId, penalty)
    // Only when the photographer let the customer down, not when the admin re-dispatches.
    await notifyStatus(d, booking, 'photographer_dropped')
  }
  await d.messenger.alertAdmin(`Photographer dropped ${booking.reference}`, `${penalty ?? 'admin re-dispatch'}: looking for another photographer.`)
  await dispatchStart(d, booking.id)
  return true
}

/** The assigned photographer cancels. They are penalised and the booking is offered again. */
export async function photographerCancels(d: Deps, bookingId: string, photographerId: string): Promise<boolean> {
  const booking = await d.store.booking(bookingId)
  if (!booking || booking.assignedPhotographerId !== photographerId) return false
  return unassign(d, booking, 'cancelledAfterAccept')
}

/** Admin: start the search again. An assigned photographer is dropped without a penalty. */
export async function redispatch(d: Deps, bookingId: string): Promise<boolean> {
  const booking = await d.store.booking(bookingId)
  if (!booking) return false
  if (booking.status === 'assigned' || booking.status === 'en_route') return unassign(d, booking, null)
  if (booking.status === 'no_match') {
    if (!(await move(d, bookingId, 'searching', { dispatchStartedAt: null, wave: 0 }))) return false
  } else if (booking.status !== 'searching') return false
  await dispatchStart(d, bookingId)
  return true
}

/** The photographers the admin can assign by hand, best first, with or without LINE or "available". */
export async function assignableCandidates(d: Deps, booking: BookingRec, all?: Candidate[]): Promise<Candidate[]> {
  return ranked((all ?? (await d.store.candidates())).filter((c) => isAssignable(booking, c)))
}

/** Admin: give a searching booking to a chosen photographer, as if they had accepted. */
export async function manualAssign(d: Deps, bookingId: string, photographerId: string, etaMinutes: number): Promise<AcceptResult | { ok: false; error: 'not_searching' | 'not_eligible' }> {
  const booking = await d.store.booking(bookingId)
  if (!booking || booking.status !== 'searching') return { ok: false, error: 'not_searching' }
  const chosen = (await assignableCandidates(d, booking)).find((c) => c.id === photographerId)
  if (!chosen) return { ok: false, error: 'not_eligible' }
  const [offer] = await d.store.addOffers(bookingId, [photographerId], Math.min(booking.wave || 1, 2), new Date(d.now()))
  return offer ? acceptOffer(d, offer.id, etaMinutes) : { ok: false, error: 'unknown_offer' }
}

async function noMatch(d: Deps, booking: BookingRec): Promise<void> {
  if (!(await move(d, booking.id, 'no_match'))) return
  await closeOtherOffers(d, booking.id, null, new Date(d.now()), false)
  // Nothing was captured, so releasing the hold means the customer pays nothing.
  try {
    await d.payments.void(booking.id)
  } catch (error) {
    await d.messenger.alertAdmin(`Could not void ${booking.reference}`, error instanceof Error ? error.message : 'unknown error')
  }
  await notifyStatus(d, booking, 'no_match')
}

/** The deadline for a photographer to check in, or null when the booking is not waiting for one. */
export function checkInDeadline(booking: BookingRec): number | null {
  if (booking.checkedInAt || (booking.status !== 'assigned' && booking.status !== 'en_route')) return null
  const grace = dispatchConfig.photographerLateGraceMs
  if (booking.mode === 'scheduled') return booking.startAt.getTime() + grace
  return booking.assignedAt ? booking.assignedAt.getTime() + (booking.etaMinutes ?? 0) * MINUTE + grace : null
}

/** A booking that someone accepted and then left keeps searching until it starts. */
async function scheduledNoMatchAt(d: Deps, booking: BookingRec): Promise<number> {
  const accepted = (await d.store.offers(booking.id)).some((offer) => offer.response === 'accepted')
  return booking.startAt.getTime() - (accepted ? 0 : dispatchConfig.scheduledNoMatchBeforeMs)
}

/** A failed renewal is raised to the admin; the booking is not cancelled. */
async function renewHold(d: Deps, booking: BookingRec): Promise<void> {
  try {
    await d.payments.renewHold(booking.id)
  } catch (error) {
    await d.messenger.alertAdmin(`Payment problem on ${booking.reference}`, `The card hold could not be renewed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

/** One pass of the scheduled job: wave 2, no-match, admin alerts, hold renewals and photographer no-shows. */
export async function tick(d: Deps): Promise<void> {
  const now = d.now()
  for (const booking of await d.store.openBookings()) {
    if (booking.status === 'searching') {
      if (!booking.dispatchStartedAt) {
        await dispatchStart(d, booking.id)
        continue
      }
      const searched = now - booking.dispatchStartedAt.getTime()
      if (booking.mode === 'now' && searched >= dispatchConfig.nowNoMatchAfterMs) {
        await noMatch(d, booking)
      } else if (booking.mode === 'scheduled' && now >= (await scheduledNoMatchAt(d, booking))) {
        await noMatch(d, booking)
      } else {
        if (booking.wave === 1 && searched >= dispatchConfig.wave2AfterMs) await sendWave2(d, booking)
        if (booking.mode === 'scheduled' && !booking.adminAlertedAt && booking.startAt.getTime() - now <= dispatchConfig.scheduledAlertBeforeMs) {
          await d.store.update(booking.id, { adminAlertedAt: new Date(now) }, ['searching'])
          await d.messenger.alertAdmin(`No photographer yet for ${booking.reference}`, `Starts ${booking.startAt.toISOString()} and nobody has accepted.`)
        }
      }
    } else {
      if (booking.mode === 'scheduled' && booking.startAt.getTime() - now <= dispatchConfig.holdRenewBeforeMs) await renewHold(d, booking)
      const deadline = checkInDeadline(booking)
      // Without LINE the photographer cannot check in: the admin runs the job, so it is never dropped automatically.
      if (deadline !== null && now > deadline && (await d.store.channelOf(booking.assignedPhotographerId!))) await unassign(d, booking, 'noShowByPhotographer')
    }
  }
}

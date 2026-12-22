import assert from 'node:assert/strict'
import { inBookingView, inReadinessView, isTestAccount } from '../src/lib/adminViews.ts'
import { dispatchAction } from '../netlify/functions/adminDispatchApi.ts'
import {
  acceptOffer, arriveBooking, completeBooking, customerNoShow, declineOffer, dispatchConfig, dispatchStart, enRoute, isEligible, photographerArrived, photographerAtLocation,
  photographerCancels, ranked, retryPayment, tick,
  type BookingRec, type Candidate, type Deps, type Messenger, type Offer, type Payments, type Reliability, type Store,
} from '../netlify/functions/dispatchEngine.ts'

const MIN = 60_000
const HOUR = 60 * MIN
let clock = Date.UTC(2026, 11, 20, 3, 0, 0)

const zero = (): Reliability => ({ accepted: 0, declined: 0, ignored: 0, cancelledAfterAccept: 0, noShowByPhotographer: 0 })
const photographer = (id: number, extra: Partial<Candidate> = {}): Candidate => ({
  id: String(id), name: `P${id}`, phone: '+66800000000', location: 'Chaweng', active: true, rating: 4, services: ['phone', 'drone'],
  available: true, channel: null, language: 'both', payoutReady: true, reliability: zero(), busy: [], ...extra,
})
const booking = (extra: Partial<BookingRec> = {}): BookingRec => ({
  id: '1', reference: 'TF-4821', status: 'searching', mode: 'now', service: 'drone', hours: 2, photographerPay: null, startAt: new Date(clock), regionName: 'Koh Samui', country: 'Thailand',
  lat: 9.55, lng: 100.03, placeName: 'Chaweng Beach', notes: 'By the pier', customerName: 'Tess Traveler', customerPhone: '+66 81 234 5678', customerToken: 'tok',
  pushToken: null, pin: '7391', assignedPhotographerId: null, assignedAt: null, etaMinutes: null, checkedInAt: null, sessionStartedAt: null, checkedInLat: null, checkedInLng: null, checkInUnverified: false, pinAttempts: 0,
  dispatchStartedAt: null, wave: 0, adminAlertedAt: null, ...extra,
})

function world(bookings: BookingRec[], people: Candidate[], options: { linked?: (c: Candidate) => boolean; captureFails?: boolean } = {}) {
  const store = { bookings: new Map(bookings.map((b) => [b.id, b])), offers: [] as Offer[], people }
  const log = { sent: [] as string[], assignments: [] as { to: string; text: string }[], taken: [] as string[], customer: [] as string[], admin: [] as string[], captured: [] as (number | undefined)[], voided: 0, ledger: [] as string[] }
  const api: Store = {
    async booking(id) { const b = store.bookings.get(id); return b ? { ...b } : null },
    async update(id, patch, whileStatus) {
      const b = store.bookings.get(id)
      if (!b || (whileStatus && !whileStatus.includes(b.status))) return false
      Object.assign(b, patch)
      return true
    },
    // No await between the check and the write, like the single UPDATE ... WHERE in SQL.
    async claim(bookingId, photographerId, eta, at) {
      const b = store.bookings.get(bookingId)
      if (!b || b.status !== 'searching' || b.assignedPhotographerId) return false
      Object.assign(b, { status: 'assigned', assignedPhotographerId: photographerId, etaMinutes: eta, assignedAt: at })
      return true
    },
    async candidates() {
      return store.people.map((p) => ({
        ...p,
        busy: [...store.bookings.values()].filter((b) => b.assignedPhotographerId === p.id && ['assigned', 'en_route', 'in_progress'].includes(b.status)).map((b) => ({ start: b.startAt, hours: b.hours })),
      }))
    },
    async offers(bookingId) { return store.offers.filter((o) => o.bookingId === bookingId).map((o) => ({ ...o })) },
    async offer(id) { const o = store.offers.find((item) => item.id === id); return o ? { ...o } : null },
    async addOffers(bookingId, ids, wave, at) {
      return ids.map((photographerId) => {
        const offer: Offer = { id: String(store.offers.length + 1), bookingId, photographerId, wave, sentAt: at, respondedAt: null, response: null, etaMinutes: null }
        store.offers.push(offer)
        return { ...offer }
      })
    },
    async respond(offerId, response, at, eta) {
      const o = store.offers.find((item) => item.id === offerId)
      if (o && !o.response) Object.assign(o, { response, respondedAt: at, etaMinutes: eta ?? null })
    },
    async bump(id, field) { const person = store.people.find((p) => p.id === id); if (person) person.reliability[field] += 1 },
    async openBookings() { return [...store.bookings.values()].filter((b) => ['searching', 'assigned', 'en_route'].includes(b.status)).map((b) => ({ ...b })) },
  }
  const messenger: Messenger = {
    name: 'test',
    isLinked: (c) => (options.linked ? options.linked(c as Candidate) : true),
    async sendOffer(to) { log.sent.push(to.id) },
    async sendAssignment(to, b, details) { log.assignments.push({ to: to.id, text: JSON.stringify({ b, details }) }) },
    async sendTaken(to) { log.taken.push(to.id) },
    async notifyCustomer(_b, event) { log.customer.push(event) },
    async alertAdmin(subject) { log.admin.push(subject) },
  }
  const payments: Payments = {
    async capture(_id, amount) {
      if (options.captureFails) throw new Error('hold expired')
      log.captured.push(amount)
    },
    async void() { log.voided += 1 },
    async noShowFee() { return 1500 },
    async ledger(id, kind) { log.ledger.push(`${id}:${kind}`) },
  }
  const deps: Deps = { store: api, messenger, payments, now: () => clock }
  return { store, log, deps }
}

// ---- Eligibility ----
const messengerOf = (linked = true): Messenger => ({ name: 't', isLinked: () => linked } as Messenger)
const b0 = booking()
assert.equal(isEligible(b0, photographer(1), messengerOf()), true)
assert.equal(isEligible(b0, photographer(1, { active: false }), messengerOf()), false)
assert.equal(isEligible(b0, photographer(1, { payoutReady: false }), messengerOf()), true, 'payout details are no longer needed for offers')
assert.equal(isEligible(b0, photographer(1, { location: 'Phuket' }), messengerOf()), false)
assert.equal(isEligible(b0, photographer(1, { location: 'Lamai' }), messengerOf()), true, 'Samui areas share a region')
assert.equal(isEligible(b0, photographer(1, { location: '' }), messengerOf()), true, 'temporary unplaced rule')
for (const name of ['Koh Phangan', 'Koh Tao']) assert.equal(isEligible({ ...b0, regionName: name }, photographer(1, { location: '' }), messengerOf()), true, `unplaced in ${name}`)
for (const name of ['Phuket', 'Bangkok']) assert.equal(isEligible({ ...b0, regionName: name }, photographer(1, { location: '' }), messengerOf()), false, `unplaced not in ${name}`)
assert.equal(isEligible({ ...b0, regionName: 'Koh Tao' }, photographer(1, { location: 'Koh Tao' }), messengerOf()), true)
assert.equal(isEligible({ ...b0, regionName: 'Koh Tao' }, photographer(1, { location: 'Chaweng' }), messengerOf()), false)
assert.equal(isEligible({ ...b0, country: 'Israel' }, photographer(1, { location: '' }), messengerOf()), false)
assert.equal(isEligible(b0, photographer(1, { services: ['phone'] }), messengerOf()), false)
assert.equal(isEligible(b0, photographer(1), messengerOf(false)), false)
assert.equal(isEligible(b0, photographer(1, { available: false }), messengerOf()), false)
assert.equal(isEligible({ ...b0, mode: 'scheduled', startAt: new Date(clock + 5 * HOUR) }, photographer(1, { available: false }), messengerOf()), true, 'scheduled ignores available')
const busy = photographer(1, { busy: [{ start: new Date(clock + 10 * HOUR), hours: 2 }] })
const sched = (hoursFromNow: number) => booking({ mode: 'scheduled', startAt: new Date(clock + hoursFromNow * HOUR) })
assert.equal(isEligible(sched(10), busy, messengerOf()), false)
assert.equal(isEligible(sched(7.5), busy, messengerOf()), false, 'ends 2h + 1h buffer before, still overlaps')
assert.equal(isEligible(sched(6.9), busy, messengerOf()), true)
assert.equal(isEligible(sched(13.1), busy, messengerOf()), true, 'after 10h + 2h + 1h')
assert.equal(isEligible(sched(12.5), busy, messengerOf()), false)

// Ranking: rating, then reliability, then id.
const order = ranked([
  photographer(3, { rating: 4, reliability: { ...zero(), declined: 2 } }),
  photographer(2, { rating: 5, reliability: { ...zero(), noShowByPhotographer: 2 } }),
  photographer(1, { rating: 5 }),
  photographer(4, { rating: 4, reliability: { ...zero(), accepted: 5 } }),
]).map((c) => c.id)
assert.deepEqual(order, ['1', '2', '4', '3'])

// ---- Waves ----
{
  const people = Array.from({ length: 8 }, (_, i) => photographer(i + 1, { rating: 5 - i * 0.1 }))
  people.push(photographer(9, { active: false }), photographer(10, { location: 'Phuket' }))
  const w = world([booking()], people)
  assert.deepEqual(await dispatchStart(w.deps, '1'), { offered: 5 })
  assert.deepEqual(w.log.sent, ['1', '2', '3', '4', '5'])
  clock += 2 * MIN - 1
  await tick(w.deps)
  assert.equal(w.log.sent.length, 5)
  clock += 1
  await tick(w.deps)
  assert.deepEqual(w.log.sent.slice(5), ['6', '7', '8'])
  assert.equal(w.store.bookings.get('1')!.wave, 2)
  await tick(w.deps)
  assert.equal(w.log.sent.length, 8, 'wave 2 is sent once')
}

// ---- Double accept ----
let w = world([booking()], [photographer(1), photographer(2), photographer(3)])
await dispatchStart(w.deps, '1')
let results = await Promise.all([acceptOffer(w.deps, '1', 12), acceptOffer(w.deps, '2', 8)])
assert.deepEqual(results.map((r) => r.ok), [true, false])
assert.equal(w.store.bookings.get('1')!.assignedPhotographerId, '1')
assert.equal(w.store.bookings.get('1')!.status, 'assigned')
assert.equal(w.store.bookings.get('1')!.etaMinutes, 12)
assert.deepEqual(results[1], { ok: false, error: 'taken' })
assert.deepEqual(w.log.taken.sort(), ['3'], 'the pending offer is told it is taken')
assert.equal(w.log.assignments.length, 1)
assert.equal(w.log.assignments[0]!.text.includes('7391'), false, 'the PIN is never sent')
assert.ok(w.log.assignments[0]!.text.includes('Tess') && w.log.assignments[0]!.text.includes('wa.me/66812345678'))
assert.equal(w.log.assignments[0]!.text.includes('Traveler'), false)
assert.deepEqual(w.log.captured, [], 'nothing is captured at accept')
assert.deepEqual(w.log.customer, ['assigned'])
assert.equal(w.store.people[0]!.reliability.accepted, 1)
assert.deepEqual(await acceptOffer(w.deps, '1', 5), { ok: false, error: 'already_answered' })
assert.deepEqual(await acceptOffer(w.deps, '3', 0), { ok: false, error: 'bad_eta' })
assert.equal(await declineOffer(w.deps, '3'), false)

w = world([booking()], [photographer(1), photographer(2)])
await dispatchStart(w.deps, '1')
assert.equal(await declineOffer(w.deps, '1'), true)
assert.equal(w.store.people[0]!.reliability.declined, 1)

// ---- Arrival, PIN and capture ----
async function assigned(options = {}, extra: Partial<BookingRec> = {}) {
  const world1 = world([booking(extra)], [photographer(1), photographer(2)], options)
  await dispatchStart(world1.deps, '1')
  await acceptOffer(world1.deps, '1', 10)
  return world1
}
w = await assigned()
assert.deepEqual(await arriveBooking(w.deps, '1', '1', '7391'), { ok: false, error: 'not_allowed' }, 'not en route yet')
assert.equal(await enRoute(w.deps, '1'), true)
assert.deepEqual(await arriveBooking(w.deps, '1', '2', '7391'), { ok: false, error: 'not_allowed' }, 'wrong photographer')
assert.deepEqual(await arriveBooking(w.deps, '1', '1', '0000'), { ok: false, error: 'wrong_pin', attemptsLeft: 4 })
assert.equal(w.log.captured.length, 0)
assert.deepEqual(await arriveBooking(w.deps, '1', '1', '7391'), { ok: true })
assert.deepEqual(w.log.captured, [undefined], 'the full amount is captured')
assert.equal(w.store.bookings.get('1')!.status, 'in_progress')
assert.equal(await completeBooking(w.deps, '1'), true)
assert.equal(w.store.bookings.get('1')!.status, 'completed')
assert.deepEqual(w.log.ledger, ['1:job'])
assert.equal(await completeBooking(w.deps, '1'), false)
assert.deepEqual(w.log.ledger, ['1:job'], 'no second entry')

w = await assigned()
await enRoute(w.deps, '1')
for (let i = 4; i >= 0; i -= 1) assert.deepEqual(await arriveBooking(w.deps, '1', '1', '1111'), { ok: false, error: 'wrong_pin', attemptsLeft: i })
assert.deepEqual(await arriveBooking(w.deps, '1', '1', '7391'), { ok: false, error: 'locked' })
assert.ok(w.log.admin.some((subject) => subject.includes('PIN locked')))

w = await assigned({ captureFails: true })
await enRoute(w.deps, '1')
assert.deepEqual(await arriveBooking(w.deps, '1', '1', '7391'), { ok: false, error: 'payment_issue' })
assert.equal(w.store.bookings.get('1')!.status, 'payment_issue')
assert.ok(w.log.admin.some((subject) => subject.includes('Payment issue')))
assert.deepEqual(await retryPayment(w.deps, '1'), { ok: false, error: 'payment_issue' })
w.deps.payments.capture = async () => {}
assert.deepEqual(await retryPayment(w.deps, '1'), { ok: true })
assert.equal(w.store.bookings.get('1')!.status, 'in_progress')

// ---- Check-in and customer no-show ----
w = await assigned()
assert.deepEqual(await customerNoShow(w.deps, '1'), { ok: false, error: 'not_allowed' }, 'not en route')
await enRoute(w.deps, '1')
assert.equal((await photographerAtLocation(w.deps, '1', 9.5535, 100.03)).within, false, 'about 390 m away')
assert.equal(w.store.bookings.get('1')!.checkedInAt, null)
assert.deepEqual(await customerNoShow(w.deps, '1'), { ok: false, error: 'not_allowed' }, 'no check-in yet')
const near = await photographerAtLocation(w.deps, '1', 9.5508, 100.03)
assert.equal(near.within, true)
assert.ok(near.distanceMeters! < 300)
const firstCheckIn = w.store.bookings.get('1')!.checkedInAt
clock += 14 * MIN
assert.deepEqual(await customerNoShow(w.deps, '1'), { ok: false, error: 'too_early' })
await photographerAtLocation(w.deps, '1', 9.5508, 100.03)
assert.equal(w.store.bookings.get('1')!.checkedInAt, firstCheckIn, 'the first check-in is kept')
clock += MIN
assert.deepEqual(await customerNoShow(w.deps, '1'), { ok: true, fee: 1500 })
assert.deepEqual(w.log.captured, [1500])
assert.equal(w.store.bookings.get('1')!.status, 'completed_no_show')
assert.deepEqual(w.log.ledger, ['1:no_show'])

w = await assigned()
await enRoute(w.deps, '1')
await photographerAtLocation(w.deps, '1', 9.55, 100.03)
clock += 20 * MIN
await arriveBooking(w.deps, '1', '1', '7391')
assert.deepEqual(await customerNoShow(w.deps, '1'), { ok: false, error: 'not_allowed' }, 'not after the PIN was used')

// ---- No-GPS bookings: check-in is accepted, flagged unverified ----
w = await assigned({}, { lat: null, lng: null })
await enRoute(w.deps, '1')
const shared = await photographerAtLocation(w.deps, '1', 9.6, 100.1)
assert.deepEqual(shared, { within: true, distanceMeters: null, unverified: true })
const noGps = w.store.bookings.get('1')!
assert.ok(noGps.checkedInAt)
assert.deepEqual([noGps.checkedInLat, noGps.checkedInLng, noGps.checkInUnverified], [9.6, 100.1, true])
clock += 14 * MIN
assert.deepEqual(await customerNoShow(w.deps, '1'), { ok: false, error: 'too_early' })
clock += MIN
assert.deepEqual(await customerNoShow(w.deps, '1'), { ok: true, fee: 1500 }, 'customer no-show works like GPS bookings')
assert.equal(w.store.bookings.get('1')!.status, 'completed_no_show')
// A GPS booking is still verified and keeps its distance check.
w = await assigned()
await enRoute(w.deps, '1')
assert.equal((await photographerAtLocation(w.deps, '1', 9.6, 100.1)).within, false)
await photographerAtLocation(w.deps, '1', 9.5508, 100.03)
assert.equal(w.store.bookings.get('1')!.checkInUnverified, false)

// Photographer no-show: a check-in or a correct PIN counts as arrival, even without GPS.
w = await assigned({}, { lat: null, lng: null })
await enRoute(w.deps, '1')
await photographerAtLocation(w.deps, '1', 9.6, 100.1)
clock += 3 * HOUR
await tick(w.deps)
assert.equal(w.store.bookings.get('1')!.status, 'en_route', 'checked in, so not a photographer no-show')
w = await assigned({}, { lat: null, lng: null })
await enRoute(w.deps, '1')
assert.deepEqual(await arriveBooking(w.deps, '1', '1', '7391'), { ok: true })
assert.ok(w.store.bookings.get('1')!.checkedInAt, 'the PIN is recorded as arrival')
clock += 3 * HOUR
await tick(w.deps)
assert.equal(w.store.bookings.get('1')!.status, 'in_progress')
w = await assigned({}, { lat: null, lng: null })
await enRoute(w.deps, '1')
clock += 3 * HOUR
await tick(w.deps)
assert.notEqual(w.store.bookings.get('1')!.assignedPhotographerId, '1', 'no check-in and no PIN is still a photographer no-show')

// ---- Photographer drops out and re-dispatch ----
w = await assigned()
assert.equal(await photographerCancels(w.deps, '1', '2'), false, 'only the assigned photographer')
w.log.sent.length = 0
assert.equal(await photographerCancels(w.deps, '1', '1'), true)
let rec = w.store.bookings.get('1')!
assert.equal(rec.status, 'searching')
assert.equal(rec.assignedPhotographerId, null)
assert.equal(rec.etaMinutes, null)
assert.equal(w.store.people[0]!.reliability.cancelledAfterAccept, 1)
assert.deepEqual(w.log.sent, ['2'], 're-offered, but not to the photographer who dropped out')
assert.ok(w.log.admin.some((subject) => subject.includes('dropped')))
assert.equal(await acceptOffer(w.deps, '1', 5).then((r) => r.ok), false, 'the old accepted offer is not reusable')
assert.equal((await acceptOffer(w.deps, String(w.store.offers.length), 6)).ok, true)
assert.equal(w.store.bookings.get('1')!.assignedPhotographerId, '2')

// Scheduled: no check-in by start + 30 min.
w = world([booking({ mode: 'scheduled', startAt: new Date(clock + 24 * HOUR) })], [photographer(1), photographer(2)])
await dispatchStart(w.deps, '1')
await acceptOffer(w.deps, '1', 15)
clock += 24 * HOUR + 30 * MIN
await tick(w.deps)
assert.equal(w.store.bookings.get('1')!.status, 'assigned')
clock += MIN
await tick(w.deps)
rec = w.store.bookings.get('1')!
assert.equal(rec.status, 'searching')
assert.equal(w.store.people[0]!.reliability.noShowByPhotographer, 1)

// "I've arrived": records the check-in time without a location, once; only for an assigned job.
w = world([booking()], [photographer(1)])
assert.equal(await photographerArrived(w.deps, '1'), false, 'not assigned yet')
await dispatchStart(w.deps, '1')
await acceptOffer(w.deps, '1', 15)
assert.equal(await photographerArrived(w.deps, '1'), true)
rec = w.store.bookings.get('1')!
assert.equal(rec.status, 'en_route')
assert.equal(rec.checkedInAt!.getTime(), clock)
clock += MIN
assert.equal(await photographerArrived(w.deps, '1'), true)
assert.equal(w.store.bookings.get('1')!.checkedInAt!.getTime(), clock - MIN, 'the first arrival time is kept')

// Scheduled: a check-in in time keeps the job.
w = world([booking({ mode: 'scheduled', startAt: new Date(clock + 24 * HOUR) })], [photographer(1)])
await dispatchStart(w.deps, '1')
await acceptOffer(w.deps, '1', 15)
await enRoute(w.deps, '1')
clock += 24 * HOUR + 10 * MIN
await photographerAtLocation(w.deps, '1', 9.55, 100.03)
clock += HOUR
await tick(w.deps)
assert.equal(w.store.bookings.get('1')!.status, 'en_route')

// Now: accept + eta + 30 min.
w = await assigned()
clock += (10 + 30) * MIN
await tick(w.deps)
assert.equal(w.store.bookings.get('1')!.status, 'assigned')
clock += MIN + 1
await tick(w.deps)
assert.equal(w.store.bookings.get('1')!.status, 'searching')

// ---- Timeouts ----
w = world([booking()], [photographer(1, { available: false })])
await dispatchStart(w.deps, '1')
assert.equal(w.log.sent.length, 0)
clock += 10 * MIN - 1
await tick(w.deps)
assert.equal(w.store.bookings.get('1')!.status, 'searching')
clock += 1
await tick(w.deps)
assert.equal(w.store.bookings.get('1')!.status, 'no_match')
assert.equal(w.log.voided, 1)
assert.deepEqual(w.log.captured, [])
assert.ok(w.log.customer.includes('no_match'))

// A re-dispatch restarts the 10 minute clock, then still ends in no_match + void.
w = await assigned()
clock += 5 * MIN
await photographerCancels(w.deps, '1', '1')
w.store.people.splice(0, 2)
clock += 9 * MIN
await tick(w.deps)
assert.equal(w.store.bookings.get('1')!.status, 'searching')
clock += 2 * MIN
await tick(w.deps)
assert.equal(w.store.bookings.get('1')!.status, 'no_match')
assert.equal(w.log.voided, 1)

// Scheduled: admin alert 6 h before start (once), no_match at start.
w = world([booking({ mode: 'scheduled', startAt: new Date(clock + 8 * HOUR) })], [])
await dispatchStart(w.deps, '1')
clock += 2 * HOUR - MIN
await tick(w.deps)
assert.equal(w.log.admin.length, 0)
clock += MIN
await tick(w.deps)
await tick(w.deps)
assert.equal(w.log.admin.filter((s) => s.includes('No photographer yet')).length, 1)
assert.equal(w.store.bookings.get('1')!.status, 'searching')
clock += 6 * HOUR
await tick(w.deps)
assert.equal(w.store.bookings.get('1')!.status, 'no_match')
assert.equal(w.log.voided, 1)

// ---- Admin "Simulate accept" with no open offer assigns the test photographer ----
const simulate = (db: unknown, deps: Deps) =>
  dispatchAction(new Request('http://x/api/admin/dispatch/1/action', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'simulate_accept' }) }), db as never, deps)
w = world([booking()], [photographer(7, { location: 'Phuket' })])
const noTester = await simulate({ async sql() { return [] } }, w.deps)
assert.equal(noTester.status, 409)
assert.match(((await noTester.json()) as { error: string }).error, /Gil Akrish \(TEST\)/)
assert.equal(w.store.bookings.get('1')!.status, 'searching')
const withTester = await simulate({ async sql() { return [{ id: '7' }] } }, w.deps)
assert.equal(withTester.status, 200, 'assigned although nobody is eligible and no offer exists')
assert.deepEqual([w.store.bookings.get('1')!.status, w.store.bookings.get('1')!.assignedPhotographerId], ['assigned', '7'])
assert.equal((await simulate({ async sql() { return [{ id: '7' }] } }, w.deps)).status, 409, 'a second accept reports an error')

assert.equal(dispatchConfig.checkInRadiusMeters, 300)
assert.ok(inBookingView('active', 'en_route') && !inBookingView('active', 'completed') && inBookingView('refund', 'refund_requested'))
assert.ok(inBookingView('cancelled', 'no_match') && inBookingView('cancelled', 'cancelled') && inBookingView('all', 'expired') && !inBookingView('cancelled', 'completed'))
assert.ok(isTestAccount('Ann (TEST)') && !isTestAccount('Ann'))
const ok = { lineLinked: true, payoutComplete: true, available: true }
assert.ok(inReadinessView('ready', ok) && !inReadinessView('ready', { ...ok, payoutComplete: false }) && inReadinessView('needs_bank', { ...ok, payoutComplete: false }))
assert.ok(inReadinessView('not_on_line', { ...ok, lineLinked: false }) && inReadinessView('unavailable', { ...ok, available: false }) && !inReadinessView('ready', undefined))
console.log('dispatch engine checks passed')

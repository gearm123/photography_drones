import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { realLineApi, lineSignatureIsValid, type LineApi, type LineMessage } from '../netlify/functions/line.ts'
import { handleLineWebhook, lineMessenger, sendReminders, type BotContext, type LineStore, type Person } from '../netlify/functions/lineBot.ts'
import { jobFlex, offerFlex } from '../netlify/functions/lineFlex.ts'
import { dispatchStart, type BookingRec, type Candidate, type Deps, type Messenger, type Offer, type Payments, type Reliability, type Store } from '../netlify/functions/dispatchEngine.ts'

const MIN = 60_000
const HOUR = 60 * MIN
let clock = Date.UTC(2026, 11, 20, 3, 0, 0)

const zero = (): Reliability => ({ accepted: 0, declined: 0, ignored: 0, cancelledAfterAccept: 0, noShowByPhotographer: 0 })
const photographer = (id: number, extra: Partial<Candidate> = {}): Candidate => ({
  id: String(id), name: `P${id}`, phone: '+66800000000', location: 'Chaweng', active: true, rating: 4, services: ['phone', 'drone'],
  available: true, channel: null, reliability: zero(), busy: [], ...extra,
})
const booking = (extra: Partial<BookingRec> = {}): BookingRec => ({
  id: '1', reference: 'TF-4821', status: 'searching', mode: 'now', service: 'drone', hours: 2, startAt: new Date(clock), regionName: 'Koh Samui', country: 'Thailand',
  lat: 9.55, lng: 100.03, placeName: 'Chaweng Beach', notes: 'By the pier', customerName: 'Tess Traveler', customerPhone: '+66 81 234 5678', customerToken: 'tok',
  pushToken: null, pin: '7391', assignedPhotographerId: null, assignedAt: null, etaMinutes: null, checkedInAt: null, checkedInLat: null, checkedInLng: null, checkInUnverified: false, pinAttempts: 0,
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


// ---- LINE test doubles ----
const SECRET = 'channel-secret'
type Sent = { kind: 'push' | 'reply'; to: string; messages: LineMessage[] }
const sent: Sent[] = []
const lineApi: LineApi = {
  async profile(id) { return id === 'UNONAME' ? null : `Name of ${id}` },
  async push(to, messages) { sent.push({ kind: 'push', to, messages }) },
  async reply(token, messages) { sent.push({ kind: 'reply', to: token, messages }) },
}
const allText = (items: Sent[]) => JSON.stringify(items.map((item) => item.messages))

function makeLineStore(people: { id: string; name: string; phone: string; user: string | null }[], jobsOf: () => BookingRec[]) {
  const seen = new Set<string>()
  const state = new Map<string, string>()
  const available = new Map<string, boolean>()
  const reminded: string[] = []
  const tokens = new Map<string, { id: string; used: boolean }>([['tok-ada-0123456789abc', { id: '1', used: false }]])
  const unlinkedUsers = new Map<string, string | null>()
  const store: LineStore = {
    async claimEvent(id) { if (seen.has(id)) return false; seen.add(id); return true },
    async byUser(user): Promise<Person | null> { const p = people.find((x) => x.user === user); return p ? { id: p.id, name: p.name } : null },
    async redeemLinkToken(token) { const hit = tokens.get(token); if (!hit || hit.used) return null; hit.used = true; const p = people.find((x) => x.id === hit.id)!; return { id: p.id, name: p.name } },
    async link(id, user) { people.find((p) => p.id === id)!.user = user; unlinkedUsers.delete(user) },
    async rememberUnlinked(user, name) { unlinkedUsers.set(user, name) },
    async unlink(id) { people.find((p) => p.id === id)!.user = null },
    async setAvailable(id, value) { available.set(id, value) },
    async getState(user) { return state.get(user) ?? null },
    async setState(user, value) { if (value === null) state.delete(user); else state.set(user, value) },
    async jobs(id) { return jobsOf().filter((job) => job.assignedPhotographerId === id && ['assigned', 'en_route', 'in_progress'].includes(job.status)) },
    async pay() { return { amount: 2600, currency: 'THB' } },
    async earnings() { return { unpaid: 5200, unpaidJobs: 2, currency: 'THB', lastPayout: { amount: 3000, paidOn: '2026-12-01', reference: 'PP-77' }, recent: [{ reference: 'TF-1', amount: 2600 }, { reference: 'TF-2', amount: 2600 }] } },
    async dueReminders(now) {
      return jobsOf().filter((job) => job.mode === 'scheduled' && job.status === 'assigned' && !reminded.includes(job.id) && job.startAt.getTime() > now && job.startAt.getTime() <= now + 2 * HOUR)
        .map((booking) => ({ booking, userId: people.find((p) => p.id === booking.assignedPhotographerId)!.user! }))
    },
    async markReminded(id) { reminded.push(id) },
  }
  return { store, available, state, reminded, tokens, unlinkedUsers }
}

const sign = (body: string) => createHmac('sha256', SECRET).update(body).digest('base64')
let eventNumber = 0
async function send(ctx: BotContext, events: Record<string, unknown>[], signature?: string) {
  const body = JSON.stringify({ events: events.map((event) => ({ webhookEventId: `e${eventNumber++}`, replyToken: `r${eventNumber}`, ...event })) })
  return handleLineWebhook(new Request('http://x/api/line-webhook', { method: 'POST', headers: { 'x-line-signature': signature ?? sign(body) }, body }), ctx)
}
const user = (id: string) => ({ type: 'user', userId: id })
const saysText = (id: string, value: string) => ({ type: 'message', source: user(id), message: { type: 'text', text: value } })
const tap = (id: string, data: string) => ({ type: 'postback', source: user(id), postback: { data } })
const at = (id: string, lat: number, lng: number) => ({ type: 'message', source: user(id), message: { type: 'location', latitude: lat, longitude: lng } })
const lastReply = () => allText([sent.filter((item) => item.kind === 'reply').at(-1)!])

// Signatures.
assert.equal(lineSignatureIsValid(SECRET, 'body', sign('body')), true)
assert.equal(lineSignatureIsValid(SECRET, 'body', sign('other')), false)
assert.equal(lineSignatureIsValid(SECRET, 'body', null), false)

// The real API client sends the bearer token to the right URLs.
{
  const calls: { url: string; auth: string | null; body: string }[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: unknown, init?: { headers?: Record<string, string>; body?: string }) => {
    calls.push({ url: String(input), auth: init?.headers?.authorization ?? null, body: String(init?.body) })
    return new Response('{}', { status: 200 })
  }) as typeof fetch
  try {
    await realLineApi('tok').push('U1', [{ type: 'text', text: 'hi' }])
    await realLineApi('tok').reply('R1', [{ type: 'text', text: 'hi' }])
  } finally {
    globalThis.fetch = realFetch
  }
  assert.deepEqual(calls.map((c) => c.url), ['https://api.line.me/v2/bot/message/push', 'https://api.line.me/v2/bot/message/reply'])
  assert.ok(calls.every((c) => c.auth === 'Bearer tok'))
  assert.ok(calls[0]!.body.includes('"to":"U1"') && calls[1]!.body.includes('"replyToken":"R1"'))
}

// ---- Flex ----
const flexButtons = (message: LineMessage) => JSON.stringify(message).match(/"data":"[^"]+"/g) ?? []
const offerNow = offerFlex(booking(), '7', { amount: 2600, currency: 'THB' })
assert.deepEqual(flexButtons(offerNow), ['"data":"a=accept&o=7&e=20"', '"data":"a=accept&o=7&e=40"', '"data":"a=accept&o=7&e=60"', '"data":"a=decline&o=7"'])
const offerText = JSON.stringify(offerNow)
assert.ok(offerText.includes('2600 THB') && offerText.includes('Chaweng Beach') && offerText.includes('2 h') && offerText.includes('งานใหม่'))
assert.deepEqual(flexButtons(offerFlex(booking({ mode: 'scheduled', startAt: new Date(clock + 5 * HOUR) }), '8', { amount: 1, currency: 'THB' })), ['"data":"a=accept&o=8&e=30"', '"data":"a=decline&o=8"'])

// ---- A whole job over LINE ----
const people = [
  { id: '1', name: 'Ada', phone: '+66 81 111 1111', user: null as string | null },
  { id: '2', name: 'Bo', phone: '+66 82 222 2222', user: 'UBO' as string | null },
  { id: '3', name: 'Cy', phone: '+66 83 333 3333', user: 'UOTHER' as string | null },
]
const candidates = [photographer(1), photographer(2)]
const w = world([booking()], candidates)
const lineStore = makeLineStore(people, () => [...w.store.bookings.values()])
const base: Messenger = w.deps.messenger
const messenger = lineMessenger(base, lineApi, lineStore.store, () => clock)
const deps: Deps = { ...w.deps, messenger }
const ctx: BotContext = { secret: SECRET, line: lineApi, store: lineStore.store, deps }

assert.equal((await send(ctx, [], 'bad-signature')).status, 401)

// Linking with a personal link token. There is no phone-number linking.
const WELCOME_EN = "Welcome to Tripframe! If you applied as a photographer, open the personal link we sent you — or wait, we'll link your account soon."
await send(ctx, [{ type: 'follow', source: user('UADA') }])
assert.ok(lastReply().includes(WELCOME_EN) && lastReply().includes('ยินดีต้อนรับสู่ Tripframe หากคุณสมัครเป็นช่างภาพ'))
assert.ok(!/menu/i.test(lastReply()))
assert.equal(lineStore.unlinkedUsers.get('UADA'), 'Name of UADA', 'a follower is kept with their display name')
await send(ctx, [saysText('UADA', '081-111-1111')])
assert.equal(people[0]!.user, null, 'a phone number no longer links')
assert.ok(lastReply().includes(WELCOME_EN))
await send(ctx, [saysText('UADA', 'LINK not-a-real-token-0123456')])
assert.equal(people[0]!.user, null, 'an unknown token does not link')
await send(ctx, [saysText('UNONAME', 'hello')])
assert.equal(lineStore.unlinkedUsers.get('UNONAME'), null)
await send(ctx, [saysText('UADA', 'LINK tok-ada-0123456789abc')])
assert.equal(people[0]!.user, 'UADA')
assert.ok(lastReply().includes("You're linked to Tripframe as Ada. Job offers will arrive in this chat — accept quickly to get the job.") && lastReply().includes('เชื่อมต่อบัญชีเรียบร้อยแล้ว! งานถ่ายภาพจะถูกส่งมาที่แชทนี้ โปรดตอบรับงานโดยเร็วเพื่อรับงาน'))
assert.ok(!lineStore.unlinkedUsers.has('UADA'), 'linking removes them from the unlinked list')
await send(ctx, [saysText('UOTHER2', 'LINK tok-ada-0123456789abc')])
assert.equal(people[0]!.user, 'UADA', 'a used token cannot link a second account')
assert.ok(lineStore.unlinkedUsers.has('UOTHER2'))
{
  const before = sent.length
  await send(ctx, [saysText('UADA', 'random chatter')])
  assert.equal(sent.length, before, 'a linked photographer typing free text gets no "use the menu" reply')
}
people[1]!.user = 'UBO'

// Redelivery of the same event does nothing twice.
{
  const before = sent.length
  const body = JSON.stringify({ events: [{ webhookEventId: 'same', replyToken: 'rr', ...saysText('UADA', 'Offline') }] })
  const request = () => new Request('http://x/api/line-webhook', { method: 'POST', headers: { 'x-line-signature': sign(body) }, body })
  await handleLineWebhook(request(), ctx)
  await handleLineWebhook(request(), ctx)
  assert.equal(sent.length - before, 1)
  assert.equal(lineStore.available.get('1'), false)
}
await send(ctx, [tap('UADA', 'a=menu&m=available')])
assert.equal(lineStore.available.get('1'), true)
await send(ctx, [tap('UADA', 'a=menu&m=earnings')])
assert.ok(lastReply().includes('Unpaid balance: 5200 THB (2 jobs)') && lastReply().includes('Last payout: 3000 THB on 2026-12-01 (PP-77)') && lastReply().includes('TF-1'))

// Offers are pushed to linked photographers as Flex; the PIN is never in them.
candidates[0]!.channel = 'UADA'
candidates[1]!.channel = 'UBO'
sent.length = 0
await dispatchStart(deps, '1')
const pushes = sent.filter((item) => item.kind === 'push')
assert.deepEqual(pushes.map((p) => p.to).sort(), ['UADA', 'UBO'])
assert.equal(allText(pushes).includes('7391'), false)
assert.ok(allText(pushes).includes('a=accept&o=1&e=20'))
assert.equal(messenger.isLinked({ id: '9', channel: null }), false)

// Another photographer cannot answer an offer that is not theirs.
await send(ctx, [tap('UBO', 'a=accept&o=1&e=20')])
assert.ok(lastReply().includes('not for you'))

// First to accept gets it; the other hears "already taken" as a free reply.
sent.length = 0
await send(ctx, [tap('UADA', 'a=accept&o=1&e=40')])
assert.ok(lastReply().includes('You got it!'))
assert.equal(w.store.bookings.get('1')!.etaMinutes, 40)
const assignmentPush = sent.filter((item) => item.kind === 'push')
assert.equal(assignmentPush.length, 1, 'only the winner is pushed')
assert.ok(allText(assignmentPush).includes('wa.me/66812345678') && allText(assignmentPush).includes('google.com/maps') && allText(assignmentPush).includes('By the pier') && allText(assignmentPush).includes('Tess'))
assert.equal(allText(assignmentPush).includes('7391'), false)
assert.equal(allText(assignmentPush).includes('Traveler'), false)
await send(ctx, [tap('UBO', 'a=accept&o=2&e=20')])
assert.ok(lastReply().includes('Job already taken') && lastReply().includes('งานนี้มีคนรับไปแล้ว'))
assert.deepEqual(w.log.captured, [], 'nothing is captured at accept')

// On my way, I'm here, location.
await send(ctx, [tap('UADA', 'a=enroute&b=1')])
assert.equal(w.store.bookings.get('1')!.status, 'en_route')
assert.ok(lastReply().includes("I'm here"))
await send(ctx, [tap('UADA', 'a=here&b=1')])
assert.ok(lastReply().includes('"type":"location"'))
await send(ctx, [at('UADA', 9.5535, 100.03)])
assert.ok(lastReply().includes('not at the meeting point'))
assert.equal(w.store.bookings.get('1')!.checkedInAt, null)
await send(ctx, [at('UADA', 9.5508, 100.03)])
assert.ok(lastReply().includes('Checked in!'))
assert.notEqual(w.store.bookings.get('1')!.checkedInAt, null)

// "Customer didn't show" only appears 15 minutes after the check-in.
const cardNow = () => JSON.stringify(jobFlex(w.store.bookings.get('1')!, clock, 15 * MIN))
assert.equal(cardNow().includes('a=noshow'), false)
clock += 14 * MIN
await send(ctx, [tap('UADA', 'a=noshow&b=1')])
assert.ok(lastReply().includes('wait 15 minutes'))
clock += MIN
assert.ok(cardNow().includes('a=noshow&b=1') && cardNow().includes('a=pin&b=1'))

// PIN: wrong, then right; the charge happens here.
await send(ctx, [tap('UADA', 'a=pin&b=1')])
assert.equal(lineStore.state.get('UADA'), 'pin:1')
await send(ctx, [saysText('UADA', '0000')])
assert.ok(lastReply().includes('Wrong PIN. 4 attempts left'))
assert.deepEqual(w.log.captured, [])
await send(ctx, [tap('UADA', 'a=pin&b=1')])
await send(ctx, [saysText('UADA', '7391')])
assert.ok(lastReply().includes('Payment confirmed — enjoy the shoot!'))
assert.deepEqual(w.log.captured, [undefined])
assert.equal(w.store.bookings.get('1')!.status, 'in_progress')
await send(ctx, [tap('UADA', 'a=menu&m=jobs')])
assert.ok(lastReply().includes('a=done&b=1'))
await send(ctx, [tap('UBO', 'a=done&b=1')])
assert.ok(lastReply().includes('not active for you'), 'only the assigned photographer')
await send(ctx, [tap('UADA', 'a=done&b=1')])
assert.equal(w.store.bookings.get('1')!.status, 'completed')

// Customer no-show over LINE.
{
  const w2 = world([booking({ id: '2', reference: 'TF-2' })], [photographer(1, { channel: 'UADA' })])
  const store2 = makeLineStore(people, () => [...w2.store.bookings.values()])
  const ctx2: BotContext = { ...ctx, store: store2.store, deps: { ...w2.deps, messenger: lineMessenger(w2.deps.messenger, lineApi, store2.store, () => clock) } }
  await dispatchStart(ctx2.deps, '2')
  await send(ctx2, [tap('UADA', 'a=accept&o=1&e=20')])
  await send(ctx2, [tap('UADA', 'a=enroute&b=2')])
  await send(ctx2, [at('UADA', 9.55, 100.03)])
  clock += 16 * MIN
  await send(ctx2, [tap('UADA', 'a=noshow&b=2')])
  assert.ok(lastReply().includes('no-show'))
  assert.equal(w2.store.bookings.get('2')!.status, 'completed_no_show')
  assert.deepEqual(w2.log.captured, [1500])
}

// Reminders: pushed once, 2 hours before a scheduled job.
{
  const job = booking({ id: '3', reference: 'TF-3', status: 'assigned', mode: 'scheduled', startAt: new Date(clock + 3 * HOUR), assignedPhotographerId: '1' })
  const store3 = makeLineStore(people, () => [job])
  sent.length = 0
  assert.equal(await sendReminders(store3.store, lineApi, clock), 0)
  clock += HOUR + MIN
  assert.equal(await sendReminders(store3.store, lineApi, clock), 1)
  assert.equal(await sendReminders(store3.store, lineApi, clock), 0)
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.kind, 'push')
  assert.equal(sent[0]!.to, 'UADA')
  assert.ok(allText(sent).includes('within 2 hours'))
}

console.log('line messenger checks passed')

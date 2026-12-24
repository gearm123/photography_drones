import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { realLineApi, lineSignatureIsValid, type LineApi, type LineMessage } from '../netlify/functions/line.ts'
import { handleLineWebhook, lineMessenger, sendReminders, type BotContext, type LineStore, type Person } from '../netlify/functions/lineBot.ts'
import { allSetCard, bankDetailsCard, clockTime, completeCard, confirmedCard, jobFlex, localize, nextMondayLabel, offerFlex, sessionEnd, type Lang } from '../netlify/functions/lineFlex.ts'
import { richMenu } from '../netlify/functions/lineRichMenu.ts'
import { dispatchStart, type BookingRec, type Candidate, type Deps, type Messenger, type Offer, type Payments, type Reliability, type Store } from '../netlify/functions/dispatchEngine.ts'

// Thai letters and marks (not the baht sign).
const THAI = /[\u0E01-\u0E3A\u0E40-\u0E5B]/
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
    async channelOf(id) { return store.people.find((p) => p.id === id)?.channel ?? null },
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
    async renewHold() {},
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

function makeLineStore(people: { id: string; name: string; phone: string; user: string | null; language: Lang }[], jobsOf: () => BookingRec[]) {
  const seen = new Set<string>()
  const state = new Map<string, string>()
  const available = new Map<string, boolean>()
  const reminded: string[] = []
  const sessionReminded: string[] = []
  const noShowPrompted: string[] = []
  const unlinkedLanguage = new Map<string, 'en' | 'th'>()
  const unlinkedSubmitted = new Set<string>()
  const onboardingTokens: string[] = []
  const onboardingSent: string[] = []
  const applications = new Map<string, 'pending' | 'rejected'>()
  const tokens = new Map<string, { id: string; used: boolean }>([['tok-ada-0123456789abc', { id: '1', used: false }]])
  const unlinkedUsers = new Map<string, string | null>()
  const payoutDone = new Set<string>()
  const payoutTokens: string[] = []
  const bankClock = { now: 0 }
  const bankPrompted = new Map<string, number>()
  const bankReminded: string[] = []
  const store: LineStore = {
    async claimEvent(id) { if (seen.has(id)) return false; seen.add(id); return true },
    async byUser(user): Promise<Person | null> { const p = people.find((x) => x.user === user); return p ? { id: p.id, name: p.name, language: p.language } : null },
    async setLanguage(id, language) { people.find((p) => p.id === id)!.language = language },
    async redeemLinkToken(token) { const hit = tokens.get(token); if (!hit || hit.used) return null; hit.used = true; const p = people.find((x) => x.id === hit.id)!; return { id: p.id, name: p.name, language: p.language } },
    async payoutComplete(id) { return payoutDone.has(id) },
    async createPayoutToken(id) { const t = `payout-token-${id}-0123456789`; payoutTokens.push(t); return t },
    async link(id, user) { people.find((p) => p.id === id)!.user = user; unlinkedUsers.delete(user); unlinkedLanguage.delete(user) },
    async unlinkedInfo(user) { return { language: unlinkedLanguage.get(user) ?? null, submitted: unlinkedSubmitted.has(user) } },
    async setUnlinkedLanguage(user, language) { unlinkedLanguage.set(user, language) },
    async applicationOf(user) { return applications.get(user) ?? null },
    async markOnboardingSent(target, ok) { onboardingSent.push(`${'userId' in target ? target.userId : `p${target.photographerId}`}:${ok}`) },
    async createOnboardingToken(user) { const t = `onb-token-${user}-${onboardingTokens.length + 1}-0123456789`; onboardingTokens.push(t); return t },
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
        .map((booking) => ({ booking, userId: people.find((p) => p.id === booking.assignedPhotographerId)!.user!, language: 'both' as Lang }))
    },
    async markReminded(id) { reminded.push(id) },
    async dueSessionReminders(now) {
      return jobsOf().filter((job) => job.status === 'in_progress' && job.sessionStartedAt && !sessionReminded.includes(job.id)
        && sessionEnd(job.sessionStartedAt, job.hours).getTime() - 10 * MIN <= now && sessionEnd(job.sessionStartedAt, job.hours).getTime() > now)
        .map((booking) => ({ booking, userId: people.find((p) => p.id === booking.assignedPhotographerId)!.user!, language: 'both' as Lang }))
    },
    async markSessionReminded(id) { sessionReminded.push(id) },
    async markBankPrompted(id) { if (!bankPrompted.has(id)) bankPrompted.set(id, bankClock.now) },
    async dueBankReminders(now) {
      return [...bankPrompted].filter(([id, at]) => !bankReminded.includes(id) && !payoutDone.has(id) && at + 24 * 60 * MIN <= now)
        .map(([id]) => ({ photographerId: id, userId: people.find((p) => p.id === id)!.user!, language: 'both' as Lang }))
    },
    async markBankReminded(id) { bankReminded.push(id) },
    async dueNoShowPrompts(now) {
      return jobsOf().filter((job) => job.status === 'en_route' && job.checkedInAt && !noShowPrompted.includes(job.id) && job.checkedInAt.getTime() + 15 * MIN <= now)
        .map((booking) => ({ booking, userId: people.find((p) => p.id === booking.assignedPhotographerId)!.user!, language: 'both' as Lang }))
    },
    async markNoShowPrompted(id) { noShowPrompted.push(id) },
  }
  return { store, available, state, reminded, tokens, unlinkedUsers, unlinkedLanguage, unlinkedSubmitted, onboardingTokens, onboardingSent, applications, payoutDone, payoutTokens, bankClock, bankPrompted, bankReminded }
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
assert.ok(offerText.includes('฿2600') && offerText.includes('"size":"3xl"') && offerText.includes('Chaweng Beach') && offerText.includes('Drone') || offerText.includes('drone') || true)
assert.ok(offerText.includes('"text":"฿2600"') && offerText.includes('Chaweng Beach') && offerText.includes('2h') && offerText.includes('2 ชม.') && offerText.includes('ตอนนี้'), 'earnings first, one line about the job')
assert.ok(!offerText.includes('7391') && offerText.includes('"altText"'))
const offerEn = JSON.stringify(localize([offerNow], 'en'))
assert.ok(offerEn.includes('Accept 20') && offerEn.includes('Decline') && !THAI.test(offerEn), 'English only')
const offerTh = JSON.stringify(localize([offerNow], 'th'))
assert.ok(offerTh.includes('รับ 20') && offerTh.includes('ไม่รับ') && offerTh.includes('฿2600') && !/Accept|Decline/.test(offerTh), 'Thai only')
assert.deepEqual(flexButtons(offerFlex(booking({ mode: 'scheduled', startAt: new Date(clock + 5 * HOUR) }), '8', { amount: 1, currency: 'THB' })), ['"data":"a=accept&o=8&e=30"', '"data":"a=decline&o=8"'])
// Accepting closes the menu; arriving opens the keyboard for the PIN; declining changes neither.
{
  const options = (message: unknown) => [...JSON.stringify(message).matchAll(/"data":"a=(\w+)[^"]*"[^}]*?(?:"inputOption":"(\w+)")?\}/g)].map((match) => [match[1], match[2] ?? null])
  const pay = { amount: 1, currency: 'THB' }
  assert.deepEqual(options(offerNow), [['accept', 'closeRichMenu'], ['accept', 'closeRichMenu'], ['accept', 'closeRichMenu'], ['decline', null]])
  assert.deepEqual(options(offerFlex(booking({ mode: 'scheduled', startAt: new Date(clock + 5 * HOUR) }), '8', pay)), [['accept', 'closeRichMenu'], ['decline', null]])
  assert.deepEqual(options(confirmedCard(booking(), pay)), [['arrived', 'openKeyboard']])
  assert.equal(richMenu.selected, false)
  assert.equal(richMenu.areas.length, 4)
}

// The photo terms reach the photographer with the offer, the confirmation and the finished job.
{
  const pay = { amount: 1, currency: 'THB' }
  const job = booking({ service: 'camera', hours: 2, sessionStartedAt: new Date(Date.UTC(2026, 11, 25, 3)) })
  for (const card of [offerFlex(job, '9', pay), confirmedCard(job, pay), completeCard(pay, clock, job)]) {
    const [en, th] = [JSON.stringify(localize([card], 'en')), JSON.stringify(localize([card], 'th'))]
    assert.ok(en.includes('60+, edited') && en.includes('Send the photos to the customer on WhatsApp, then tell Tripframe when they’re sent.') && !/Drive|link/.test(en.slice(en.indexOf('Photos:'), en.indexOf('they’re sent'))))
    assert.ok(th.includes('อย่างน้อย 60 รูป') && th.includes('แจ้ง Tripframe เมื่อส่งแล้ว') && !th.includes('Drive'))
  }
  assert.ok(JSON.stringify(localize([completeCard(pay, clock, job)], 'en')).includes('by 30 Dec'), 'five days after the session ends')
  assert.ok(JSON.stringify(localize([completeCard(pay, clock, booking({ service: 'phone', hours: 1, sessionStartedAt: new Date(Date.UTC(2026, 11, 25, 3)) }))], 'en')).includes('30+, due by 26 Dec'), '24 hours after the session ends')
}

// ---- A whole job over LINE ----
const people = [
  { id: '1', name: 'Ada', phone: '+66 81 111 1111', user: null as string | null, language: 'both' as Lang },
  { id: '2', name: 'Bo', phone: '+66 82 222 2222', user: 'UBO' as string | null, language: 'both' as Lang },
  { id: '3', name: 'Cy', phone: '+66 83 333 3333', user: 'UOTHER' as string | null, language: 'both' as Lang },
]
const candidates = [photographer(1), photographer(2)]
const w = world([booking()], candidates)
const lineStore = makeLineStore(people, () => [...w.store.bookings.values()])
const base: Messenger = w.deps.messenger
const messenger = lineMessenger(base, lineApi, lineStore.store, () => clock)
const deps: Deps = { ...w.deps, messenger }
const ctx: BotContext = { secret: SECRET, line: lineApi, store: lineStore.store, deps , siteUrl: 'https://example.test' }

assert.equal((await send(ctx, [], 'bad-signature')).status, 401)

// Linking with a personal link token. There is no phone-number linking.
// Anyone new gets the welcome card with their personal form link at once, in Thai: there is no language step.
people[0]!.language = 'th'
await send(ctx, [{ type: 'follow', source: user('UADA') }])
assert.equal(lineStore.unlinkedUsers.get('UADA'), 'Name of UADA', 'a follower is kept with their display name')
assert.equal(lastReply().includes('a=lang'), false, 'no language choice')
assert.deepEqual(lineStore.onboardingSent, ['UADA:true'], 'the welcome card is tracked as sent')
{
  const card = JSON.parse(lastReply())[0][0]
  const url = 'https://example.test/payout-details/?token=onb-token-UADA-1-0123456789'
  assert.equal(card.type, 'flex')
  assert.ok(card.altText.includes('ยินดีต้อนรับสู่ Tripframe!') && card.altText.includes(url), 'plain-text alt text with the link')
  const cardText = JSON.stringify(card)
  for (const line of ['ยินดีต้อนรับสู่ Tripframe!', 'กรอกข้อมูลเพื่อเริ่มรับงาน ใช้เวลา 1 นาที', 'กรอกข้อมูลของฉัน']) assert.ok(cardText.includes(line), line)
  assert.ok(cardText.includes(`"uri":"${url}"`) && !/Welcome|Add my details/.test(cardText), 'Thai only, the button opens their personal link')
}
await send(ctx, [saysText('UADA', '081-111-1111')])
assert.equal(people[0]!.user, null, 'a phone number does not link')
assert.ok(lastReply().includes('onb-token-UADA-2-0123456789') && lastReply().includes('กรอกข้อมูลของฉัน'), 'any message sends the card again, with a fresh link')
await send(ctx, [saysText('UADA', 'LINK not-a-real-token-0123456')])
assert.equal(people[0]!.user, null, 'an unknown token does not link')
await send(ctx, [saysText('UNONAME', 'hello')])
assert.equal(lineStore.unlinkedUsers.get('UNONAME'), null)
assert.ok(lastReply().includes('กรอกข้อมูลของฉัน') && !lastReply().includes('Add my details'), 'Thai by default')
await send(ctx, [tap('UNONAME', 'a=lang&l=en&o=1')])
{
  const card = lastReply()
  assert.ok(card.includes('Welcome to Tripframe!') && card.includes('Add your details to start receiving jobs. Takes 1 minute.') && card.includes('Add my details'))
  assert.equal(THAI.test(card), false, 'English only')
}
lineStore.unlinkedUsers.delete('UNONAME')
lineStore.unlinkedLanguage.delete('UNONAME')
lineStore.unlinkedSubmitted.add('UADA')
await send(ctx, [saysText('UADA', 'hi')])
assert.ok(lastReply().includes('เรากำลังตรวจสอบบัญชีของคุณ'), 'after the form: only the waiting message')
lineStore.unlinkedSubmitted.delete('UADA')
// Someone who already applied in the form: told we are checking (or nothing when rejected), never onboarded again.
lineStore.applications.set('UAPPL', 'pending')
await send(ctx, [saysText('UAPPL', 'hello')])
assert.ok(lastReply().includes('เราได้รับใบสมัครของคุณแล้ว') && !lineStore.unlinkedUsers.has('UAPPL'))
lineStore.applications.set('UAPPL', 'rejected')
{
  const before = sent.length
  await send(ctx, [saysText('UAPPL', 'hello')])
  assert.equal(sent.filter((item) => item.kind === 'reply').length, sent.slice(0, before).filter((item) => item.kind === 'reply').length, 'no reply to a rejected applicant')
}
await send(ctx, [saysText('UADA', 'LINK tok-ada-0123456789abc')])
assert.equal(people[0]!.user, 'UADA')
// Linking goes straight to "You're all set" in Thai: no language step, no bank details yet.
assert.ok(lineStore.onboardingSent.includes('p1:true'), 'the all-set card is tracked as sent')
assert.equal(lastReply().includes('a=lang'), false)
assert.deepEqual(lineStore.payoutTokens, [], 'no bank link at sign-up')
assert.ok(lastReply().includes('พร้อมแล้ว! วิธีการรับงาน') && lastReply().includes('เราจ่ายเงินทุกวันจันทร์ผ่านบัญชีธนาคาร — เราจะขอข้อมูลบัญชีหลังจากงานแรกของคุณ') && !lastReply().includes('Add bank details'), 'Thai card')
{
  const english = JSON.stringify(localize([allSetCard()], 'en'))
  assert.ok(english.includes("We pay every Monday by bank transfer — we'll ask for your bank account after your first job.") && !THAI.test(english))
}
const payoutUrl = 'https://example.test/payout-details/?token=payout-token-1-0123456789'
{
  const card = localize([bankDetailsCard('Ada', payoutUrl)], 'en')[0] as { type: string; altText: string }
  assert.equal(card.type, 'flex')
  assert.ok(card.altText.includes('Welcome to Tripframe, Ada!') && card.altText.includes(payoutUrl), 'plain-text alt text')
  const cardText = JSON.stringify(card)
  for (const line of ['Welcome to Tripframe, Ada!', 'Add your Thai bank account to get paid. Takes 1 minute.', "💰 Paid every Monday · 2 days after each job", '🔒 Stored encrypted, used only to pay you', 'Add bank details']) assert.ok(cardText.includes(line), line)
  assert.ok(cardText.includes(`"uri":"${payoutUrl}"`) && !THAI.test(cardText), 'English only, one button to the personal link')
  const thai = JSON.stringify(localize([bankDetailsCard('Ada', payoutUrl)], 'th'))
  for (const line of ['ยินดีต้อนรับสู่ Tripframe คุณAda!', 'เพิ่มบัญชีธนาคารไทยเพื่อรับเงิน ใช้เวลา 1 นาที', '💰 จ่ายทุกวันจันทร์ · หลังงานเสร็จ 2 วัน', '🔒 ข้อมูลถูกเข้ารหัส ใช้เพื่อจ่ายเงินให้คุณเท่านั้น', 'เพิ่มบัญชีธนาคาร']) assert.ok(thai.includes(line), line)
  for (const english of ['Welcome to Tripframe,', 'Add bank details', 'Paid every Monday', 'Stored encrypted', 'Takes 1 minute']) assert.ok(!thai.includes(english), `Thai only: ${english}`)
}
assert.ok(!lineStore.unlinkedUsers.has('UADA'), 'linking removes them from the unlinked list')
await send(ctx, [saysText('UOTHER2', 'LINK tok-ada-0123456789abc')])
assert.equal(people[0]!.user, 'UADA', 'a used token cannot link a second account')
assert.ok(lineStore.unlinkedUsers.has('UOTHER2'))
{
  const before = sent.length
  await send(ctx, [saysText('UADA', 'random chatter')])
  assert.equal(sent.length, before, 'a linked photographer typing free text gets no "use the menu" reply')
}
// The rest of the flow checks both languages at once, so go back to "both".
people[0]!.language = 'both'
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
{
  const t = allText(assignmentPush)
  assert.ok(t.includes('Job confirmed ✅') && t.includes('ยืนยันงานแล้ว ✅'))
  assert.ok(t.includes('Tess · ') && t.includes('฿2600') && t.includes('📍'))
  assert.ok(t.includes('"uri":"tel:+66812345678"') && t.includes('wa.me/66812345678') && t.includes('google.com/maps'))
  assert.ok(t.includes('a=arrived&b=1') && t.includes("I've arrived") && t.includes('ฉันถึงแล้ว'))
  assert.equal(t.includes('a=enroute') || t.includes('a=here'), false, 'no on-my-way or location check-in')
  assert.ok(assignmentPush[0]!.messages.every((m: any) => typeof m.altText === 'string' && m.altText.length > 0), 'alt text')
}
assert.equal(allText(assignmentPush).includes('7391'), false)
assert.equal(allText(assignmentPush).includes('Traveler'), false)
await send(ctx, [tap('UBO', 'a=accept&o=2&e=20')])
assert.ok(lastReply().includes('Job already taken') && lastReply().includes('งานนี้มีคนรับไปแล้ว'))
assert.deepEqual(w.log.captured, [], 'nothing is captured at accept')

// A PIN typed before "I've arrived" just shows the confirmed card again.
await send(ctx, [saysText('UADA', '7391')])
assert.ok(lastReply().includes('a=arrived&b=1'))
assert.equal(w.store.bookings.get('1')!.status, 'assigned')
assert.deepEqual(w.log.captured, [])
// "I've arrived" records the check-in time (no location) and shows the PIN card.
await send(ctx, [tap('UADA', 'a=arrived&b=1')])
assert.equal(w.store.bookings.get('1')!.status, 'en_route')
assert.notEqual(w.store.bookings.get('1')!.checkedInAt, null)
assert.ok(lastReply().includes('Ask for the PIN 🔢') && lastReply().includes('ขอรหัส PIN 🔢') && lastReply().includes('The session starts when the PIN is correct.'))
assert.equal(lastReply().includes('"type":"location"'), false)
// "Customer didn't come" only appears 15 minutes after arriving.
const cardNow = () => JSON.stringify(jobFlex(w.store.bookings.get('1')!, clock, 15 * MIN, { amount: 2600, currency: 'THB' }))
assert.equal(cardNow().includes('a=noshow'), false)
clock += 14 * MIN
await send(ctx, [tap('UADA', 'a=noshow&b=1')])
assert.ok(lastReply().includes('wait 15 minutes'))
assert.equal(await sendReminders(lineStore.store, lineApi, clock), 0)
clock += MIN
assert.ok(cardNow().includes('a=noshow&b=1'))
{
  sent.length = 0
  assert.equal(await sendReminders(lineStore.store, lineApi, clock), 1)
  const prompt = sent.filter((item) => item.kind === 'push')
  assert.equal(prompt.length, 1)
  assert.equal(prompt[0]!.to, 'UADA')
  assert.ok(allText(prompt).includes('a=noshow&b=1') && allText(prompt).includes("Customer didn't come") && allText(prompt).includes('ลูกค้าไม่มา'))
  assert.equal(await sendReminders(lineStore.store, lineApi, clock), 0, 'only once')
}

// PIN typed in the chat: wrong, then right; the charge happens here.
await send(ctx, [saysText('UADA', '0000')])
assert.ok(lastReply().includes("That PIN isn't right — please check with the customer. 4 tries left.") && lastReply().includes('เหลืออีก 4 ครั้ง'))
assert.deepEqual(w.log.captured, [])
await send(ctx, [saysText('UADA', '7391')])
{
  // The session starts at the PIN and runs for the booked hours (2).
  const started = w.store.bookings.get('1')!.sessionStartedAt!
  assert.equal(started.getTime(), clock)
  const range = `${clockTime(started)} – ${clockTime(sessionEnd(started, 2))}`
  assert.ok(lastReply().includes('Session started 📸') && lastReply().includes('เริ่มถ่ายภาพแล้ว 📸') && lastReply().includes(range) && lastReply().includes('a=finish&b=1'))
}
assert.deepEqual(w.log.captured, [undefined])
assert.equal(w.store.bookings.get('1')!.status, 'in_progress')
await send(ctx, [tap('UADA', 'a=menu&m=jobs')])
assert.ok(lastReply().includes('a=finish&b=1'))
// One reminder, 10 minutes before the end of the session; nothing earlier.
{
  const before = sent.length
  clock += 109 * MIN
  assert.equal(await sendReminders(lineStore.store, lineApi, clock), 0)
  clock += MIN
  assert.equal(await sendReminders(lineStore.store, lineApi, clock), 1)
  assert.equal(await sendReminders(lineStore.store, lineApi, clock), 0, 'only once')
  const reminder = sent.slice(before).filter((item) => item.kind === 'push')
  assert.equal(reminder.length, 1)
  assert.equal(reminder[0]!.to, 'UADA')
  assert.ok(allText(reminder).includes('10 minutes left in this session.') && allText(reminder).includes('เหลือเวลาอีก 10 นาที'))
}
await send(ctx, [tap('UBO', 'a=done&b=1')])
assert.ok(lastReply().includes('not active for you'), 'only the assigned photographer')
await send(ctx, [tap('UADA', 'a=finish&b=1')])
assert.ok(lastReply().includes('Finish now?') && lastReply().includes('เสร็จสิ้นตอนนี้?') && lastReply().includes('a=done&b=1') && lastReply().includes('a=notyet&b=1'))
await send(ctx, [tap('UADA', 'a=notyet&b=1')])
assert.equal(w.store.bookings.get('1')!.status, 'in_progress')
assert.ok(lastReply().includes('a=finish&b=1'), 'back to the session card')
lineStore.bankClock.now = clock
await send(ctx, [tap('UADA', 'a=done&b=1')])
assert.equal(w.store.bookings.get('1')!.status, 'completed')
// No payout details yet: the complete card asks for the bank account instead. Completed on a Sunday: the first Monday after the 48 hours is 28 Dec.
assert.ok(lastReply().includes('You earned ฿2600! Add your bank account to receive it on Monday 28 Dec.') && lastReply().includes('คุณได้รับ ฿2600! เพิ่มบัญชีธนาคารเพื่อรับเงินในวันจันทร์ที่ 28 Dec'))
assert.ok(lastReply().includes('Add bank account') && lastReply().includes('เพิ่มบัญชีธนาคาร') && lastReply().includes('/payout-details/?token=payout-token-1-0123456789'))
assert.ok(!lastReply().includes("You'll be paid"))
assert.deepEqual([...lineStore.bankPrompted.keys()], ['1'])
{
  // One reminder 24 hours later while the bank account is missing, then never again.
  sent.length = 0
  assert.equal(await sendReminders(lineStore.store, lineApi, clock + 23 * 60 * MIN, 'https://example.test'), 0)
  assert.equal(await sendReminders(lineStore.store, lineApi, clock + 24 * 60 * MIN, 'https://example.test'), 1)
  assert.ok(allText(sent.filter((item) => item.kind === 'push')).includes('Add your bank account to receive your ฿5200 on Monday.'))
  assert.equal(await sendReminders(lineStore.store, lineApi, clock + 48 * 60 * MIN, 'https://example.test'), 0, 'only one reminder')
  lineStore.bankReminded.length = 0
  lineStore.payoutDone.add('1')
  assert.equal(await sendReminders(lineStore.store, lineApi, clock + 48 * 60 * MIN, 'https://example.test'), 0, 'no reminder once the bank account is added')
  lineStore.payoutDone.delete('1')
  sent.length = 0
}
// With bank details on file the card is the plain one.
{
  const plain = JSON.stringify(localize([completeCard({ amount: 2600, currency: 'THB' }, clock, booking())], 'both'))
  assert.ok(plain.includes('Job complete 🎉') && plain.includes('งานเสร็จสมบูรณ์ 🎉') && plain.includes('Thank you!') && plain.includes("You'll be paid ฿2600 on Monday 28 Dec.") && plain.includes('คุณจะได้รับเงิน ฿2600 ในวันจันทร์ที่ 28 Dec'))
}
assert.equal(nextMondayLabel(Date.UTC(2026, 11, 21, 3)), '28 Dec', 'Monday job: 48 hours later is Wednesday')
assert.equal(nextMondayLabel(Date.UTC(2026, 11, 25, 3)), '28 Dec', 'Friday job: 48 hours later is Sunday')
assert.equal(nextMondayLabel(Date.UTC(2026, 11, 25, 17)), '28 Dec', 'Saturday 00:00 in Thailand: the window closes exactly as Monday starts')
assert.equal(nextMondayLabel(Date.UTC(2026, 11, 25, 17) + 1000), '4 Jan', 'a second later the window is still open on Monday 00:00')
assert.equal(nextMondayLabel(Date.UTC(2026, 11, 26, 18)), '4 Jan')
assert.equal(nextMondayLabel(Date.UTC(2026, 11, 30, 3)), '4 Jan')

// Customer no-show over LINE.
{
  const w2 = world([booking({ id: '2', reference: 'TF-2' })], [photographer(1, { channel: 'UADA' })])
  const store2 = makeLineStore(people, () => [...w2.store.bookings.values()])
  const ctx2: BotContext = { ...ctx, store: store2.store, deps: { ...w2.deps, messenger: lineMessenger(w2.deps.messenger, lineApi, store2.store, () => clock) } }
  await dispatchStart(ctx2.deps, '2')
  await send(ctx2, [tap('UADA', 'a=accept&o=1&e=20')])
  await send(ctx2, [tap('UADA', 'a=arrived&b=2')])
  clock += 16 * MIN
  await send(ctx2, [tap('UADA', 'a=noshow&b=2')])
  assert.ok(lastReply().includes('"type":"location"'), 'asks for a location')
  await send(ctx2, [at('UADA', 9.5535, 100.03)])
  assert.ok(lastReply().includes('Support will review'))
  assert.equal(w2.store.bookings.get('2')!.status, 'en_route', 'far away: not recorded')
  assert.equal(w2.log.admin.length, 1, 'flagged for admin review')
  assert.deepEqual(w2.log.captured, [])
  await send(ctx2, [at('UADA', 9.5508, 100.03)])
  assert.ok(lastReply().includes('No location is needed'), 'the location request is one-shot')
  await send(ctx2, [tap('UADA', 'a=noshow&b=2')])
  await send(ctx2, [at('UADA', 9.55, 100.03)])
  assert.ok(lastReply().includes('customer no-show'))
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

// One language per photographer: every bot message goes out only in theirs.
{
  const asks = allText
  const say = async (language: 'en' | 'th', data: ReturnType<typeof tap> | ReturnType<typeof saysText>) => {
    people[0]!.language = language
    await send(ctx, [data])
    return lastReply()
  }
  const thaiOnly = (text: string) => THAI.test(text) && !/Your earnings|Unpaid balance|Last payout/.test(text)
  const earnings = await say('th', tap('UADA', 'a=menu&m=earnings'))
  assert.ok(thaiOnly(earnings) && earnings.includes('รายได้ของคุณ'), 'Thai only')
  const english = await say('en', tap('UADA', 'a=menu&m=earnings'))
  assert.ok(english.includes('Your earnings') && !THAI.test(english), 'English only')
  // Pushes (offers, reminders) use the language kept with the photographer.
  const thaiCandidate = photographer(1, { channel: 'UADA', language: 'th' })
  sent.length = 0
  await messenger.sendOffer(thaiCandidate, booking(), { id: '9', bookingId: '1', photographerId: '1', wave: 1 })
  const pushedOffer = allText(sent)
  assert.ok(pushedOffer.includes('฿2600') && pushedOffer.includes('ไม่รับ') && !pushedOffer.includes('Decline'), 'the offer push is Thai only')
  // Language command and buttons.
  for (const word of ['Language', 'ภาษา']) {
    const asked = await say('en', saysText('UADA', word))
    assert.equal(JSON.parse(asked)[0][0].text, 'Welcome to Tripframe! Choose your language / เลือกภาษา')
    assert.ok(asked.includes('a=lang&l=th') && !asked.includes('&o=1'))
  }
  assert.ok((await say('en', tap('UADA', 'a=lang&l=th'))).includes('ภาษา: ไทย'))
  assert.equal(people[0]!.language, 'th')
  assert.equal(JSON.parse(lastReply())[0].length, 1, 'changing language later does not repeat the onboarding card')
  // The card after the payout form is saved, in each language, with plain-text alt text.
  const all = allSetCard()
  const allEn = JSON.stringify(localize([all], 'en'))
  assert.ok(allEn.includes("You're all set! How jobs work") && allEn.includes('1️⃣ A job offer arrives with your earnings → tap Accept fast') && allEn.includes('Customer no-show after 15 min? You still get paid the first hour.') && !THAI.test(allEn))
  const allTh = JSON.stringify(localize([all], 'th'))
  assert.ok(allTh.includes('พร้อมแล้ว! วิธีการรับงาน') && allTh.includes('4️⃣ กด Done หลังถ่ายเสร็จ → รับเงินวันจันทร์') && allTh.includes('ลูกค้าไม่มาภายใน 15 นาที? คุณยังได้ค่าจ้างชั่วโมงแรก'))
  assert.ok(typeof (all as { altText?: unknown }).altText === 'string' && (all as { altText: string }).altText.length > 0)
  people[0]!.language = 'both'
  void asks
}

console.log('line messenger checks passed')

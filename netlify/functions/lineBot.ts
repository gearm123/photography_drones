// The LINE bot: the messenger that reaches photographers, and the webhook that turns taps into dispatch actions.
// Storage and the LINE API come in through LineStore and LineApi, so it is tested without either.
import {
  acceptOffer, arriveBooking, completeBooking, customerNoShow, declineOffer, dispatchConfig, photographerArrived, photographerAtLocation,
  type BookingRec, type Candidate, type Deps, type Messenger,
} from './dispatchEngine.ts'
import { lineSignatureIsValid, type LineApi, type LineMessage } from './line.ts'
import { allSetCard, bankReminderCard, both, completeCard, completeNoBankCard, jobFlex, localize, noShowCard, offerFlex, sessionCard, sessionReminder, shareLocationReply, text, welcomeCard, withQuickReply, type Lang, type Pay } from './lineFlex.ts'

/** `language` is 'th' unless they chose English; 'both' only appears in tests. */
export type Person = { id: string; name: string; language: Lang }
export type Earnings = {
  /** Earned and not yet paid out. */
  unpaid: number
  unpaidJobs: number
  currency: string
  lastPayout: { amount: number; paidOn: string; reference: string } | null
  recent: { reference: string; amount: number }[]
}

export type LineStore = {
  /** True the first time an event id is seen, false for a redelivery. */
  claimEvent(eventId: string): Promise<boolean>
  byUser(userId: string): Promise<Person | null>
  /** Saves the photographer's language for every bot message to them. */
  setLanguage(photographerId: string, language: 'en' | 'th'): Promise<void>
  /** Uses up a link token. Returns the approved photographer it belongs to, or null when it is unknown or already used. */
  redeemLinkToken(token: string): Promise<Person | null>
  /** Payout details are on file for the photographer. */
  payoutComplete(photographerId: string): Promise<boolean>
  /** A new single-use link token (7 days) for the payout form. Older unused ones stop working. */
  createPayoutToken(photographerId: string): Promise<string>
  /** What we know about a LINE user who is not linked: the language they chose and whether they sent the form. */
  unlinkedInfo(userId: string): Promise<{ language: 'en' | 'th' | null; submitted: boolean }>
  setUnlinkedLanguage(userId: string, language: 'en' | 'th'): Promise<void>
  /** The onboarding or bank-details message went out to this photographer or unlinked LINE user. */
  markOnboardingSent(target: { photographerId: string } | { userId: string }, ok: boolean): Promise<void>
  /** The status of the application this LINE user made through the form, when it is still pending or was rejected. */
  applicationOf(userId: string): Promise<'pending' | 'rejected' | null>
  /** A new single-use form link token (7 days) for the onboarding form of this LINE user. */
  createOnboardingToken(userId: string): Promise<string>
  /** Links the LINE user to the photographer and drops them from the unlinked list. */
  link(photographerId: string, userId: string): Promise<void>
  /** Notes a LINE user that is not linked to any photographer yet. */
  rememberUnlinked(userId: string, displayName: string | null): Promise<void>
  unlink(photographerId: string): Promise<void>
  setAvailable(photographerId: string, available: boolean): Promise<void>
  getState(userId: string): Promise<string | null>
  setState(userId: string, state: string | null): Promise<void>
  /** Assigned, en route and in progress jobs. */
  jobs(photographerId: string): Promise<BookingRec[]>
  pay(booking: BookingRec): Promise<Pay>
  earnings(photographerId: string): Promise<Earnings>
  /** Scheduled, assigned jobs starting within 2 hours that were not reminded yet. */
  dueReminders(now: number): Promise<{ booking: BookingRec; userId: string; language: Lang }[]>
  markReminded(bookingId: string): Promise<void>
  /** In-progress sessions that end within 10 minutes and were not reminded yet. */
  dueSessionReminders(now: number): Promise<{ booking: BookingRec; userId: string; language: Lang }[]>
  markSessionReminded(bookingId: string): Promise<void>
  /** The "add your bank account" card went out after a completed job (first time only). */
  markBankPrompted(photographerId: string): Promise<void>
  /** Linked photographers still without payout details whose bank card went out 24 hours ago or more, and who had no reminder yet. */
  dueBankReminders(now: number): Promise<{ photographerId: string; userId: string; language: Lang }[]>
  markBankReminded(photographerId: string): Promise<void>
  /** En route, arrived 15 minutes ago or more, no PIN yet, and not prompted yet. */
  dueNoShowPrompts(now: number): Promise<{ booking: BookingRec; userId: string; language: Lang }[]>
  markNoShowPrompted(bookingId: string): Promise<void>
}

// ---- The messenger ----

/** Offers, assignments and reminders are pushed. Everything else is a free reply, or goes to the base messenger. */
export function lineMessenger(base: Messenger, line: LineApi, store: Pick<LineStore, 'pay'>, now: () => number): Messenger {
  const reach = async (to: Candidate, messages: LineMessage[]) => {
    if (to.channel) await line.push(to.channel, localize(messages, to.language))
  }
  return {
    ...base,
    name: 'line',
    isLinked: (candidate) => Boolean(candidate.channel),
    async sendOffer(to, booking, offer) {
      await reach(to, [offerFlex(booking, offer.id, await store.pay(booking))])
      await base.sendOffer(to, booking, offer)
    },
    async sendAssignment(to, booking, details) {
      await reach(to, [jobFlex(booking, now(), dispatchConfig.customerNoShowAfterMs, await store.pay(booking))])
      await base.sendAssignment(to, booking, details)
    },
    // "Taken" is told as a free reply if they tap the offer; no push.
    async sendTaken(to, booking) {
      await base.sendTaken(to, booking)
    },
  }
}

/** Pushes the 2 hour reminder for scheduled jobs. Called by the scheduled job. */
export async function sendReminders(store: LineStore, line: LineApi, now: number, siteUrl = ''): Promise<number> {
  const due = await store.dueReminders(now)
  for (const { booking, userId, language } of due) {
    await line.push(userId, localize([text(both('Reminder: your job starts within 2 hours.', 'เตือนความจำ: งานของคุณเริ่มภายใน 2 ชั่วโมง')), jobFlex(booking, now, dispatchConfig.customerNoShowAfterMs, await store.pay(booking))], language))
    await store.markReminded(booking.id)
  }
  const ending = await store.dueSessionReminders(now)
  for (const { userId, language, booking } of ending) {
    await line.push(userId, localize([text(sessionReminder)], language))
    await store.markSessionReminded(booking.id)
  }
  const waiting = await store.dueNoShowPrompts(now)
  for (const { booking, userId, language } of waiting) {
    await line.push(userId, localize([noShowCard(booking)], language))
    await store.markNoShowPrompted(booking.id)
  }
  const bank = siteUrl ? await store.dueBankReminders(now) : []
  for (const { photographerId, userId, language } of bank) {
    const earned = await store.earnings(photographerId)
    await line.push(userId, localize([bankReminderCard({ amount: earned.unpaid, currency: earned.currency }, payoutLink(siteUrl, await store.createPayoutToken(photographerId)))], language))
    await store.markBankReminded(photographerId)
  }
  return due.length + ending.length + waiting.length + bank.length
}

// ---- The webhook ----

export type BotContext = {
  secret: string
  line: LineApi
  store: LineStore
  deps: Deps
  /** The public site, for the payout form link. */
  siteUrl: string
}

type LineEvent = {
  type?: string
  webhookEventId?: string
  replyToken?: string
  source?: { userId?: string }
  message?: { type?: string; text?: string; latitude?: number; longitude?: number }
  postback?: { data?: string }
}

export async function handleLineWebhook(req: Request, ctx: BotContext): Promise<Response> {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const raw = await req.text()
  if (!lineSignatureIsValid(ctx.secret, raw, req.headers.get('x-line-signature'))) return new Response('Invalid signature', { status: 401 })
  let events: LineEvent[]
  try {
    events = (JSON.parse(raw) as { events?: LineEvent[] }).events ?? []
  } catch {
    return new Response('Invalid body', { status: 400 })
  }
  for (const event of events) {
    try {
      if (event.webhookEventId && !(await ctx.store.claimEvent(event.webhookEventId))) continue
      const replies = await handleEvent(ctx, event)
      if (replies.length > 0 && event.replyToken) {
        // Everything goes out in the photographer's language. Someone who is not linked yet gets both.
        const userId = event.source?.userId
        const who = userId ? await ctx.store.byUser(userId) : null
        await ctx.line.reply(event.replyToken, localize(replies, who?.language ?? 'both'))
      }
    } catch (error) {
      // One bad event must not make LINE redeliver the whole batch.
      console.error(`line event failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
  }
  return new Response('ok', { status: 200 })
}

export const payoutLink = (siteUrl: string, token: string) => `${siteUrl.replace(/\/+$/, '')}/payout-details/?token=${encodeURIComponent(token)}`

/** Asks the photographer to pick Thai or English. Shown in both languages, because their language is not set yet. */
export const languageChooser = (onboarding: boolean): LineMessage =>
  withQuickReply('Welcome to Tripframe! Choose your language / เลือกภาษา', [
    { type: 'postback', label: 'ไทย', data: `a=lang&l=th${onboarding ? '&o=1' : ''}`, displayText: 'ไทย' },
    { type: 'postback', label: 'English', data: `a=lang&l=en${onboarding ? '&o=1' : ''}`, displayText: 'English' },
  ])

/** The card after linking: "You're all set". Bank details are asked after the first completed job. */
export async function onboardingMessage(_store?: unknown, _person?: unknown, _siteUrl?: string): Promise<LineMessage> {
  return allSetCard()
}

/** "LINK <token>", the message the personal link opens in the chat. */
const LINK_MESSAGE = /^LINK\s+([A-Za-z0-9_-]{16,64})$/i

async function handleEvent(ctx: BotContext, event: LineEvent): Promise<LineMessage[]> {
  const userId = event.source?.userId
  if (!userId) return []
  const person = await ctx.store.byUser(userId)

  if (event.type === 'follow') return person ? [text(both(`Welcome back, ${person.name}!`, `ยินดีต้อนรับกลับ ${person.name}!`))] : unlinked(ctx, userId)
  if (event.type === 'unfollow') {
    if (person) await ctx.store.setAvailable(person.id, false)
    return []
  }
  if (!person) {
    const token = event.type === 'message' && event.message?.type === 'text' ? LINK_MESSAGE.exec((event.message.text ?? '').trim())?.[1] : undefined
    const owner = token ? await ctx.store.redeemLinkToken(token) : null
    if (owner) {
      await ctx.store.link(owner.id, userId)
      // No language step: Thai by default, straight to the bank-details card (or "all set" when details are on file).
      await ctx.store.markOnboardingSent({ photographerId: owner.id }, true)
      return [await onboardingMessage(ctx.store, owner, ctx.siteUrl)]
    }
    // An old language button still works for someone who is not linked yet.
    if (event.type === 'postback') {
      const data = new URLSearchParams(event.postback?.data ?? '')
      if (data.get('a') === 'lang') {
        const language = data.get('l') === 'en' ? 'en' : 'th'
        await ctx.store.rememberUnlinked(userId, null)
        await ctx.store.setUnlinkedLanguage(userId, language)
        return unlinked(ctx, userId)
      }
    }
    return unlinked(ctx, userId)
  }

  if (event.type === 'postback') return handlePostback(ctx, person, userId, new URLSearchParams(event.postback?.data ?? ''))
  if (event.type === 'message' && event.message?.type === 'location') {
    return handleLocation(ctx, person, userId, event.message.latitude ?? NaN, event.message.longitude ?? NaN)
  }
  if (event.type === 'message' && event.message?.type === 'text') return handleText(ctx, person, (event.message.text ?? '').trim())
  return []
}

/** The welcome card with a fresh personal form link, in the person's language (both languages until they choose). */
export async function welcomeMessages(store: Pick<LineStore, 'createOnboardingToken'>, userId: string, language: 'en' | 'th' | null, siteUrl: string): Promise<LineMessage[]> {
  return localize([welcomeCard(payoutLink(siteUrl, await store.createOnboardingToken(userId)))], language ?? 'th')
}

/** Anyone who is not linked and has no valid link token: keep them for the admin, send the welcome card (Thai by default) with their form link. */
async function unlinked(ctx: BotContext, userId: string): Promise<LineMessage[]> {
  // Someone who applied through the form: wait for the decision, never start the onboarding again.
  const application = await ctx.store.applicationOf(userId)
  if (application === 'pending') return [text(both("Thanks! We've received your application and will reply here within 1–2 days.", 'ขอบคุณครับ! เราได้รับใบสมัครของคุณแล้ว จะแจ้งผลทาง LINE นี้ภายใน 1–2 วันครับ'))]
  if (application === 'rejected') return []
  const name = await ctx.line.profile?.(userId).catch(() => null)
  await ctx.store.rememberUnlinked(userId, name ?? null)
  const info = await ctx.store.unlinkedInfo(userId)
  // Already sent the form: no new link, just the reassurance.
  if (info.submitted) return localize([text(both("We're checking your account. You'll get a message here as soon as you can start receiving jobs.", 'เรากำลังตรวจสอบบัญชีของคุณ คุณจะได้รับข้อความที่นี่ทันทีเมื่อเริ่มรับงานได้'))], info.language ?? 'th')
  await ctx.store.markOnboardingSent({ userId }, true)
  return welcomeMessages(ctx.store, userId, info.language, ctx.siteUrl)
}


const MENU: Record<string, string> = {
  available: 'available', online: 'available', ว่าง: 'available',
  offline: 'offline', ออฟไลน์: 'offline',
  'my jobs': 'jobs', jobs: 'jobs', งานของฉัน: 'jobs',
  'my earnings': 'earnings', earnings: 'earnings', รายได้: 'earnings',
}

async function handleText(ctx: BotContext, person: Person, input: string): Promise<LineMessage[]> {
  // Four digits are the customer's PIN, but only once the photographer has arrived. Before that the confirmed card is shown again.
  if (/^\d{4}$/.test(input)) {
    const job = (await ctx.store.jobs(person.id)).find((item) => item.status === 'assigned' || item.status === 'en_route')
    if (job) return job.status === 'en_route' && job.checkedInAt ? enterPin(ctx, person, job.id, input) : refreshed(ctx, job.id)
  }
  if (['language', 'ภาษา', 'language / ภาษา'].includes(input.toLowerCase())) return [languageChooser(false)]
  const menu = MENU[input.toLowerCase()]
  if (menu) return handleMenu(ctx, person, menu)
  return []
}

async function handleMenu(ctx: BotContext, person: Person, menu: string): Promise<LineMessage[]> {
  if (menu === 'available' || menu === 'offline') {
    await ctx.store.setAvailable(person.id, menu === 'available')
    return [text(menu === 'available' ? both("You're available for jobs now.", 'คุณเปิดรับงานแล้ว') : both("You're offline. No instant jobs will be offered.", 'คุณออฟไลน์ ระบบจะไม่เสนองานด่วน'))]
  }
  if (menu === 'jobs') {
    const jobs = await ctx.store.jobs(person.id)
    if (jobs.length === 0) return [text(both('No active jobs.', 'ไม่มีงานในขณะนี้'))]
    const now = ctx.deps.now()
    return Promise.all(jobs.slice(0, 5).map(async (job) => jobFlex(job, now, dispatchConfig.customerNoShowAfterMs, await ctx.store.pay(job))))
  }
  const earnings = await ctx.store.earnings(person.id)
  const lines = earnings.recent.map((item) => `${item.reference}: ${item.amount} ${earnings.currency}`).join('\n')
  const last = earnings.lastPayout
    ? both(`Last payout: ${earnings.lastPayout.amount} ${earnings.currency} on ${earnings.lastPayout.paidOn} (${earnings.lastPayout.reference})`, `โอนครั้งล่าสุด: ${earnings.lastPayout.amount} ${earnings.currency} เมื่อ ${earnings.lastPayout.paidOn} (${earnings.lastPayout.reference})`)
    : both('No payouts yet.', 'ยังไม่มีการโอนเงิน')
  return [
    text(
      `${both('Your earnings', 'รายได้ของคุณ')}\n${both(`Unpaid balance: ${earnings.unpaid} ${earnings.currency} (${earnings.unpaidJobs} jobs)`, `ยอดค้างจ่าย: ${earnings.unpaid} ${earnings.currency} (${earnings.unpaidJobs} งาน)`)}\n${last}${lines ? `\n\n${lines}` : ''}`,
    ),
  ]
}

/** The booking, only when it is assigned to this photographer. */
async function ownJob(ctx: BotContext, person: Person, bookingId: string): Promise<BookingRec | null> {
  const booking = await ctx.store.jobs(person.id).then((jobs) => jobs.find((job) => job.id === bookingId))
  return booking ?? null
}

const refreshed = async (ctx: BotContext, bookingId: string): Promise<LineMessage[]> => {
  const booking = await ctx.deps.store.booking(bookingId)
  return booking ? [jobFlex(booking, ctx.deps.now(), dispatchConfig.customerNoShowAfterMs, await ctx.store.pay(booking))] : []
}

async function handlePostback(ctx: BotContext, person: Person, userId: string, data: URLSearchParams): Promise<LineMessage[]> {
  const action = data.get('a')
  if (action === 'menu') return handleMenu(ctx, person, data.get('m') ?? '')
  if (action === 'lang') {
    const language = data.get('l') === 'en' ? 'en' : 'th'
    await ctx.store.setLanguage(person.id, language)
    // Right after linking the next card is the bank details one; later it is just a confirmation.
    return data.get('o') === '1' ? [await onboardingMessage(ctx.store, person, ctx.siteUrl)] : [text(language === 'en' ? 'Language: English' : 'ภาษา: ไทย')]
  }

  if (action === 'accept' || action === 'decline') {
    const offerId = data.get('o') ?? ''
    const offer = await ctx.deps.store.offer(offerId)
    if (!offer || offer.photographerId !== person.id) return [text(both('That job is not for you.', 'งานนี้ไม่ใช่ของคุณ'))]
    if (action === 'decline') {
      await declineOffer(ctx.deps, offerId)
      return [text(both('No problem, we will offer it to others.', 'ไม่เป็นไร เราจะเสนอให้ผู้อื่น'))]
    }
    const result = await acceptOffer(ctx.deps, offerId, Number(data.get('e')) || 30)
    if (result.ok) return [text(both('You got it!', 'คุณได้งานแล้ว!'))]
    return [text(both('Job already taken', 'งานนี้มีคนรับไปแล้ว'))]
  }

  const bookingId = data.get('b') ?? ''
  const booking = await ownJob(ctx, person, bookingId)
  if (!booking) return [text(both('That job is not active for you.', 'งานนี้ไม่ได้อยู่ในรายการของคุณ'))]

  if (action === 'arrived') return (await photographerArrived(ctx.deps, bookingId)) ? refreshed(ctx, bookingId) : [text(both('Could not update the job.', 'อัปเดตงานไม่ได้'))]
  if (action === 'noshow') {
    const fresh = await ctx.deps.store.booking(bookingId)
    if (!fresh?.checkedInAt || fresh.status !== 'en_route') return [text(both('Not possible right now.', 'ทำรายการนี้ไม่ได้ในตอนนี้'))]
    if (ctx.deps.now() - fresh.checkedInAt.getTime() < dispatchConfig.customerNoShowAfterMs) return [text(both('Please wait 15 minutes after you arrived.', 'กรุณารอ 15 นาทีหลังจากที่คุณถึง'))]
    await ctx.store.setState(userId, `noshow:${bookingId}`)
    return [shareLocationReply(both('Please share your location so we can confirm you are at the meeting point.', 'กรุณาส่งตำแหน่งของคุณเพื่อยืนยันว่าคุณอยู่ที่จุดนัดพบ'))]
  }
  if (action === 'finish') {
    if (booking.status !== 'in_progress') return [text(both('Not possible right now.', 'ทำรายการนี้ไม่ได้ในตอนนี้'))]
    return [
      withQuickReply(both('Finish now?', 'เสร็จสิ้นตอนนี้?'), [
        { type: 'postback', label: both('Yes', 'ใช่'), data: `a=done&b=${bookingId}`, displayText: both('Yes', 'ใช่') },
        { type: 'postback', label: both('Not yet', 'ยังไม่'), data: `a=notyet&b=${bookingId}`, displayText: both('Not yet', 'ยังไม่') },
      ]),
    ]
  }
  if (action === 'notyet') return refreshed(ctx, bookingId)
  if (action === 'done') {
    if (!(await completeBooking(ctx.deps, bookingId))) return [text(both('Not possible right now.', 'ทำรายการนี้ไม่ได้ในตอนนี้'))]
    const pay = await ctx.store.pay(booking)
    if (await ctx.store.payoutComplete(person.id)) return [completeCard(pay, ctx.deps.now(), booking)]
    // No payout details yet: the same card, with the button to add the bank account.
    await ctx.store.markBankPrompted(person.id)
    return [completeNoBankCard(pay, ctx.deps.now(), payoutLink(ctx.siteUrl, await ctx.store.createPayoutToken(person.id)), booking)]
  }
  return []
}

/** The location the photographer shares after "Customer didn't come": the no-show counts only at the meeting point; otherwise admin reviews it. */
async function handleLocation(ctx: BotContext, person: Person, userId: string, lat: number, lng: number): Promise<LineMessage[]> {
  const state = await ctx.store.getState(userId)
  if (!state?.startsWith('noshow:')) return [text(both('No location is needed right now.', 'ไม่จำเป็นต้องส่งตำแหน่งในตอนนี้'))]
  const bookingId = state.slice('noshow:'.length)
  await ctx.store.setState(userId, null)
  const job = await ownJob(ctx, person, bookingId)
  if (!job) return [text(both('That job is not active for you.', 'งานนี้ไม่ได้อยู่ในรายการของคุณ'))]
  const result = await photographerAtLocation(ctx.deps, bookingId, lat, lng)
  if (!result.within) {
    await ctx.deps.messenger.alertAdmin(`No-show needs review: ${job.reference}`, `The photographer reported a customer no-show from ${result.distanceMeters ?? 'an unknown number of'} m away from the meeting point.`)
    return [text(both('We could not confirm you are at the meeting point. Support will review this no-show.', 'ยืนยันว่าคุณอยู่ที่จุดนัดพบไม่ได้ ทีมงานจะตรวจสอบกรณีลูกค้าไม่มา'))]
  }
  const done = await customerNoShow(ctx.deps, bookingId)
  if (done.ok) return [text(both('Marked as customer no-show. Thank you.', 'บันทึกว่าลูกค้าไม่มาแล้ว ขอบคุณ'))]
  return [text(done.error === 'too_early' ? both('Please wait 15 minutes after you arrived.', 'กรุณารอ 15 นาทีหลังจากที่คุณถึง') : both('Not possible right now.', 'ทำรายการนี้ไม่ได้ในตอนนี้'))]
}

async function enterPin(ctx: BotContext, person: Person, bookingId: string, pin: string): Promise<LineMessage[]> {
  const result = await arriveBooking(ctx.deps, bookingId, person.id, pin)
  if (result.ok) {
    const started = await ctx.deps.store.booking(bookingId)
    return started ? [sessionCard(started)] : []
  }
  if (result.error === 'wrong_pin') {
    return [text(both(`That PIN isn't right — please check with the customer. ${result.attemptsLeft} tries left.`, `รหัส PIN ไม่ถูกต้อง กรุณาตรวจสอบกับลูกค้า เหลืออีก ${result.attemptsLeft} ครั้ง`))]
  }
  if (result.error === 'locked') return [text(both('Too many wrong PINs. Support has been alerted.', 'ใส่ PIN ผิดหลายครั้ง ทีมงานได้รับแจ้งแล้ว'))]
  if (result.error === 'payment_issue') return [text(both("We couldn't confirm the payment yet. Support is sorting it out; please wait.", 'ยังยืนยันการชำระเงินไม่ได้ ทีมงานกำลังตรวจสอบ กรุณารอสักครู่'))]
  return [text(both('Not possible right now.', 'ทำรายการนี้ไม่ได้ในตอนนี้'))]
}

/** The LINE receipt a photographer gets when an admin marks a payout paid. */
export async function sendPayoutReceipt(
  line: LineApi,
  userId: string,
  payout: { amount: number; currency: string; reference: string; paidOn: string; jobs: number; methodLabel: string },
  language: Lang = 'both',
): Promise<void> {
  const labels: Record<string, string> = { 'Bank transfer': both('Bank transfer', 'โอนผ่านธนาคาร'), PromptPay: both('PromptPay', 'พร้อมเพย์'), TrueMoney: both('TrueMoney', 'ทรูมันนี่') }
  const via = payout.methodLabel ? ` · ${labels[payout.methodLabel] ?? payout.methodLabel}` : ''
  await line.push(userId, localize([
    text(
      `${both('Payout sent', 'โอนเงินแล้ว')}\n${payout.amount} ${payout.currency} · ${payout.jobs} ${both('jobs', 'งาน').replace('\n', ' / ')}${via}\n${both(`Date: ${payout.paidOn}`, `วันที่: ${payout.paidOn}`)}\n${both(`Reference: ${payout.reference}`, `เลขอ้างอิง: ${payout.reference}`)}`,
    ),
  ], language))
}

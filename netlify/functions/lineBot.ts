// The LINE bot: the messenger that reaches photographers, and the webhook that turns taps into dispatch actions.
// Storage and the LINE API come in through LineStore and LineApi, so it is tested without either.
import {
  acceptOffer, arriveBooking, completeBooking, customerNoShow, declineOffer, dispatchConfig, enRoute, photographerAtLocation,
  type BookingRec, type Candidate, type Deps, type Messenger,
} from './dispatchEngine.ts'
import { lineSignatureIsValid, type LineApi, type LineMessage } from './line.ts'
import { both, jobFlex, offerFlex, shareLocationReply, text, type Pay } from './lineFlex.ts'

export type Person = { id: string; name: string }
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
  /** Uses up a link token. Returns the approved photographer it belongs to, or null when it is unknown or already used. */
  redeemLinkToken(token: string): Promise<Person | null>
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
  dueReminders(now: number): Promise<{ booking: BookingRec; userId: string }[]>
  markReminded(bookingId: string): Promise<void>
}

// ---- The messenger ----

/** Offers, assignments and reminders are pushed. Everything else is a free reply, or goes to the base messenger. */
export function lineMessenger(base: Messenger, line: LineApi, store: Pick<LineStore, 'pay'>, now: () => number): Messenger {
  const reach = async (to: Candidate, messages: LineMessage[]) => {
    if (to.channel) await line.push(to.channel, messages)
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
      await reach(to, [text(both('You got the job!', 'คุณได้งานนี้แล้ว!')), jobFlex(booking, now(), dispatchConfig.customerNoShowAfterMs)])
      await base.sendAssignment(to, booking, details)
    },
    // "Taken" is told as a free reply if they tap the offer; no push.
    async sendTaken(to, booking) {
      await base.sendTaken(to, booking)
    },
  }
}

/** Pushes the 2 hour reminder for scheduled jobs. Called by the scheduled job. */
export async function sendReminders(store: LineStore, line: LineApi, now: number): Promise<number> {
  const due = await store.dueReminders(now)
  for (const { booking, userId } of due) {
    await line.push(userId, [text(both('Reminder: your job starts within 2 hours.', 'เตือนความจำ: งานของคุณเริ่มภายใน 2 ชั่วโมง')), jobFlex(booking, now, dispatchConfig.customerNoShowAfterMs)])
    await store.markReminded(booking.id)
  }
  return due.length
}

// ---- The webhook ----

export type BotContext = {
  secret: string
  line: LineApi
  store: LineStore
  deps: Deps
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
      if (replies.length > 0 && event.replyToken) await ctx.line.reply(event.replyToken, replies)
    } catch (error) {
      // One bad event must not make LINE redeliver the whole batch.
      console.error(`line event failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
  }
  return new Response('ok', { status: 200 })
}

const WELCOME = both(
  'Welcome to Tripframe! If you applied as a photographer, open the personal link we sent you — or wait, we\'ll link your account soon.',
  'ยินดีต้อนรับสู่ Tripframe หากคุณสมัครเป็นช่างภาพ โปรดเปิดลิงก์ส่วนตัวที่เราส่งให้ หรือรอสักครู่ เราจะเชื่อมต่อบัญชีให้คุณ',
)
const linkedMessage = (name: string) =>
  both(
    `You're linked to Tripframe as ${name}. Job offers will arrive in this chat — accept quickly to get the job.`,
    'เชื่อมต่อบัญชีเรียบร้อยแล้ว! งานถ่ายภาพจะถูกส่งมาที่แชทนี้ โปรดตอบรับงานโดยเร็วเพื่อรับงาน',
  )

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
      return [text(linkedMessage(owner.name))]
    }
    return unlinked(ctx, userId)
  }

  if (event.type === 'postback') return handlePostback(ctx, person, userId, new URLSearchParams(event.postback?.data ?? ''))
  if (event.type === 'message' && event.message?.type === 'location') {
    return handleLocation(ctx, person, event.message.latitude ?? NaN, event.message.longitude ?? NaN)
  }
  if (event.type === 'message' && event.message?.type === 'text') return handleText(ctx, person, userId, (event.message.text ?? '').trim())
  return []
}

/** Someone without a valid link token: keep them for the admin to assign, and welcome them. */
async function unlinked(ctx: BotContext, userId: string): Promise<LineMessage[]> {
  const name = await ctx.line.profile?.(userId).catch(() => null)
  await ctx.store.rememberUnlinked(userId, name ?? null)
  return [text(WELCOME)]
}

const MENU: Record<string, string> = {
  available: 'available', online: 'available', ว่าง: 'available',
  offline: 'offline', ออฟไลน์: 'offline',
  'my jobs': 'jobs', jobs: 'jobs', งานของฉัน: 'jobs',
  'my earnings': 'earnings', earnings: 'earnings', รายได้: 'earnings',
}

async function handleText(ctx: BotContext, person: Person, userId: string, input: string): Promise<LineMessage[]> {
  const state = await ctx.store.getState(userId)
  if (state?.startsWith('pin:') && /^\d{4}$/.test(input)) {
    await ctx.store.setState(userId, null)
    return enterPin(ctx, person, state.slice(4), input)
  }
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
    return jobs.slice(0, 5).map((job) => jobFlex(job, now, dispatchConfig.customerNoShowAfterMs))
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
  return booking ? [jobFlex(booking, ctx.deps.now(), dispatchConfig.customerNoShowAfterMs)] : []
}

async function handlePostback(ctx: BotContext, person: Person, userId: string, data: URLSearchParams): Promise<LineMessage[]> {
  const action = data.get('a')
  if (action === 'menu') return handleMenu(ctx, person, data.get('m') ?? '')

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

  if (action === 'enroute') return (await enRoute(ctx.deps, bookingId)) ? refreshed(ctx, bookingId) : [text(both('Could not update the job.', 'อัปเดตงานไม่ได้'))]
  if (action === 'here') return [shareLocationReply(both('Please share your LINE location so we can confirm you are there.', 'กรุณาส่งตำแหน่ง LINE ของคุณเพื่อยืนยันว่าคุณถึงแล้ว'))]
  if (action === 'pin') {
    await ctx.store.setState(userId, `pin:${bookingId}`)
    return [text(both("Type the customer's 4-digit PIN.", 'พิมพ์ PIN 4 หลักของลูกค้า'))]
  }
  if (action === 'noshow') {
    const result = await customerNoShow(ctx.deps, bookingId)
    if (result.ok) return [text(both('Marked as customer no-show. Thank you.', 'บันทึกว่าลูกค้าไม่มาแล้ว ขอบคุณ'))]
    return [text(result.error === 'too_early' ? both('Please wait 15 minutes after checking in.', 'กรุณารอ 15 นาทีหลังเช็คอิน') : both('Not possible right now.', 'ทำรายการนี้ไม่ได้ในตอนนี้'))]
  }
  if (action === 'done') return (await completeBooking(ctx.deps, bookingId)) ? [text(both('Job complete. Great work!', 'งานเสร็จสมบูรณ์ ขอบคุณ!'))] : [text(both('Not possible right now.', 'ทำรายการนี้ไม่ได้ในตอนนี้'))]
  return []
}

async function handleLocation(ctx: BotContext, person: Person, lat: number, lng: number): Promise<LineMessage[]> {
  const job = (await ctx.store.jobs(person.id)).find((item) => item.status === 'assigned' || item.status === 'en_route')
  if (!job) return [text(both('No job is waiting for a check-in.', 'ไม่มีงานที่รอเช็คอิน'))]
  const result = await photographerAtLocation(ctx.deps, job.id, lat, lng)
  if (!result.within) {
    const far = result.distanceMeters === null ? '' : ` (${result.distanceMeters} m)`
    return [shareLocationReply(both(`You are not at the meeting point yet${far}. Move closer and share again.`, `คุณยังไม่ถึงจุดนัดพบ${far} กรุณาเข้าใกล้แล้วส่งตำแหน่งอีกครั้ง`))]
  }
  return [text(both("Checked in! Ask the customer for their PIN. If they don't show up, 'No show' appears here after 15 minutes (open My jobs).", 'เช็คอินแล้ว! ขอ PIN จากลูกค้า หากลูกค้าไม่มา ปุ่ม "ลูกค้าไม่มา" จะปรากฏใน "งานของฉัน" หลัง 15 นาที')), ...(await refreshed(ctx, job.id))]
}

async function enterPin(ctx: BotContext, person: Person, bookingId: string, pin: string): Promise<LineMessage[]> {
  const result = await arriveBooking(ctx.deps, bookingId, person.id, pin)
  if (result.ok) {
    return [text(both('Payment confirmed — enjoy the shoot!', 'ยืนยันการชำระเงินแล้ว — ขอให้ถ่ายภาพอย่างสนุก!')), ...(await refreshed(ctx, bookingId))]
  }
  if (result.error === 'wrong_pin') {
    return [text(both(`Wrong PIN. ${result.attemptsLeft} attempts left. Tap Enter PIN to try again.`, `PIN ไม่ถูกต้อง เหลือ ${result.attemptsLeft} ครั้ง กด "ใส่ PIN" เพื่อลองอีกครั้ง`))]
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
): Promise<void> {
  const via = payout.methodLabel ? ` · ${payout.methodLabel}` : ''
  await line.push(userId, [
    text(
      `${both('Payout sent', 'โอนเงินแล้ว')}\n${payout.amount} ${payout.currency} · ${payout.jobs} ${both('jobs', 'งาน').replace('\n', ' / ')}${via}\n${both(`Date: ${payout.paidOn}`, `วันที่: ${payout.paidOn}`)}\n${both(`Reference: ${payout.reference}`, `เลขอ้างอิง: ${payout.reference}`)}`,
    ),
  ])
}

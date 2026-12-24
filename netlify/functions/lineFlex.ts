// LINE message builders. Texts are written once in English and Thai with both(); localize() keeps one side for the photographer's language.
// Pure functions, so they are easy to test.
import { photoBrief, photosDueAt } from '../../src/content/delivery.ts'
import { REFUND_WINDOW_MS } from '../../src/lib/earnings.ts'
import { serviceTierNames, type ServiceId } from '../../src/lib/pricing.ts'
import type { BookingRec } from './dispatchEngine.ts'
import type { LineMessage } from './line.ts'

/** An English and Thai pair, marked so localize() can keep one side. Unlocalized, it reads English first, then Thai. */
export const both = (en: string, th: string) => `\u241D${en}\u241E${th}\u241F`

export type Lang = 'en' | 'th' | 'both'
const PAIR = /\u241D([\s\S]*?)\u241E([\s\S]*?)\u241F/g

/** Every message in one language: 'en', 'th', or 'both' (English then Thai, for people whose language is not known yet). */
export function localize(messages: LineMessage[], lang: Lang): LineMessage[] {
  return JSON.parse(JSON.stringify(messages).replace(PAIR, (_, en: string, th: string) => (lang === 'en' ? en : lang === 'th' ? th : `${en}\\n${th}`))) as LineMessage[]
}

const clipPlain = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const clip = (text: string, max: number) => text.replace(PAIR, (_, en: string, th: string) => both(clipPlain(en, max), clipPlain(th, max))).replace(/^([^\u241D]*)$/, (whole) => clipPlain(whole, max))
export const mapUrl = (b: Pick<BookingRec, 'lat' | 'lng' | 'placeName'>) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.lat != null && b.lng != null ? `${b.lat},${b.lng}` : b.placeName)}`

export const postback = (label: string, data: string, displayText?: string) => ({
  type: 'postback',
  label: clip(label, 20),
  data,
  ...(displayText ? { displayText: clip(displayText, 300) } : {}),
})

function row(label: string, value: string) {
  return {
    type: 'box',
    layout: 'vertical',
    margin: 'md',
    contents: [...(label ? [{ type: 'text', text: label, size: 'xs', color: '#888888' }] : []), { type: 'text', text: value, size: 'sm', wrap: true }],
  }
}

function bubble(title: string, rows: [string, string][], buttons: { label: string; action: Record<string, unknown>; primary?: boolean }[], note?: string) {
  return {
    type: 'bubble',
    body: {
      type: 'box',
      layout: 'vertical',
      contents: [
        { type: 'text', text: title, weight: 'bold', size: 'lg', wrap: true },
        ...rows.map(([label, value]) => row(label, value)),
        ...(note ? [{ type: 'text', text: note, size: 'sm', wrap: true, margin: 'lg', weight: 'bold' }] : []),
      ],
    },
    ...(buttons.length > 0
      ? { footer: { type: 'box', layout: 'vertical', spacing: 'sm', contents: buttons.map((button) => ({ type: 'button', style: button.primary ? 'primary' : 'secondary', height: 'sm', action: button.action })) } }
      : {}),
  }
}

const flex = (altText: string, contents: Record<string, unknown>): LineMessage => ({ type: 'flex', altText: clip(altText, 400), contents })

export type Pay = { amount: number; currency: string }

/** ฿1000 for baht, otherwise the amount and currency. */
export const money = (pay: Pay) => (pay.currency === 'THB' ? `฿${pay.amount}` : `${pay.amount} ${pay.currency}`)

/** Pay goes out on Mondays for jobs finished at least 48 hours before, so a job is paid on the first Monday (Thailand time, from 00:00) that starts no earlier than 48 hours after it finished, e.g. "28 Dec". */
export function nextMondayLabel(completedMs: number): string {
  const due = completedMs + REFUND_WINDOW_MS + 7 * 3_600_000
  const dayStart = Math.floor(due / 86_400_000) * 86_400_000
  const first = new Date(dayStart === due ? dayStart : dayStart + 86_400_000)
  const monday = new Date(first.getTime() + ((8 - first.getUTCDay()) % 7) * 86_400_000)
  return `${monday.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][monday.getUTCMonth()]}`
}

/** HH:MM in Thailand time. */
export const clockTime = (at: Date) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Bangkok' }).format(at)

/** When a session that started at `start` ends: the booked hours later. */
export const sessionEnd = (start: Date, hours: number) => new Date(start.getTime() + hours * 3_600_000)

export const sessionLine = (start: Date, hours: number) =>
  both(`Session started at ${clockTime(start)}, ends at ${clockTime(sessionEnd(start, hours))}.`, `เริ่มถ่ายภาพเวลา ${clockTime(start)} สิ้นสุดเวลา ${clockTime(sessionEnd(start, hours))}`)

/** What a photographer is told about a customer's problem report on one of their jobs. */
export type RefundNotice =
  | { kind: 'requested'; reference: string }
  | { kind: 'rejected'; pay: Pay; date: string }
  | { kind: 'refunded' }
  | { kind: 'partial'; pay: Pay; date: string }

export function refundNotice(notice: RefundNotice): LineMessage {
  if (notice.kind === 'requested') {
    return text(both(`The customer reported a problem with job ${notice.reference}. Payment for this job is on hold while we review it. We'll contact you.`, `ลูกค้าแจ้งปัญหาเกี่ยวกับงาน ${notice.reference} การจ่ายเงินสำหรับงานนี้ถูกระงับไว้ระหว่างการตรวจสอบ เราจะติดต่อคุณ`))
  }
  if (notice.kind === 'rejected') {
    return text(both(`Review finished: you'll be paid ${money(notice.pay)} on Monday ${notice.date}.`, `ตรวจสอบเสร็จแล้ว: คุณจะได้รับเงิน ${money(notice.pay)} ในวันจันทร์ที่ ${notice.date}`))
  }
  if (notice.kind === 'partial') {
    return text(both(`Review finished: the customer was partly refunded, so your pay for this job is now ${money(notice.pay)}. You'll be paid on Monday ${notice.date}.`, `ตรวจสอบเสร็จแล้ว: ลูกค้าได้รับเงินคืนบางส่วน ค่าจ้างงานนี้จึงเป็น ${money(notice.pay)} คุณจะได้รับเงินในวันจันทร์ที่ ${notice.date}`))
  }
  return text(both("Review finished: the customer was refunded, so this job won't be paid.", 'ตรวจสอบเสร็จแล้ว: ลูกค้าได้รับเงินคืน งานนี้จึงไม่ได้รับค่าจ้าง'))
}

export const sessionReminder = both('10 minutes left in this session.', 'เหลือเวลาอีก 10 นาที')

export const paidOnLine = (pay: Pay, nowMs: number) =>
  both(`You'll be paid ${money(pay)} on Monday ${nextMondayLabel(nowMs)}.`, `คุณจะได้รับเงิน ${money(pay)} ในวันจันทร์ที่ ${nextMondayLabel(nowMs)}`)

/** The short time of a scheduled job, e.g. "21 Dec, 14:30" (Thailand). */
const shortWhen = (b: BookingRec): [string, string] => {
  if (b.mode === 'now') return ['Now', 'ตอนนี้']
  const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Bangkok' }).format(b.startAt)
  return [when, when]
}

/** A job offer: the earnings first and biggest, one line about the job, then Accept (20/40/60 minutes away for "now") and Decline. */
export function offerFlex(booking: BookingRec, offerId: string, pay: Pay): LineMessage {
  const service = serviceTierNames[booking.service as ServiceId] ?? booking.service
  const accept =
    booking.mode === 'now'
      ? [20, 40, 60].map((minutes) => ({ label: 'Accept', action: { ...postback(both(`Accept ${minutes}`, `รับ ${minutes}`), `a=accept&o=${offerId}&e=${minutes}`), inputOption: 'closeRichMenu' }, primary: true }))
      : [{ label: 'Accept', action: { ...postback(both('Accept', 'รับงาน'), `a=accept&o=${offerId}&e=30`), inputOption: 'closeRichMenu' }, primary: true }]
  const [whenEn, whenTh] = shortWhen(booking)
  const place = clipPlain(booking.placeName, 40)
  const infoEn = `${service} · ${booking.hours}h · ${place} · ${whenEn}`
  const infoTh = `${service} · ${booking.hours} ชม. · ${place} · ${whenTh}`
  const photos = photoBrief(booking.service, booking.hours)
  return {
    type: 'flex',
    altText: clip(both(`New job ${money(pay)}: ${infoEn}`, `งานใหม่ ${money(pay)}: ${infoTh}`), 400),
    contents: {
      type: 'bubble',
      body: {
        type: 'box',
        layout: 'vertical',
        contents: [
          { type: 'text', text: both('You earn', 'รายได้ของคุณ'), size: 'xs', color: '#888888' },
          { type: 'text', text: money(pay), weight: 'bold', size: '3xl', color: '#14564f' },
          { type: 'text', text: both(infoEn, infoTh), size: 'sm', wrap: true, margin: 'md' },
          { type: 'text', text: both(photos.en, photos.th), size: 'xs', color: '#888888', wrap: true, margin: 'md' },
        ],
      },
      footer: {
        type: 'box',
        layout: 'vertical',
        spacing: 'sm',
        contents: [...accept, { label: 'Decline', action: postback(both('Decline', 'ไม่รับ'), `a=decline&o=${offerId}`) }].map((button, index, all) => ({
          type: 'button',
          style: index < all.length - 1 ? 'primary' : 'secondary',
          height: 'sm',
          action: button.action,
        })),
      },
    },
  }
}

type Button = { label: string; action: Record<string, unknown>; primary?: boolean }

/** A card: a title and a few short lines. */
function card(alt: string, title: string, lines: string[], buttons: Button[] = []): LineMessage {
  return flex(alt, bubble(title, lines.map((line) => ['', line] as [string, string]), buttons))
}

const firstName = (booking: Pick<BookingRec, 'customerName'>) => booking.customerName.trim().split(/\s+/)[0] ?? ''
const telUri = (phone: string) => `tel:${phone.trim().startsWith('+') ? '+' : ''}${phone.replace(/\D/g, '')}`

/** Job confirmed: who, where, what they earn, and the buttons for the way there. */
export function confirmedCard(booking: BookingRec, pay: Pay): LineMessage {
  const service = serviceTierNames[booking.service as ServiceId] ?? booking.service
  const who = `${firstName(booking)} · ${service} ${booking.hours}h`
  const digits = booking.customerPhone.replace(/\D/g, '')
  const buttons: Button[] = []
  if (digits) {
    buttons.push({ label: 'Call', action: { type: 'uri', label: both('Call customer', 'โทรหาลูกค้า'), uri: telUri(booking.customerPhone) } })
    buttons.push({ label: 'WhatsApp', action: { type: 'uri', label: 'WhatsApp', uri: `https://wa.me/${digits}` } })
  }
  buttons.push({ label: 'Directions', action: { type: 'uri', label: both('Directions', 'นำทาง'), uri: mapUrl(booking) } })
  buttons.push({ label: 'Arrived', primary: true, action: { ...postback(both("I've arrived", 'ฉันถึงแล้ว'), `a=arrived&b=${booking.id}`), inputOption: 'openKeyboard' } })
  const photos = photoBrief(booking.service, booking.hours)
  return card(
    both(`Job confirmed: ${who}, ${booking.placeName}. You earn ${money(pay)}.`, `ยืนยันงานแล้ว: ${who}, ${booking.placeName} รายได้ของคุณ ${money(pay)}`),
    both('Job confirmed ✅', 'ยืนยันงานแล้ว ✅'),
    [who, `📍 ${booking.placeName}`, both(`You earn ${money(pay)}`, `รายได้ของคุณ ${money(pay)}`), both(photos.en, photos.th)],
    buttons,
  )
}

/** After "I've arrived": ask for the customer's PIN, typed in the chat. After the no-show wait, a button for "customer didn't come". */
export function pinCard(booking: BookingRec, noShowDue: boolean): LineMessage {
  const name = firstName(booking)
  return card(
    both(`Ask ${name} for their 4-digit PIN and type it in this chat.`, `ขอรหัส PIN 4 หลักจากคุณ${name} แล้วพิมพ์ในแชทนี้`),
    both('Ask for the PIN 🔢', 'ขอรหัส PIN 🔢'),
    [
      both(`Ask ${name} for their 4-digit PIN and type it in this chat.`, `ขอรหัส PIN 4 หลักจากคุณ${name} แล้วพิมพ์ในแชทนี้`),
      both('The session starts when the PIN is correct.', 'การถ่ายภาพจะเริ่มเมื่อกรอกรหัสถูกต้อง'),
    ],
    noShowDue ? [noShowButton(booking)] : [],
  )
}

const noShowButton = (booking: Pick<BookingRec, 'id'>): Button => ({ label: 'No show', action: postback(both("Customer didn't come", 'ลูกค้าไม่มา'), `a=noshow&b=${booking.id}`) })

/** Sent 15 minutes after "I've arrived" when no PIN was entered. */
export function noShowCard(booking: BookingRec): LineMessage {
  return card(
    both("15 minutes have passed and no PIN was entered. Customer didn't come?", 'ผ่านไป 15 นาทีแล้วและยังไม่มีการกรอกรหัส PIN ลูกค้าไม่มาใช่ไหม?'),
    both('Waiting for the customer?', 'รอลูกค้าอยู่หรือไม่?'),
    [both('15 minutes have passed since you arrived and no PIN was entered.', 'ผ่านไป 15 นาทีนับจากที่คุณถึง และยังไม่มีการกรอกรหัส PIN')],
    [noShowButton(booking)],
  )
}

/** The paid session: its start and end, and a Finish button. */
export function sessionCard(booking: Pick<BookingRec, 'id' | 'hours' | 'sessionStartedAt'>): LineMessage {
  const times = booking.sessionStartedAt ? `${clockTime(booking.sessionStartedAt)} – ${clockTime(sessionEnd(booking.sessionStartedAt, booking.hours))}` : ''
  return card(
    both(`Session started ${times}. Tap Finish when the shoot is done.`, `เริ่มถ่ายภาพแล้ว ${times} กดเสร็จสิ้นเมื่อถ่ายภาพเสร็จ`),
    both('Session started 📸', 'เริ่มถ่ายภาพแล้ว 📸'),
    [...(times ? [times] : []), both('Tap Finish when the shoot is done.', 'กด เสร็จสิ้น เมื่อถ่ายภาพเสร็จ')],
    [{ label: 'Finish', primary: true, action: postback(both('Finish session', 'เสร็จสิ้น'), `a=finish&b=${booking.id}`) }],
  )
}

type Delivered = Pick<BookingRec, 'service' | 'hours' | 'sessionStartedAt'>

/** By when to send the photos, counted from the end of the session. */
function deliveryReminder(job: Delivered, nowMs: number): string {
  const due = new Date(photosDueAt(job.service, job.sessionStartedAt ? sessionEnd(job.sessionStartedAt, job.hours).getTime() : nowMs))
  const format = (locale: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Bangkok' }).format(due)
  const count = photoBrief(job.service, job.hours)
  return both(
    `Send the Google Drive link to the customer on WhatsApp by ${format('en-GB')}. ${count.en}`,
    `ส่งลิงก์ Google Drive ให้ลูกค้าทาง WhatsApp ภายใน ${format('th-TH')} ${count.th}`,
  )
}

/** After Finish is confirmed. */
export function completeCard(pay: Pay, nowMs: number, job: Delivered): LineMessage {
  const paidOn = paidOnLine(pay, nowMs)
  return card(
    both(`Job complete. You'll be paid ${money(pay)} on Monday ${nextMondayLabel(nowMs)}. Thank you!`, `งานเสร็จสมบูรณ์ คุณจะได้รับเงิน ${money(pay)} ในวันจันทร์ที่ ${nextMondayLabel(nowMs)} ขอบคุณ!`),
    both('Job complete 🎉', 'งานเสร็จสมบูรณ์ 🎉'),
    [deliveryReminder(job, nowMs), paidOn, both('Thank you!', 'ขอบคุณ!')],
  )
}

/** After Finish when no payout details are on file: what they earned, and a button to add the bank account. */
export function completeNoBankCard(pay: Pay, nowMs: number, link: string, job: Delivered): LineMessage {
  return card(
    both(`You earned ${money(pay)}! Add your bank account to receive it on Monday ${nextMondayLabel(nowMs)}.`, `คุณได้รับ ${money(pay)}! เพิ่มบัญชีธนาคารเพื่อรับเงินในวันจันทร์ที่ ${nextMondayLabel(nowMs)}`),
    both('Job complete 🎉', 'งานเสร็จสมบูรณ์ 🎉'),
    [deliveryReminder(job, nowMs), both(`You earned ${money(pay)}! Add your bank account to receive it on Monday ${nextMondayLabel(nowMs)}.`, `คุณได้รับ ${money(pay)}! เพิ่มบัญชีธนาคารเพื่อรับเงินในวันจันทร์ที่ ${nextMondayLabel(nowMs)}`)],
    [{ label: 'Add bank account', primary: true, action: { type: 'uri', label: both('Add bank account', 'เพิ่มบัญชีธนาคาร'), uri: link } }],
  )
}

/** The one reminder, 24 hours later, while the bank account is still missing. */
export function bankReminderCard(unpaid: Pay, link: string): LineMessage {
  const line = both(`Add your bank account to receive your ${money(unpaid)} on Monday.`, `เพิ่มบัญชีธนาคารเพื่อรับเงิน ${money(unpaid)} ในวันจันทร์`)
  return card(line, both('Add your bank account', 'เพิ่มบัญชีธนาคาร'), [line], [{ label: 'Add bank account', primary: true, action: { type: 'uri', label: both('Add bank account', 'เพิ่มบัญชีธนาคาร'), uri: link } }])
}

/** The card for where the job is now: confirmed, waiting for the PIN, or in session. */
export function jobFlex(booking: BookingRec, now: number, noShowAfterMs: number, pay: Pay): LineMessage {
  if (booking.status === 'in_progress') return sessionCard(booking)
  if (booking.status === 'en_route' && booking.checkedInAt) return pinCard(booking, now - booking.checkedInAt.getTime() >= noShowAfterMs)
  return confirmedCard(booking, pay)
}

export const text = (message: string): LineMessage => ({ type: 'text', text: message })

/** A text with quick-reply buttons under it. */
export function withQuickReply(message: string, items: Record<string, unknown>[]): LineMessage {
  return { type: 'text', text: message, quickReply: { items: items.map((action) => ({ type: 'action', action })) } }
}

export const shareLocationReply = (message: string): LineMessage => withQuickReply(message, [{ type: 'location', label: both('Share location', 'ส่งตำแหน่ง') }])

/** The first card after the language choice: add Thai bank details. The button opens the personal payout link. */
export function bankDetailsCard(name: string, link: string): LineMessage {
  const title = both(`Welcome to Tripframe, ${name}!`, `ยินดีต้อนรับสู่ Tripframe คุณ${name}!`)
  const lines = [
    both('Add your Thai bank account to get paid. Takes 1 minute.', 'เพิ่มบัญชีธนาคารไทยเพื่อรับเงิน ใช้เวลา 1 นาที'),
    both('💰 Paid every Monday · 2 days after each job', '💰 จ่ายทุกวันจันทร์ · หลังงานเสร็จ 2 วัน'),
    both('🔒 Stored encrypted, used only to pay you', '🔒 ข้อมูลถูกเข้ารหัส ใช้เพื่อจ่ายเงินให้คุณเท่านั้น'),
  ]
  return flex(
    both(`Welcome to Tripframe, ${name}! Add your Thai bank account to get paid: ${link}`, `ยินดีต้อนรับสู่ Tripframe คุณ${name}! เพิ่มบัญชีธนาคารไทยเพื่อรับเงิน: ${link}`),
    bubble(title, lines.map((line) => ['', line] as [string, string]), [{ label: 'Add bank details', primary: true, action: { type: 'uri', label: both('Add bank details', 'เพิ่มบัญชีธนาคาร'), uri: link } }]),
  )
}

/** The first card for anyone new on LINE: add their details (name, phone, bank). The button opens their personal form link. */
export function welcomeCard(link: string): LineMessage {
  const title = both('Welcome to Tripframe!', 'ยินดีต้อนรับสู่ Tripframe!')
  const line = both('Add your details to start receiving jobs. Takes 1 minute.', 'กรอกข้อมูลเพื่อเริ่มรับงาน ใช้เวลา 1 นาที')
  return flex(
    both(`Welcome to Tripframe! Add your details to start receiving jobs: ${link}`, `ยินดีต้อนรับสู่ Tripframe! กรอกข้อมูลเพื่อเริ่มรับงาน: ${link}`),
    bubble(title, [['', line]], [{ label: 'Add my details', primary: true, action: { type: 'uri', label: both('Add my details', 'กรอกข้อมูลของฉัน'), uri: link } }]),
  )
}

/** After the onboarding form is sent: we check the account, then an admin links them. */
export const checkingText = (name: string) =>
  both(`Thanks, ${name}! We're checking your account. You'll get a message here as soon as you can start receiving jobs.`, `ขอบคุณครับ คุณ${name}! เรากำลังตรวจสอบบัญชีของคุณ คุณจะได้รับข้อความที่นี่ทันทีเมื่อเริ่มรับงานได้`)

/** After the payout form is saved: one card that says they are linked and how jobs work. */
export function allSetCard(): LineMessage {
  const lines = [
    both('1️⃣ A job offer arrives with your earnings → tap Accept fast', '1️⃣ ข้อเสนองานพร้อมรายได้จะส่งมาที่นี่ → กดรับงานให้เร็ว'),
    both('2️⃣ Message the customer, go to the pin', '2️⃣ ส่งข้อความหาลูกค้า แล้วไปที่จุดนัดพบ'),
    both("3️⃣ Meet → enter the customer's 4-digit PIN (payment guaranteed)", '3️⃣ พบลูกค้า → กรอกรหัส PIN 4 หลักของลูกค้า (รับประกันว่าได้เงิน)'),
    both('4️⃣ Tap Done after the shoot → paid Monday', '4️⃣ กด Done หลังถ่ายเสร็จ → รับเงินวันจันทร์'),
    both('Customer no-show after 15 min? You still get paid the first hour.', 'ลูกค้าไม่มาภายใน 15 นาที? คุณยังได้ค่าจ้างชั่วโมงแรก'),
    both("We pay every Monday by bank transfer — we'll ask for your bank account after your first job.", 'เราจ่ายเงินทุกวันจันทร์ผ่านบัญชีธนาคาร — เราจะขอข้อมูลบัญชีหลังจากงานแรกของคุณ'),
  ]
  return flex(
    both("You're all set! How jobs work", 'พร้อมแล้ว! วิธีการรับงาน'),
    bubble(both("You're all set! How jobs work", 'พร้อมแล้ว! วิธีการรับงาน'), lines.map((line) => ['', line] as [string, string]), []),
  )
}

// LINE message builders. Texts are written once in English and Thai with both(); localize() keeps one side for the photographer's language.
// Pure functions, so they are easy to test.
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

const whenText = (b: BookingRec) =>
  b.mode === 'now'
    ? both('As soon as possible', 'ทันที')
    : `${new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(b.startAt)} (${both('Thailand time', 'เวลาประเทศไทย')})`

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

/** Pay goes out every Monday for the previous Mon-Sun week, so a job finished today is paid on the next Monday after today (Thailand time), e.g. "28 Dec". */
export function nextMondayLabel(nowMs: number): string {
  const bangkok = new Date(nowMs + 7 * 3_600_000)
  const ahead = (8 - bangkok.getUTCDay()) % 7 || 7
  const monday = new Date(bangkok.getTime() + ahead * 86_400_000)
  return `${monday.getUTCDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][monday.getUTCMonth()]}`
}

/** HH:MM in Thailand time. */
export const clockTime = (at: Date) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Bangkok' }).format(at)

/** When a session that started at `start` ends: the booked hours later. */
export const sessionEnd = (start: Date, hours: number) => new Date(start.getTime() + hours * 3_600_000)

export const sessionLine = (start: Date, hours: number) =>
  both(`Session started at ${clockTime(start)}, ends at ${clockTime(sessionEnd(start, hours))}.`, `เริ่มถ่ายภาพเวลา ${clockTime(start)} สิ้นสุดเวลา ${clockTime(sessionEnd(start, hours))}`)

export const sessionReminder = both('10 minutes left in this session.', 'เหลือเวลาอีก 10 นาที')

/** The customer's first name and phone, with one-tap call and WhatsApp links, for the "job confirmed" message. */
export function contactLines(booking: Pick<BookingRec, 'customerName' | 'customerPhone'>): string {
  const first = booking.customerName.trim().split(/\s+/)[0] ?? ''
  const digits = booking.customerPhone.replace(/\D/g, '')
  const links = digits ? `\ntel:${booking.customerPhone.trim().startsWith('+') ? '+' : ''}${digits}\nhttps://wa.me/${digits}` : ''
  return `${both('Customer', 'ลูกค้า').replace('\n', ' / ')}: ${first} · ${booking.customerPhone}${links}\n${both("Message or call the customer when you're on the way.", 'กรุณาส่งข้อความหรือโทรหาลูกค้าเมื่อคุณกำลังเดินทาง')}`
}

export const earnLine = (pay: Pay) => both(`You'll earn ${money(pay)} for this job.`, `คุณจะได้รับ ${money(pay)} สำหรับงานนี้`)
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
      ? [20, 40, 60].map((minutes) => ({ label: 'Accept', action: postback(both(`Accept ${minutes}`, `รับ ${minutes}`), `a=accept&o=${offerId}&e=${minutes}`), primary: true }))
      : [{ label: 'Accept', action: postback(both('Accept', 'รับงาน'), `a=accept&o=${offerId}&e=30`), primary: true }]
  const [whenEn, whenTh] = shortWhen(booking)
  const place = clipPlain(booking.placeName, 40)
  const infoEn = `${service} · ${booking.hours}h · ${place} · ${whenEn}`
  const infoTh = `${service} · ${booking.hours} ชม. · ${place} · ${whenTh}`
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

/**
 * The job card: who and where, then the next step. Never shows the PIN.
 * "Customer didn't show" only appears 15 minutes after a valid check-in.
 */
export function jobFlex(booking: BookingRec, now: number, noShowAfterMs: number): LineMessage {
  const first = booking.customerName.trim().split(/\s+/)[0] ?? ''
  const digits = booking.customerPhone.replace(/\D/g, '')
  const rows: [string, string][] = [
    [both('Customer', 'ลูกค้า').replace('\n', ' · '), first],
    [both('When', 'เวลา').replace('\n', ' · '), whenText(booking)],
    [both('Place', 'สถานที่').replace('\n', ' · '), booking.placeName],
  ]
  if (booking.notes) rows.push([both('Notes', 'หมายเหตุ').replace('\n', ' · '), booking.notes])
  const id = booking.id
  const buttons: { label: string; action: Record<string, unknown>; primary?: boolean }[] = []
  if (digits) {
    buttons.push({ label: 'WhatsApp', action: { type: 'uri', label: 'WhatsApp', uri: `https://wa.me/${digits}` } })
    buttons.push({ label: 'Call', action: { type: 'uri', label: both('Call', 'โทร'), uri: `tel:${booking.customerPhone.trim().startsWith('+') ? '+' : ''}${digits}` } })
  }
  buttons.push({ label: 'Map', action: { type: 'uri', label: both('Map', 'แผนที่'), uri: mapUrl(booking) } })
  if (booking.status === 'assigned') buttons.push({ label: 'On my way', action: postback(both('On my way', 'ไปแล้ว'), `a=enroute&b=${id}`), primary: true })
  if (booking.status === 'en_route' && !booking.checkedInAt) buttons.push({ label: "I'm here", action: postback(both("I'm here", 'ถึงแล้ว'), `a=here&b=${id}`), primary: true })
  if (booking.status === 'en_route' && booking.checkedInAt) {
    buttons.push({ label: 'Enter PIN', action: postback(both('Enter PIN', 'ใส่ PIN'), `a=pin&b=${id}`), primary: true })
    if (now - booking.checkedInAt.getTime() >= noShowAfterMs) buttons.push({ label: 'No show', action: postback(both('No-show', 'ลูกค้าไม่มา'), `a=noshow&b=${id}`) })
  }
  if (booking.status === 'in_progress') buttons.push({ label: 'Done', action: postback(both('Done', 'เสร็จแล้ว'), `a=done&b=${id}`), primary: true })
  return flex(both(`Job ${booking.reference}`, `งาน ${booking.reference}`), bubble(`${booking.reference}`, rows, buttons))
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
    both("💰 Paid every Monday for last week's jobs · arrives in 1–2 business days", '💰 จ่ายทุกวันจันทร์สำหรับงานสัปดาห์ก่อน · เงินเข้าใน 1–2 วันทำการ'),
    both('🔒 Stored encrypted, used only to pay you', '🔒 ข้อมูลถูกเข้ารหัส ใช้เพื่อจ่ายเงินให้คุณเท่านั้น'),
  ]
  return flex(
    both(`Welcome to Tripframe, ${name}! Add your Thai bank account to get paid: ${link}`, `ยินดีต้อนรับสู่ Tripframe คุณ${name}! เพิ่มบัญชีธนาคารไทยเพื่อรับเงิน: ${link}`),
    bubble(title, lines.map((line) => ['', line] as [string, string]), [{ label: 'Add bank details', primary: true, action: { type: 'uri', label: both('Add bank details', 'เพิ่มบัญชีธนาคาร'), uri: link } }]),
  )
}

/** After the payout form is saved: one card that says they are linked and how jobs work. */
export function allSetCard(): LineMessage {
  const lines = [
    both('1️⃣ A job offer arrives with your earnings → tap Accept fast', '1️⃣ ข้อเสนองานพร้อมรายได้จะส่งมาที่นี่ → กดรับงานให้เร็ว'),
    both('2️⃣ Message the customer, go to the pin', '2️⃣ ส่งข้อความหาลูกค้า แล้วไปที่จุดนัดพบ'),
    both("3️⃣ Meet → enter the customer's 4-digit PIN (payment guaranteed)", '3️⃣ พบลูกค้า → กรอกรหัส PIN 4 หลักของลูกค้า (รับประกันว่าได้เงิน)'),
    both('4️⃣ Tap Done after the shoot → paid Monday', '4️⃣ กด Done หลังถ่ายเสร็จ → รับเงินวันจันทร์'),
    both('Customer no-show after 15 min? You still get paid the first hour.', 'ลูกค้าไม่มาภายใน 15 นาที? คุณยังได้ค่าจ้างชั่วโมงแรก'),
  ]
  return flex(
    both("You're all set! How jobs work", 'พร้อมแล้ว! วิธีการรับงาน'),
    bubble(both("You're all set! How jobs work", 'พร้อมแล้ว! วิธีการรับงาน'), lines.map((line) => ['', line] as [string, string]), []),
  )
}

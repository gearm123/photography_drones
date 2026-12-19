// LINE message builders. Every text is Thai and English. Pure functions, so they are easy to test.
import { serviceTierNames, type ServiceId } from '../../src/lib/pricing.ts'
import type { BookingRec } from './dispatchEngine.ts'
import type { LineMessage } from './line.ts'

/** English first, Thai second. */
export const both = (en: string, th: string) => `${en}\n${th}`

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
export const mapUrl = (b: Pick<BookingRec, 'lat' | 'lng' | 'placeName'>) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.lat != null && b.lng != null ? `${b.lat},${b.lng}` : b.placeName)}`

const whenText = (b: BookingRec) =>
  b.mode === 'now'
    ? both('As soon as possible', 'ทันที')
    : `${new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Bangkok' }).format(b.startAt)} (Thailand)`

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
    contents: [
      { type: 'text', text: label, size: 'xs', color: '#888888' },
      { type: 'text', text: value, size: 'sm', wrap: true },
    ],
  }
}

function bubble(title: string, rows: [string, string][], buttons: { label: string; action: Record<string, unknown>; primary?: boolean }[]) {
  return {
    type: 'bubble',
    body: {
      type: 'box',
      layout: 'vertical',
      contents: [{ type: 'text', text: title, weight: 'bold', size: 'lg', wrap: true }, ...rows.map(([label, value]) => row(label, value))],
    },
    footer: {
      type: 'box',
      layout: 'vertical',
      spacing: 'sm',
      contents: buttons.map((button) => ({ type: 'button', style: button.primary ? 'primary' : 'secondary', height: 'sm', action: button.action })),
    },
  }
}

const flex = (altText: string, contents: Record<string, unknown>): LineMessage => ({ type: 'flex', altText: clip(altText, 400), contents })

export type Pay = { amount: number; currency: string }

/** A job offer: accept at 20/40/60 minutes away (now) or just accept (scheduled), or decline. */
export function offerFlex(booking: BookingRec, offerId: string, pay: Pay): LineMessage {
  const service = serviceTierNames[booking.service as ServiceId] ?? booking.service
  const accept =
    booking.mode === 'now'
      ? [20, 40, 60].map((minutes) => ({ label: `Accept ${minutes} · รับ ${minutes}`, action: postback(`Accept ${minutes} · รับ ${minutes}`, `a=accept&o=${offerId}&e=${minutes}`), primary: true }))
      : [{ label: 'Accept', action: postback('Accept · รับงาน', `a=accept&o=${offerId}&e=30`), primary: true }]
  return flex(
    both(`New job: ${service}, ${booking.hours}h`, `งานใหม่: ${service} ${booking.hours} ชม.`),
    bubble(
      both('New job', 'งานใหม่').replace('\n', ' · '),
      [
        [both('Service', 'บริการ').replace('\n', ' · '), `${service}, ${booking.hours} h`],
        [both('When', 'เวลา').replace('\n', ' · '), whenText(booking)],
        [both('Place', 'สถานที่').replace('\n', ' · '), booking.placeName],
        [both('You earn', 'รายได้').replace('\n', ' · '), `${pay.amount} ${pay.currency}`],
      ],
      [...accept, { label: "Can't", action: postback("Can't · ไม่ได้", `a=decline&o=${offerId}`) }],
    ),
  )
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
  if (digits) buttons.push({ label: 'WhatsApp', action: { type: 'uri', label: 'WhatsApp', uri: `https://wa.me/${digits}` } })
  buttons.push({ label: 'Map', action: { type: 'uri', label: 'Map · แผนที่', uri: mapUrl(booking) } })
  if (booking.status === 'assigned') buttons.push({ label: 'On my way', action: postback('On my way · ไปแล้ว', `a=enroute&b=${id}`), primary: true })
  if (booking.status === 'en_route' && !booking.checkedInAt) buttons.push({ label: "I'm here", action: postback("I'm here · ถึงแล้ว", `a=here&b=${id}`), primary: true })
  if (booking.status === 'en_route' && booking.checkedInAt) {
    buttons.push({ label: 'Enter PIN', action: postback('Enter PIN · ใส่ PIN', `a=pin&b=${id}`), primary: true })
    if (now - booking.checkedInAt.getTime() >= noShowAfterMs) buttons.push({ label: 'No show', action: postback("No-show · ลูกค้าไม่มา", `a=noshow&b=${id}`) })
  }
  if (booking.status === 'in_progress') buttons.push({ label: 'Done', action: postback('Done · เสร็จแล้ว', `a=done&b=${id}`), primary: true })
  return flex(both(`Job ${booking.reference}`, `งาน ${booking.reference}`), bubble(`${booking.reference}`, rows, buttons))
}

export const text = (message: string): LineMessage => ({ type: 'text', text: message })

/** A text with quick-reply buttons under it. */
export function withQuickReply(message: string, items: Record<string, unknown>[]): LineMessage {
  return { type: 'text', text: message, quickReply: { items: items.map((action) => ({ type: 'action', action })) } }
}

export const shareLocationReply = (message: string): LineMessage => withQuickReply(message, [{ type: 'location', label: 'Share location · ส่งตำแหน่ง' }])

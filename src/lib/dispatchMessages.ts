// The messages the admin copies to a photographer by hand: Thai first, English below.
import { photoBrief } from '../content/delivery.ts'
import type { DispatchBooking } from './dispatchAdmin.ts'

const islands: Record<string, string> = { 'Koh Samui': 'เกาะสมุย', 'Koh Phangan': 'เกาะพะงัน', 'Koh Tao': 'เกาะเต่า' }
const services: Record<string, { th: string; en: string }> = {
  phone: { th: 'ถ่ายด้วยโทรศัพท์', en: 'Phone photography' },
  camera: { th: 'ถ่ายด้วยกล้อง', en: 'Camera photography' },
  drone: { th: 'ถ่ายด้วยโดรน', en: 'Drone photography' },
}

const thailandTime = (locale: string, value: string) =>
  new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Bangkok' }).format(new Date(value))

/** Whether the job is still looking for a photographer, or has one who needs the details. */
export const jobMessageKind = (status: string): 'offer' | 'details' | null =>
  status === 'searching' ? 'offer' : ['assigned', 'en_route', 'in_progress', 'payment_issue'].includes(status) ? 'details' : null

/** Goes to photographers who do not have the job yet: nothing about the customer, their price or the exact place. */
export function jobOfferText(job: Pick<DispatchBooking, 'region' | 'mode' | 'startAt' | 'hours' | 'service' | 'photographerPay' | 'currency'>): string {
  const service = services[job.service] ?? { th: job.service, en: job.service }
  const pay = job.photographerPay === null ? null : `${job.photographerPay.toLocaleString('en-US')} ${job.currency}`
  const now = job.mode === 'now'
  const photos = photoBrief(job.service, job.hours)
  return [
    'มีงานถ่ายภาพ',
    `เกาะ: ${islands[job.region] ?? job.region}`,
    `เวลา: ${now ? 'ด่วน เร็วที่สุด (ส่งคำขอเมื่อ ' : ''}${thailandTime('th-TH', job.startAt)}${now ? ')' : ''} เวลาไทย`,
    `ระยะเวลา: ${job.hours} ชั่วโมง`,
    `บริการ: ${service.th}`,
    `ค่าจ้างช่างภาพ: ${pay ?? 'จะแจ้งให้ทราบ'}`,
    photos.th,
    'สนใจรับงาน ตอบกลับข้อความนี้',
    '',
    'Photo job available',
    `Island: ${job.region}`,
    `When: ${now ? 'As soon as possible (requested ' : ''}${thailandTime('en-GB', job.startAt)}${now ? ')' : ''} Thailand time`,
    `Hours: ${job.hours}`,
    `Service: ${service.en}`,
    `Your pay: ${pay ?? 'we will tell you'}`,
    photos.en,
    'Reply to this message if you want the job.',
  ].join('\n')
}

/** Goes to the assigned photographer. The PIN is never part of it: the customer gives it in person. */
export function jobDetailsText(job: Pick<DispatchBooking, 'reference' | 'customerName' | 'whatsappUrl' | 'placeName' | 'mapUrl' | 'notes' | 'service' | 'hours'>): string {
  const firstName = job.customerName.trim().split(/\s+/)[0] ?? ''
  const photos = photoBrief(job.service, job.hours)
  const lines = (labels: string[], ask: string) =>
    [
      `${labels[0]}: ${job.reference}`,
      `${labels[1]}: ${firstName}`,
      job.whatsappUrl ? `WhatsApp: ${job.whatsappUrl}` : '',
      `${labels[2]}: ${job.placeName}`,
      `${labels[3]}: ${job.mapUrl}`,
      job.notes ? `${labels[4]}: ${job.notes}` : '',
      ask,
    ].filter(Boolean)
  return [
    ...lines(['หมายเลขการจอง', 'ลูกค้า', 'จุดนัดพบ', 'แผนที่', 'หมายเหตุ'], 'เมื่อพบลูกค้า ให้ขอรหัส PIN 4 หลักจากลูกค้า แล้วส่งให้เราเพื่อเริ่มงาน'),
    photos.th,
    '',
    ...lines(['Booking', 'Customer', 'Meeting point', 'Map', 'Notes'], 'Ask the customer for their 4-digit PIN when you meet. Send it to us to start the job.'),
    photos.en,
  ].join('\n')
}

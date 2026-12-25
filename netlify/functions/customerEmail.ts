import { customerBookingUrl } from '../../src/lib/bookingLink.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { BOOKING_URL } from '../../src/seo/site.ts'

type Row = Record<string, unknown>
export type CustomerEmail = 'authorized' | 'assigned' | 'no_match' | 'photographer_dropped' | 'cancelled'

const FROM = 'Tripframe <bookings@gettripframe.com>'

const thaiTime = (value: unknown) =>
  `${new Date(value as string | Date).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', dateStyle: 'full', timeStyle: 'short' })} (Thailand time)`

/** `note` says what happened to the money, which only the caller of a cancellation knows. */
function message(kind: CustomerEmail, booking: Row, note: string): { subject: string; lines: string[] } {
  const reference = String(booking.reference)
  const site = process.env.BOOKING_SITE_URL?.trim() || BOOKING_URL
  const link = customerBookingUrl({ id: booking.id, customer_token: booking.customer_token }, site)
  switch (kind) {
    case 'authorized':
      return {
        subject: `${reference}: we're confirming your photographer`,
        lines: ["We're confirming your photographer.", 'Your money is only held. It has not been charged.', `Your booking: ${link}`],
      }
    case 'assigned':
      return {
        subject: `${reference}: your photographer is confirmed`,
        lines: [
          'Your photographer is confirmed.',
          `Place: ${String(booking.place_name ?? booking.meeting_point ?? '')}\nTime: ${booking.mode === 'now' ? 'As soon as possible, booked for ' : ''}${thaiTime(booking.start_at)}`,
          `Your PIN is on your booking page. Give it to your photographer when you meet: ${link}`,
        ],
      }
    case 'no_match':
      return {
        subject: `${reference}: we could not find a photographer`,
        lines: ['Sorry, we could not find a photographer for your booking.', 'Nothing was charged.', `Book another time: ${site}`],
      }
    case 'photographer_dropped':
      return {
        subject: `${reference}: your photographer cancelled`,
        lines: ["Sorry, your photographer can no longer make it. We're looking for another one.", `Your booking: ${link}`],
      }
    case 'cancelled':
      return {
        subject: `${reference}: your booking was cancelled`,
        lines: ['Sorry, we cancelled your booking.', note, `Your booking: ${link}`],
      }
  }
}

/**
 * Emails the customer through Resend, once per booking and kind, or once per assignment when `assignedAt` is given.
 * Does nothing without RESEND_API_KEY or a customer email.
 * Never throws: a failed email must not fail the booking.
 */
export async function sendCustomerEmail(db: QueryDatabase, bookingId: unknown, kind: CustomerEmail, note = '', assignedAt: Date | null = null): Promise<void> {
  const key = process.env.RESEND_API_KEY?.trim()
  if (!key) return
  const id = Number(bookingId)
  const sentAs = assignedAt ? `${kind}:${assignedAt.getTime()}` : kind
  try {
    const found = await db.sql`SELECT * FROM bookings WHERE id = ${id}`
    const booking = Array.isArray(found) ? (found as Row[])[0] : undefined
    const to = String(booking?.customer_email ?? '').trim()
    if (!booking || !to) return
    // Claimed before sending, so two events at once cannot both send.
    const claimed = await db.sql`INSERT INTO booking_emails (booking_id, kind) VALUES (${id}, ${sentAs}) ON CONFLICT DO NOTHING RETURNING kind`
    if (!Array.isArray(claimed) || claimed.length === 0) return
    try {
      const { subject, lines } = message(kind, booking, note)
      const replyTo = process.env.SUPPORT_EMAIL?.trim()
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: FROM,
          to: [to],
          ...(replyTo ? { reply_to: replyTo } : {}),
          subject,
          text: [`Hi ${String(booking.customer_name ?? '').trim()},`, ...lines.filter(Boolean), 'Tripframe'].join('\n\n'),
        }),
        signal: AbortSignal.timeout(5000),
      })
      if (!response.ok) throw new Error(`Resend returned ${response.status}.`)
    } catch (error) {
      // Not sent, so a later event may try again.
      await db.sql`DELETE FROM booking_emails WHERE booking_id = ${id} AND kind = ${sentAs}`
      throw error
    }
  } catch (error) {
    console.error(`customer email ${kind} failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

import { loadPricing } from '../../src/lib/pricing.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { lineSettings, realLineApi } from './line.ts'
import type { Earnings, LineStore } from './lineBot.ts'
import { lineMessenger } from './lineBot.ts'
import { markOnboardingSent } from './onboardingTracking.ts'
import { createOnboardingToken, createPayoutToken } from './payoutOnboarding.ts'
import { logMessenger, sqlDeps, sqlStore } from './dispatchStore.ts'
import type { BookingRec, Deps, Messenger } from './dispatchEngine.ts'

type Row = Record<string, unknown>
const rows = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : [])
const text = (value: unknown) => (value == null ? '' : String(value))

export function sqlLineStore(db: QueryDatabase): LineStore {
  const dispatch = sqlStore(db)
  /** What the photographer earns for a booking: first-hour pay plus extra-hour pay, from the pricing config. */
  const payFor = async (row: { country: string | null; service: string; hours: number; photographerPay: number | null }) => {
    const pricing = await loadPricing(db, row.country ?? '')
    const tier = pricing.tiers.find((item) => item.id === row.service)
    return { amount: row.photographerPay ?? (tier ? tier.payFirstHour + tier.payExtraHour * (row.hours - 1) : 0), currency: pricing.currency }
  }
  const bookingsOf = async (found: Row[]): Promise<BookingRec[]> =>
    (await Promise.all(found.map((row) => dispatch.booking(text(row.id))))).filter((item): item is BookingRec => item !== null)

  return {
    async claimEvent(eventId) {
      return rows(await db.sql`INSERT INTO line_webhook_events (event_id) VALUES (${eventId}) ON CONFLICT DO NOTHING RETURNING event_id`).length > 0
    },
    async applicationOf(userId) {
      const row = rows(await db.sql`
        SELECT l.status FROM photographer_availability av JOIN photographer_leads l ON l.id = av.photographer_id WHERE av.channel = ${userId} LIMIT 1
      `)[0]
      return row?.status === 'pending' ? 'pending' : row?.status === 'rejected' ? 'rejected' : null
    },
    async byUser(userId) {
      const row = rows(await db.sql`
        SELECT l.id, l.name, av.language FROM photographer_availability av JOIN photographer_leads l ON l.id = av.photographer_id
        WHERE av.channel = ${userId} AND l.status NOT IN ('pending', 'rejected') LIMIT 1
      `)[0]
      return row ? { id: text(row.id), name: text(row.name).split(/\s+/)[0] ?? '', language: row.language === 'en' ? 'en' : 'th' } : null
    },
    async redeemLinkToken(token) {
      const row = rows(await db.sql`
        UPDATE line_link_tokens t SET used_at = now()
        FROM photographer_leads l
        WHERE t.token = ${token} AND t.used_at IS NULL AND l.id = t.photographer_id AND l.status = 'approved'
        RETURNING l.id, l.name
      `)[0]
      return row ? { id: text(row.id), name: text(row.name).split(/\s+/)[0] ?? '', language: 'th' } : null
    },
    async setLanguage(photographerId, language) {
      await db.sql`
        INSERT INTO photographer_availability (photographer_id, language, updated_at) VALUES (${Number(photographerId)}, ${language}, now())
        ON CONFLICT (photographer_id) DO UPDATE SET language = EXCLUDED.language, updated_at = now()
      `
    },
    async payoutComplete(photographerId) {
      return rows(await db.sql`SELECT 1 FROM photographer_payout_methods WHERE photographer_id = ${Number(photographerId)} AND method = 'bank'`).length > 0
    },
    createPayoutToken: (photographerId) => createPayoutToken(db, photographerId),
    createOnboardingToken: (userId) => createOnboardingToken(db, userId),
    markOnboardingSent: (target, ok) => markOnboardingSent(db, target, ok),
    async unlinkedInfo(userId) {
      const row = rows(await db.sql`SELECT language, submitted_at FROM line_unlinked_users WHERE line_user_id = ${userId}`)[0]
      return { language: row?.language === 'en' ? 'en' : row?.language === 'th' ? 'th' : null, submitted: Boolean(row?.submitted_at) }
    },
    async setUnlinkedLanguage(userId, language) {
      await db.sql`UPDATE line_unlinked_users SET language = ${language} WHERE line_user_id = ${userId}`
    },
    async link(photographerId, userId) {
      await db.sql`
        INSERT INTO photographer_availability (photographer_id, channel, updated_at) VALUES (${Number(photographerId)}, ${userId}, now())
        ON CONFLICT (photographer_id) DO UPDATE SET channel = EXCLUDED.channel, updated_at = now()
      `
      await db.sql`DELETE FROM line_unlinked_users WHERE line_user_id = ${userId}`
    },
    async rememberUnlinked(userId, displayName) {
      await db.sql`
        INSERT INTO line_unlinked_users (line_user_id, display_name) VALUES (${userId}, ${displayName})
        ON CONFLICT (line_user_id) DO UPDATE SET display_name = COALESCE(EXCLUDED.display_name, line_unlinked_users.display_name), last_seen_at = now()
      `
    },
    async unlink(photographerId) {
      await db.sql`UPDATE photographer_availability SET channel = NULL, available = false, updated_at = now() WHERE photographer_id = ${Number(photographerId)}`
    },
    async setAvailable(photographerId, available) {
      await db.sql`
        INSERT INTO photographer_availability (photographer_id, available, updated_at) VALUES (${Number(photographerId)}, ${available}, now())
        ON CONFLICT (photographer_id) DO UPDATE SET available = EXCLUDED.available, updated_at = now()
      `
    },
    async getState(userId) {
      const row = rows(await db.sql`SELECT state FROM line_state WHERE line_user_id = ${userId}`)[0]
      return row ? text(row.state) : null
    },
    async setState(userId, state) {
      if (state === null) await db.sql`DELETE FROM line_state WHERE line_user_id = ${userId}`
      else {
        await db.sql`
          INSERT INTO line_state (line_user_id, state) VALUES (${userId}, ${state})
          ON CONFLICT (line_user_id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()
        `
      }
    },
    async jobs(photographerId) {
      return bookingsOf(rows(await db.sql`
        SELECT id FROM bookings WHERE assigned_photographer_id = ${Number(photographerId)} AND status IN ('assigned', 'en_route', 'in_progress') ORDER BY start_at
      `))
    },
    pay: (booking) => payFor(booking),
    async earnings(photographerId): Promise<Earnings> {
      const id = Number(photographerId)
      const open = rows(await db.sql`
        SELECT l.pay, l.currency, b.reference FROM photographer_ledger l JOIN bookings b ON b.id = l.booking_id
        WHERE l.photographer_id = ${id} AND l.payout_id IS NULL ORDER BY l.id DESC
      `)
      const last = rows(await db.sql`SELECT amount, reference, paid_on FROM photographer_payouts WHERE photographer_id = ${id} ORDER BY id DESC LIMIT 1`)[0]
      return {
        unpaid: open.reduce((sum, row) => sum + Number(row.pay), 0),
        unpaidJobs: open.length,
        currency: text(open[0]?.currency ?? 'THB'),
        lastPayout: last ? { amount: Number(last.amount), paidOn: last.paid_on instanceof Date ? last.paid_on.toISOString().slice(0, 10) : text(last.paid_on).slice(0, 10), reference: text(last.reference) } : null,
        recent: open.slice(0, 5).map((row) => ({ reference: text(row.reference), amount: Number(row.pay) })),
      }
    },
    async dueReminders(now) {
      const found = rows(await db.sql`
        SELECT b.id, av.channel, av.language FROM bookings b JOIN photographer_availability av ON av.photographer_id = b.assigned_photographer_id
        WHERE b.status = 'assigned' AND b.mode = 'scheduled' AND b.reminder_sent_at IS NULL AND av.channel IS NOT NULL
          AND b.start_at > ${new Date(now)} AND b.start_at <= ${new Date(now + 2 * 3_600_000)}
      `)
      const due: { booking: BookingRec; userId: string; language: 'en' | 'th' }[] = []
      for (const row of found) {
        const booking = await dispatch.booking(text(row.id))
        if (booking) due.push({ booking, userId: text(row.channel), language: row.language === 'en' ? 'en' : 'th' })
      }
      return due
    },
    async dueSessionReminders(now) {
      const found = rows(await db.sql`
        SELECT b.id, av.channel, av.language FROM bookings b JOIN photographer_availability av ON av.photographer_id = b.assigned_photographer_id
        WHERE b.status = 'in_progress' AND b.session_started_at IS NOT NULL AND b.session_reminded_at IS NULL AND av.channel IS NOT NULL
          AND b.session_started_at + b.hours * interval '1 hour' - interval '10 minutes' <= ${new Date(now)}
          AND b.session_started_at + b.hours * interval '1 hour' > ${new Date(now)}
      `)
      const due: { booking: BookingRec; userId: string; language: 'en' | 'th' }[] = []
      for (const row of found) {
        const booking = await dispatch.booking(text(row.id))
        if (booking) due.push({ booking, userId: text(row.channel), language: row.language === 'en' ? 'en' : 'th' })
      }
      return due
    },
    async dueNoShowPrompts(now) {
      const found = rows(await db.sql`
        SELECT b.id, av.channel, av.language FROM bookings b JOIN photographer_availability av ON av.photographer_id = b.assigned_photographer_id
        WHERE b.status = 'en_route' AND b.checked_in_at IS NOT NULL AND av.channel IS NOT NULL
          AND (b.noshow_prompt_sent_at IS NULL OR b.noshow_prompt_sent_at < b.checked_in_at)
          AND b.checked_in_at + interval '15 minutes' <= ${new Date(now)}
      `)
      const due: { booking: BookingRec; userId: string; language: 'en' | 'th' }[] = []
      for (const row of found) {
        const booking = await dispatch.booking(text(row.id))
        if (booking) due.push({ booking, userId: text(row.channel), language: row.language === 'en' ? 'en' : 'th' })
      }
      return due
    },
    async markBankPrompted(photographerId) {
      await db.sql`UPDATE photographer_availability SET bank_prompted_at = COALESCE(bank_prompted_at, now()) WHERE photographer_id = ${Number(photographerId)}`
    },
    async dueBankReminders(now) {
      const found = rows(await db.sql`
        SELECT av.photographer_id, av.channel, av.language FROM photographer_availability av
        WHERE av.bank_prompted_at IS NOT NULL AND av.bank_reminded_at IS NULL AND av.channel IS NOT NULL
          AND av.bank_prompted_at + interval '24 hours' <= ${new Date(now)}
          AND NOT EXISTS (SELECT 1 FROM photographer_payout_methods pm WHERE pm.photographer_id = av.photographer_id AND pm.method = 'bank')
      `)
      return found.map((row) => ({ photographerId: text(row.photographer_id), userId: text(row.channel), language: (row.language === 'en' ? 'en' : 'th') as 'en' | 'th' }))
    },
    async markBankReminded(photographerId) {
      await db.sql`UPDATE photographer_availability SET bank_reminded_at = now() WHERE photographer_id = ${Number(photographerId)}`
    },
    async markNoShowPrompted(bookingId) {
      await db.sql`UPDATE bookings SET noshow_prompt_sent_at = now() WHERE id = ${Number(bookingId)}`
    },
    async markSessionReminded(bookingId) {
      await db.sql`UPDATE bookings SET session_reminded_at = now() WHERE id = ${Number(bookingId)}`
    },
    async markReminded(bookingId) {
      await db.sql`UPDATE bookings SET reminder_sent_at = now() WHERE id = ${Number(bookingId)}`
    },
  }
}

/** The messenger named by MESSENGER: "line" when it is configured, otherwise the "log" messenger. */
export function messengerFor(db: QueryDatabase): Messenger {
  const base = logMessenger(db)
  const line = lineSettings()
  if (process.env.MESSENGER?.trim() !== 'line') return base
  if (!line) {
    console.error('MESSENGER=line needs LINE_CHANNEL_SECRET and LINE_CHANNEL_ACCESS_TOKEN; using the log messenger.')
    return base
  }
  return lineMessenger(base, realLineApi(line.token), sqlLineStore(db), () => Date.now())
}

/** Storage, payments and the configured messenger together: what every dispatch entry point runs with. */
export function configuredDeps(db: QueryDatabase): Deps {
  return sqlDeps(db, messengerFor(db))
}

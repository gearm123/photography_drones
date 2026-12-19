import type { Config } from '@netlify/functions'
import { database } from './leadHttp.ts'

export default async function handler(): Promise<void> {
  const parsed = Number(process.env.PAYMENT_WINDOW_HOURS)
  const hours = Number.isFinite(parsed) && parsed > 0 ? parsed : 6
  try {
    const expired = await database().sql`
      UPDATE bookings SET status = 'expired', updated_at = now()
      WHERE status = 'payment_pending'
        AND (COALESCE(payment_pending_at, updated_at) < now() - make_interval(secs => ${hours * 3600})
          OR (mode = 'scheduled' AND start_at < now() + interval '2 hours'))
      RETURNING id
    `
    if (Array.isArray(expired) && expired.length > 0) console.log(`expired ${expired.length} unpaid booking(s)`)
  } catch (error) {
    console.error(`booking expiry failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

export const config: Config = { schedule: '*/15 * * * *' }

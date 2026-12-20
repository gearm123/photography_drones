import type { Config } from '@netlify/functions'
import { exportWiseBatch, listPayouts, markPaid, savePayoutMethod } from './adminPayoutsApi.ts'
import { sessionIsValid } from './adminSession.ts'
import { database, json } from './leadHttp.ts'
import { lineSettings, realLineApi } from './line.ts'

export default async function handler(req: Request): Promise<Response> {
  if (!sessionIsValid(req)) return json(401, { error: 'Sign in required.' })
  const path = new URL(req.url).pathname.replace(/\/+$/, '')
  const db = database()
  if (path.endsWith('/wise-export')) return req.method === 'GET' ? exportWiseBatch(req, db) : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/pay')) {
    if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' })
    const line = process.env.MESSENGER?.trim() === 'line' ? lineSettings() : null
    return markPaid(req, db, {
      line: line ? realLineApi(line.token) : null,
      async languageOf(id) {
        const found = await db.sql`SELECT language FROM photographer_availability WHERE photographer_id = ${Number(id)}`
        const row = Array.isArray(found) ? (found[0] as { language?: unknown } | undefined) : undefined
        return row?.language === 'en' ? 'en' : 'th'
      },
      async lineUserOf(id) {
        const found = await db.sql`SELECT channel FROM photographer_availability WHERE photographer_id = ${Number(id)}`
        const row = Array.isArray(found) ? (found[0] as { channel?: unknown } | undefined) : undefined
        return row?.channel ? String(row.channel) : null
      },
    })
  }
  if (path.includes('/method/')) return req.method === 'PUT' ? savePayoutMethod(req, db) : json(405, { error: 'Method not allowed.' })
  return req.method === 'GET' ? listPayouts(req, db) : json(405, { error: 'Method not allowed.' })
}

export const config: Config = {
  path: ['/api/admin/payouts', '/api/admin/payouts/method/:id', '/api/admin/payouts/:id/pay', '/api/admin/payouts/wise-export'],
  method: ['GET', 'PUT', 'POST'],
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: 'ip' },
}

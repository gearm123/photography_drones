import type { Config } from '@netlify/functions'
import { mapPhotographer } from '../../src/lib/photographerRecord.ts'
import { agentKeyIsValid, sessionIsValid } from './adminSession.ts'
import { database, json, saveFailed } from './leadHttp.ts'

type LeadRow = Record<string, unknown>

/** One photographer lead, shaped like an entry of `photographers` in GET /api/admin/leads. */
export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') return json(405, { error: 'Method not allowed.' })
  if (!(sessionIsValid(req) || agentKeyIsValid(req))) return json(401, { error: 'Sign in required.' })

  const raw = new URL(req.url).pathname.split('/').filter(Boolean).at(-1) ?? ''
  const id = /^\d{1,18}$/.test(raw) ? Number(raw) : 0
  if (!Number.isSafeInteger(id) || id <= 0) return json(404, { error: 'Lead not found.' })

  try {
    const found = await database().sql<LeadRow>`
      SELECT id, name, email, phone, location, equipment, experience, availability, working_areas,
        hourly_rate_cents, currency, specialties, specialization, portfolio_urls, portfolio_url, status, created_at,
        line_id, utm_source, utm_campaign, phone_normalized, rating
      FROM photographer_leads
      WHERE id = ${id}
      LIMIT 1
    `
    const row = Array.isArray(found) ? found[0] : undefined
    if (!row) return json(404, { error: 'Lead not found.' })
    return json(200, { photographer: mapPhotographer(row) })
  } catch (error) {
    return saveFailed('admin lead', error)
  }
}

export const config: Config = {
  path: '/api/admin/leads/:id',
  method: 'GET',
  rateLimit: {
    windowLimit: 30,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

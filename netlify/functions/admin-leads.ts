import type { Config } from '@netlify/functions'
import { mapPhotographer } from '../../src/lib/photographerRecord.ts'
import { agentKeyIsValid, sessionIsValid } from './adminSession.ts'
import { database, json, saveFailed } from './leadHttp.ts'
import { saveQueuedEvents } from './eventQueue.ts'

type LeadRow = Record<string, unknown>

function text(value: unknown): string {
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  return ''
}

function mapTraveler(row: LeadRow) {
  return {
    id: text(row.id),
    name: text(row.name),
    email: text(row.email),
    destination: text(row.destination),
    serviceTier: text(row.service_tier),
    createdAt: text(row.created_at),
  }
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') return json(405, { error: 'Method not allowed.' })
  if (!(sessionIsValid(req) || agentKeyIsValid(req))) return json(401, { error: 'Sign in required.' })

  try {
    const db = database()
    const travelers = await db.sql<LeadRow>`
      SELECT id, name, email, destination, service_tier, created_at
      FROM traveler_leads
      ORDER BY created_at DESC
      LIMIT 500
    `
    const photographers = await db.sql<LeadRow>`
      SELECT
        id,
        name,
        email,
        phone,
        location,
        equipment,
        experience,
        availability,
        working_areas,
        hourly_rate_cents,
        currency,
        specialties,
        specialization,
        portfolio_urls,
        portfolio_url,
        status,
        created_at,
        line_id,
        utm_source,
        utm_campaign,
        phone_normalized,
        rating,
        source,
        sample_photos
      FROM photographer_leads
      ORDER BY created_at DESC
      LIMIT 500
    `
    // New applications made in LINE per day (Thailand dates), for measuring ads.
    const perDay = await db.sql<LeadRow>`
      SELECT to_char(created_at AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD') AS day, count(*) AS n FROM photographer_leads
      WHERE source = 'line' AND created_at > now() - interval '14 days' GROUP BY 1 ORDER BY 1 DESC
    `
    await saveQueuedEvents(database)
    // The /line bridge page over the last 7 days.
    const pageEvents = await db.sql<LeadRow>`
      SELECT platform, event, count(*) AS n FROM line_page_events
      WHERE created_at > now() - interval '7 days' GROUP BY 1, 2
    `
    const mapped = (Array.isArray(photographers) ? photographers : []).map(mapPhotographer)
    return json(200, {
      travelers: (Array.isArray(travelers) ? travelers : []).map(mapTraveler),
      photographers: mapped,
      lineApplicationsPerDay: (Array.isArray(perDay) ? perDay : []).map((row) => ({ date: text(row.day).slice(0, 10), count: Number(row.n) })),
      linePageEvents: (Array.isArray(pageEvents) ? pageEvents : []).map((row) => ({ platform: text(row.platform), event: text(row.event), count: Number(row.n) })),
    })
  } catch (error) {
    return saveFailed('admin leads', error)
  }
}

export const config: Config = {
  path: '/api/admin/leads',
  method: 'GET',
}

import type { Config } from '@netlify/functions'
import { sessionIsValid } from './adminSession.ts'
import { database, json, saveFailed } from './leadHttp.ts'

/** What the "log" messenger "sent": offers, assignments, customer updates and admin alerts, newest first. */
export default async function handler(req: Request): Promise<Response> {
  if (!sessionIsValid(req)) return json(401, { error: 'Sign in required.' })
  try {
    const found = await database().sql`SELECT id, created_at, kind, recipient, subject, body FROM dispatch_outbox ORDER BY id DESC LIMIT 200`
    return json(200, { messages: Array.isArray(found) ? found : [] })
  } catch (error) {
    return saveFailed('admin outbox', error)
  }
}

export const config: Config = { path: '/api/admin/outbox', method: ['GET'], rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: 'ip' } }

import type { Config } from '@netlify/functions'
import { sessionIsValid } from './adminSession.ts'
import { funnelReport } from './bookingEventApi.ts'
import { database, json } from './leadHttp.ts'
import { saveQueuedEvents } from './eventQueue.ts'

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') return json(405, { error: 'Method not allowed.' })
  if (!sessionIsValid(req)) return json(401, { error: 'Sign in required.' })
  await saveQueuedEvents(database)
  return funnelReport(req, database())
}

export const config: Config = {
  path: '/api/admin/funnel',
  method: 'GET',
  rateLimit: { windowLimit: 60, windowSize: 60, aggregateBy: 'ip' },
}

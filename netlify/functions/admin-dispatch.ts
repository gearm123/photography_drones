import type { Config } from '@netlify/functions'
import { dispatchAction, listDispatch, listPhotographerDispatch, setAvailability, unlinkLine } from './adminDispatchApi.ts'
import { sessionIsValid } from './adminSession.ts'
import { database, json } from './leadHttp.ts'

export default async function handler(req: Request): Promise<Response> {
  if (!sessionIsValid(req)) return json(401, { error: 'Sign in required.' })
  const path = new URL(req.url).pathname.replace(/\/+$/, '')
  const db = database()
  if (path.endsWith('/availability')) return req.method === 'POST' ? setAvailability(req, db) : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/line-unlink')) return req.method === 'POST' ? unlinkLine(req, db) : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/action')) return req.method === 'POST' ? dispatchAction(req, db) : json(405, { error: 'Method not allowed.' })
  if (req.method !== 'GET') return json(405, { error: 'Method not allowed.' })
  return path.endsWith('/photographers') ? listPhotographerDispatch(db) : listDispatch(db)
}

export const config: Config = {
  path: [
    '/api/admin/dispatch',
    '/api/admin/dispatch/photographers',
    '/api/admin/dispatch/photographers/:id/availability',
    '/api/admin/dispatch/photographers/:id/line-unlink',
    '/api/admin/dispatch/:id/action',
  ],
  method: ['GET', 'POST'],
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: 'ip' },
}

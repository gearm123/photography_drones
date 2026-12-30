import type { Config } from '@netlify/functions'
import { assignLineUser, confirmLineUser, createLineLink, dispatchAction, listDispatch, listOnboarding, listPhotographerDispatch, listUnlinkedLineUsers, resendPayoutLink, sendOnboarding, sendPhotographerOnboarding, setAvailability, setupLineMenu, unlinkLine } from './adminDispatchApi.ts'
import { sessionIsValid } from './adminSession.ts'
import { database, json } from './leadHttp.ts'
import { thenMarkWork } from './openWork.ts'

export default function handler(req: Request): Promise<Response> {
  return req.method === 'GET' ? route(req) : thenMarkWork(() => route(req))
}

async function route(req: Request): Promise<Response> {
  if (!sessionIsValid(req)) return json(401, { error: 'Sign in required.' })
  const path = new URL(req.url).pathname.replace(/\/+$/, '')
  const db = database()
  if (path.endsWith('/availability')) return req.method === 'POST' ? setAvailability(req, db) : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/line-link')) return req.method === 'POST' ? createLineLink(req, db) : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/line-assign')) return req.method === 'POST' ? assignLineUser(req, db) : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/line-confirm')) return req.method === 'POST' ? confirmLineUser(req, db) : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/line-onboard')) return req.method === 'POST' ? sendOnboarding(req, db) : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/send-onboarding')) return req.method === 'POST' ? sendPhotographerOnboarding(req, db) : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/payout-link')) return req.method === 'POST' ? resendPayoutLink(req, db) : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/line-menu')) return req.method === 'POST' ? setupLineMenu() : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/line-users')) return req.method === 'GET' ? listUnlinkedLineUsers(db) : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/line-unlink')) return req.method === 'POST' ? unlinkLine(req, db) : json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/action')) return req.method === 'POST' ? dispatchAction(req, db) : json(405, { error: 'Method not allowed.' })
  if (req.method !== 'GET') return json(405, { error: 'Method not allowed.' })
  if (path.endsWith('/onboarding')) return listOnboarding(db)
  return path.endsWith('/photographers') ? listPhotographerDispatch(db) : listDispatch(db)
}

export const config: Config = {
  path: [
    '/api/admin/dispatch',
    '/api/admin/dispatch/photographers',
    '/api/admin/dispatch/onboarding',
    '/api/admin/dispatch/photographers/:id/availability',
    '/api/admin/dispatch/photographers/:id/line-unlink',
    '/api/admin/dispatch/photographers/:id/line-link',
    '/api/admin/dispatch/photographers/:id/payout-link',
    '/api/admin/dispatch/photographers/:id/send-onboarding',
    '/api/admin/dispatch/line-users',
    '/api/admin/dispatch/line-menu',
    '/api/admin/dispatch/line-assign',
    '/api/admin/dispatch/line-confirm',
    '/api/admin/dispatch/line-onboard',
    '/api/admin/dispatch/:id/action',
  ],
  method: ['GET', 'POST'],
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: 'ip' },
}

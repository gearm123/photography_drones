import type { Config } from '@netlify/functions'
import { lookupBooking, cancelBooking, cancelPreview, mockAuthorize, rateBooking, readBooking, readCheckout, requestRefund, savePushToken } from './bookingApi.ts'
import { lineNotifier, type Notifier } from './refunds.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { database as databaseNow, json, withPublicCors } from './leadHttp.ts'
import { thenMarkWork } from './openWork.ts'

export default function handler(req: Request): Promise<Response> {
  return withPublicCors(req, () => (req.method === 'POST' ? thenMarkWork(() => route(req)) : route(req)))
}

/** `db` is read only when a route needs it. */
export function route(req: Request, database: () => QueryDatabase = databaseNow, notify: (db: QueryDatabase) => Notifier = lineNotifier): Promise<Response> {
  const path = new URL(req.url).pathname.replace(/\/+$/, '')
  // "lookup" is never a booking id, even if the platform hands it to this :id route.
  if (path.endsWith('/bookings/lookup')) return lookupBooking(req, database())
  if (path.endsWith('/push-token')) {
    return req.method === 'POST' ? savePushToken(req, database()) : Promise.resolve(json(405, { error: 'Method not allowed.' }))
  }
  if (path.endsWith('/rate')) return req.method === 'POST' ? rateBooking(req, database()) : Promise.resolve(json(405, { error: 'Method not allowed.' }))
  if (path.endsWith('/refund-request')) {
    if (req.method !== 'POST') return Promise.resolve(json(405, { error: 'Method not allowed.' }))
    const db = database()
    return requestRefund(req, db, notify(db))
  }
  if (path.endsWith('/cancel')) return req.method === 'POST' ? cancelBooking(req, database()) : Promise.resolve(json(405, { error: 'Method not allowed.' }))
  if (path.endsWith('/cancel-preview')) return req.method === 'GET' ? cancelPreview(req, database()) : Promise.resolve(json(405, { error: 'Method not allowed.' }))
  const authorizing = path.endsWith('/mock-authorize')
  if (authorizing !== (req.method === 'POST')) return Promise.resolve(json(405, { error: 'Method not allowed.' }))
  if (!authorizing) return path.endsWith('/checkout') ? readCheckout(req, database()) : readBooking(req, database())
  const origin = process.env.DEPLOY_PRIME_URL || process.env.URL || 'https://photography-invite.netlify.app'
  return mockAuthorize(req, database(), origin)
}

export const config: Config = {
  path: ['/api/bookings/:id', '/api/bookings/:id/checkout', '/api/bookings/:id/mock-authorize', '/api/bookings/:id/push-token', '/api/bookings/:id/cancel', '/api/bookings/:id/cancel-preview', '/api/bookings/:id/rate', '/api/bookings/:id/refund-request'],
  method: ['GET', 'POST', 'OPTIONS'],
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

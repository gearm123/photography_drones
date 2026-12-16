import type { Config } from '@netlify/functions'
import { mockAuthorize, readBooking, readCheckout } from './bookingApi.ts'
import { database, json } from './leadHttp.ts'

export default function handler(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname.replace(/\/+$/, '')
  const authorizing = path.endsWith('/mock-authorize')
  if (authorizing !== (req.method === 'POST')) return Promise.resolve(json(405, { error: 'Method not allowed.' }))
  if (!authorizing) return path.endsWith('/checkout') ? readCheckout(req, database()) : readBooking(req, database())
  const origin = process.env.DEPLOY_PRIME_URL || process.env.URL || 'https://photography-invite.netlify.app'
  return mockAuthorize(req, database(), origin)
}

export const config: Config = {
  path: ['/api/bookings/:id', '/api/bookings/:id/checkout', '/api/bookings/:id/mock-authorize'],
  method: ['GET', 'POST'],
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

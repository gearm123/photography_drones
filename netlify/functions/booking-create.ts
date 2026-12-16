import type { Config } from '@netlify/functions'
import { createBooking } from './bookingApi.ts'
import { database } from './leadHttp.ts'

export default function handler(req: Request): Promise<Response> {
  const origin = process.env.DEPLOY_PRIME_URL || process.env.URL || 'https://photography-invite.netlify.app'
  return createBooking(req, database(), origin)
}

export const config: Config = {
  path: '/api/bookings',
  method: 'POST',
  rateLimit: {
    windowLimit: 8,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

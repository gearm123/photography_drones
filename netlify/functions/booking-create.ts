import type { Config } from '@netlify/functions'
import { createBooking } from './bookingApi.ts'
import { database, withPublicCors } from './leadHttp.ts'
import { thenMarkWork } from './openWork.ts'

export default function handler(req: Request): Promise<Response> {
  const origin = process.env.DEPLOY_PRIME_URL || process.env.URL || 'https://photography-invite.netlify.app'
  return withPublicCors(req, () => thenMarkWork(() => createBooking(req, database(), origin)))
}

export const config: Config = {
  path: '/api/bookings',
  method: ['POST', 'OPTIONS'],
  rateLimit: {
    windowLimit: 8,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

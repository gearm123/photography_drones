import type { Config, Context } from '@netlify/functions'
import { recordBookingEvent } from './bookingEventApi.ts'
import { database, withPublicCors } from './leadHttp.ts'

export default function handler(req: Request, context: Context): Promise<Response> {
  return withPublicCors(req, () => recordBookingEvent(req, database, context.geo?.country?.code))
}

export const config: Config = {
  path: '/api/booking-event',
  method: ['POST', 'OPTIONS'],
  // One visit sends about a dozen events, and mobile visitors can share an address.
  rateLimit: {
    windowLimit: 120,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

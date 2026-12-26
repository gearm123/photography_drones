import type { Config } from '@netlify/functions'
import { recordBookingEvent } from './bookingEventApi.ts'
import { database, withPublicCors } from './leadHttp.ts'

export default function handler(req: Request): Promise<Response> {
  return withPublicCors(req, () => recordBookingEvent(req, database))
}

export const config: Config = {
  path: '/api/booking-event',
  method: ['POST', 'OPTIONS'],
  // One visit sends about ten events, and mobile visitors can share an address.
  rateLimit: {
    windowLimit: 120,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

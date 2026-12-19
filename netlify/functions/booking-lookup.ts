import type { Config } from '@netlify/functions'
import { lookupBooking } from './bookingApi.ts'
import { database, withPublicCors } from './leadHttp.ts'

export default function handler(req: Request): Promise<Response> {
  return withPublicCors(req, () => lookupBooking(req, database()))
}

export const config: Config = {
  path: '/api/bookings/lookup',
  method: ['POST', 'OPTIONS'],
  // Tight on purpose: a reference plus a phone number opens a booking.
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: 'ip' },
}

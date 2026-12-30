import type { Config } from '@netlify/functions'
import { actOnBooking, listBookings } from './adminBookingApi.ts'
import { sessionIsValid } from './adminSession.ts'
import { database, json } from './leadHttp.ts'
import { thenMarkWork } from './openWork.ts'

export default async function handler(req: Request): Promise<Response> {
  if (!sessionIsValid(req)) return json(401, { error: 'Sign in required.' })
  const action = new URL(req.url).pathname.replace(/\/+$/, '').endsWith('/action')
  if (action !== (req.method === 'POST')) return json(405, { error: 'Method not allowed.' })
  return action ? thenMarkWork(() => actOnBooking(req, database())) : listBookings(req, database())
}

export const config: Config = {
  path: ['/api/admin/bookings', '/api/admin/bookings/:id/action'],
  method: ['GET', 'POST'],
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

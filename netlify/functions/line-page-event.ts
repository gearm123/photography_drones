import type { Config } from '@netlify/functions'
import { queueEvent } from './eventQueue.ts'
import { database } from './leadHttp.ts'

export default function handler(req: Request): Promise<Response> {
  return queueEvent(req, 'line', database)
}

export const config: Config = {
  path: '/api/line-page-event',
  method: 'POST',
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

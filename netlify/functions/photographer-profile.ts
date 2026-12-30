import type { Config } from '@netlify/functions'
import { readPhotographers } from './publicRead.ts'

export default function handler(req: Request): Promise<Response> {
  return readPhotographers(req)
}

export const config: Config = {
  path: '/api/photographers/:id',
  method: 'GET',
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

import type { Config } from '@netlify/functions'
import { publicPricing } from '../../src/lib/pricing.ts'
import { publicJson } from '../../src/lib/publicPhotographerApi.ts'

export default function handler(req: Request): Response {
  if (req.method !== 'GET') return publicJson(405, { error: 'Method not allowed.' })
  return publicJson(200, publicPricing(new URL(req.url).searchParams.get('country') ?? ''))
}

export const config: Config = {
  path: '/api/pricing',
  method: 'GET',
  rateLimit: {
    windowLimit: 60,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

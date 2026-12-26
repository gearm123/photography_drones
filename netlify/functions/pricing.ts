import type { Config } from '@netlify/functions'
import { loadPricing, toPublicPricing } from '../../src/lib/pricing.ts'
import { publicJson } from '../../src/lib/publicPhotographerApi.ts'
import { database } from './leadHttp.ts'
import { moneyBackOpen } from './moneyBack.ts'

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') return publicJson(405, { error: 'Method not allowed.' })
  const db = database()
  const pricing = await loadPricing(db, new URL(req.url).searchParams.get('country') ?? '')
  return publicJson(200, { ...toPublicPricing(pricing), moneyBack: await moneyBackOpen(db) })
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

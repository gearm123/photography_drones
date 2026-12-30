import type { Config } from '@netlify/functions'
import { clearPricingCache, loadPricing, toPublicPricing } from '../../src/lib/pricing.ts'
import { publicJson } from '../../src/lib/publicPhotographerApi.ts'
import { database } from './leadHttp.ts'
import { moneyBackOpen } from './moneyBack.ts'
import { cachedRead } from './openWork.ts'

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') return publicJson(405, { error: 'Method not allowed.' })
  const country = (new URL(req.url).searchParams.get('country') ?? '').trim().toLowerCase().slice(0, 40)
  const body = await cachedRead(`pricing:${country}`, async () => {
    // A failed query falls back to defaults, which must not be saved.
    let failed = false
    const db = database()
    const watched = {
      sql: async (strings: TemplateStringsArray, ...values: unknown[]) => {
        try {
          return await db.sql(strings, ...(values as never[]))
        } catch (error) {
          failed = true
          throw error
        }
      },
    } as unknown as typeof db
    clearPricingCache()
    const value = { ...toPublicPricing(await loadPricing(watched, country)), moneyBack: await moneyBackOpen(watched) }
    return { value, keep: !failed }
  })
  return publicJson(200, body)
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

import type { Config } from '@netlify/functions'
import { clearPricingCache, validatePricing, type PricingConfig } from '../../src/lib/pricing.ts'
import { sessionIsValid } from './adminSession.ts'
import { database, json, readJson, saveFailed } from './leadHttp.ts'
import { triggerPriceBuild } from './priceBuildHook.ts'
import { thenMarkWork } from './openWork.ts'

type Row = Record<string, unknown>

function toConfig(row: Row): PricingConfig | null {
  const parsed = validatePricing({
    country: row.country,
    currency: row.currency,
    defaultHours: row.default_hours,
    minHours: row.min_hours,
    maxHours: row.max_hours,
    tiers: typeof row.tiers === 'string' ? JSON.parse(row.tiers) : row.tiers,
    active: row.active,
    noShowFee: row.no_show_fee,
    lateCancelFee: row.late_cancel_fee,
    cancelFreeWindowNowMinutes: row.cancel_free_window_now_minutes,
    cancelFreeHoursScheduled: row.cancel_free_hours_scheduled,
  })
  return parsed.ok ? parsed.value : null
}

export default function handler(req: Request): Promise<Response> {
  return req.method === 'GET' ? route(req) : thenMarkWork(() => route(req))
}

async function route(req: Request): Promise<Response> {
  if (!sessionIsValid(req)) return json(401, { error: 'Sign in required.' })
  if (req.method !== 'GET') return savePricing(req, database())
  const db = database()
  try {
    const found = await db.sql<Row>`
      SELECT country, currency, default_hours, min_hours, max_hours, tiers, active, no_show_fee, late_cancel_fee, cancel_free_window_now_minutes, cancel_free_hours_scheduled
      FROM pricing_configs ORDER BY lower(country)
    `
    const pricing = (Array.isArray(found) ? found : []).flatMap((row) => toConfig(row) ?? [])
    return json(200, { pricing })
  } catch (error) {
    return saveFailed('pricing', error)
  }
}

export async function savePricing(req: Request, db: ReturnType<typeof database>): Promise<Response> {
  try {
    const parsed = await readJson(req, 'PUT')
    if (!parsed.ok) return parsed.response
    const checked = validatePricing(parsed.body)
    if (!checked.ok) return json(400, { error: checked.error })
    const c = checked.value
    // The same country in any letter case is one row.
    const saved = await db.sql<Row>`
      INSERT INTO pricing_configs (country, currency, default_hours, min_hours, max_hours, tiers, active, no_show_fee, late_cancel_fee, cancel_free_window_now_minutes, cancel_free_hours_scheduled, updated_at)
      VALUES (${c.country}, ${c.currency}, ${c.defaultHours}, ${c.minHours}, ${c.maxHours}, ${JSON.stringify(c.tiers)}::jsonb, ${c.active}, ${c.noShowFee}, ${c.lateCancelFee}, ${c.cancelFreeWindowNowMinutes}, ${c.cancelFreeHoursScheduled}, now())
      ON CONFLICT ((lower(country))) DO UPDATE SET
        currency = EXCLUDED.currency,
        default_hours = EXCLUDED.default_hours,
        min_hours = EXCLUDED.min_hours,
        max_hours = EXCLUDED.max_hours,
        tiers = EXCLUDED.tiers,
        active = EXCLUDED.active,
        no_show_fee = EXCLUDED.no_show_fee,
        late_cancel_fee = EXCLUDED.late_cancel_fee,
        cancel_free_window_now_minutes = EXCLUDED.cancel_free_window_now_minutes,
        cancel_free_hours_scheduled = EXCLUDED.cancel_free_hours_scheduled,
        updated_at = now()
      RETURNING country, currency, default_hours, min_hours, max_hours, tiers, active, no_show_fee, late_cancel_fee, cancel_free_window_now_minutes, cancel_free_hours_scheduled
    `
    clearPricingCache()
    await triggerPriceBuild()
    const row = Array.isArray(saved) ? saved[0] : undefined
    return json(200, { pricing: row ? toConfig(row) : c })
  } catch (error) {
    return saveFailed('pricing', error)
  }
}

export const config: Config = {
  path: '/api/admin/pricing',
  method: ['GET', 'PUT'],
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: 'ip' },
}

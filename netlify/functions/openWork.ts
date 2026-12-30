// Lets the database sleep: Netlify Blobs says whether anything changed, so nothing has to ask the database.
import { randomUUID } from 'node:crypto'
import { getDeployStore, getStore } from '@netlify/blobs'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'

type Store = ReturnType<typeof getStore>
const flagStore = (): Store => getStore({ name: 'open-work', consistency: 'strong' })
/** Per deploy, so new code never serves what old code cached. */
const cacheStore = (): Store => getDeployStore({ name: 'public-reads', consistency: 'strong' })
const CACHE_MS = 24 * 60 * 60 * 1000
const message = (error: unknown) => (error instanceof Error ? error.message : 'unknown error')

/** A value that is new after every markWork. */
const changedNow = async (flags: () => Store) => ((await flags().get('changed')) as unknown as string | null) ?? 'never'

/** Call after anything that may have opened a booking or job, or changed what the public routes show. */
export async function markWork(flags = flagStore): Promise<void> {
  try {
    await flags().set('changed', randomUUID())
  } catch (error) {
    console.error(`open-work flag not saved: ${message(error)}`)
  }
}

/** Runs a request that writes, then marks, also when it failed half way. */
export async function thenMarkWork(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run()
  } finally {
    await markWork()
  }
}

/** Whether a scheduled job still has something to come back for. */
async function hasWork(db: QueryDatabase): Promise<boolean> {
  const line = process.env.MESSENGER?.trim() === 'line'
  const found = await db.sql`
    SELECT 1 FROM bookings WHERE status IN ('payment_pending', 'searching', 'assigned', 'en_route', 'in_progress')
    UNION ALL
    SELECT 1 FROM photographer_availability av
    WHERE ${line}::boolean AND av.bank_prompted_at IS NOT NULL AND av.bank_reminded_at IS NULL AND av.channel IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM photographer_payout_methods pm WHERE pm.photographer_id = av.photographer_id AND pm.method = 'bank')
    LIMIT 1
  `
  return Array.isArray(found) && found.length > 0
}

/**
 * Runs a scheduled job unless the last run found nothing open and nothing has changed since.
 * "idle" holds the "changed" value that was read before looking, so a booking made during a run is not lost.
 * When the flags cannot be read, the job runs.
 */
export async function whileWorkIsOpen(db: () => QueryDatabase, run: (db: QueryDatabase) => Promise<void>, flags = flagStore): Promise<void> {
  let changed: string | null = null
  try {
    changed = await changedNow(flags)
    if (((await flags().get('idle')) as unknown) === changed) return
  } catch (error) {
    console.error(`open-work flag not read: ${message(error)}`)
  }
  const database = db()
  await run(database)
  if (changed === null || (await hasWork(database))) return
  await flags().set('idle', changed).catch((error: unknown) => console.error(`open-work flag not saved: ${message(error)}`))
}

/** A public read, answered from Blobs until something changes. `keep: false` is never saved. */
export async function cachedRead<T>(key: string, read: () => Promise<{ value: T; keep: boolean }>, flags = flagStore, cache = cacheStore): Promise<T> {
  let version: string | null = null
  const name = encodeURIComponent(key)
  try {
    version = await changedNow(flags)
    const hit = (await cache().get(name, { type: 'json' })) as { version: string; at: number; value: T } | null
    if (hit && hit.version === version && Date.now() - hit.at < CACHE_MS) return hit.value
  } catch (error) {
    console.error(`public cache not read: ${message(error)}`)
  }
  const { value, keep } = await read()
  if (keep && version !== null) {
    await cache().setJSON(name, { version, at: Date.now(), value }).catch((error: unknown) => console.error(`public cache not saved: ${message(error)}`))
  }
  return value
}

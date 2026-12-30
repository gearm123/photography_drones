// Visitor events wait in Netlify Blobs, so a page view does not wake the database.
import { randomUUID } from 'node:crypto'
import { getStore } from '@netlify/blobs'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { recordBookingEvent } from './bookingEventApi.ts'
import { recordLinePageEvent } from './linePageEventApi.ts'

type Kind = 'booking' | 'line'
type Queued = { kind: Kind; body: string; country?: string; at: number }
const queueStore = () => getStore({ name: 'visit-events', consistency: 'strong' })
const BATCH = 20
/** Stays inside the time a function may run; what is left is saved next time. */
const BUDGET_MS = 7000

const record = (item: Queued, db: () => QueryDatabase, at?: Date) => {
  const req = new Request('http://queue.local/', { method: 'POST', body: item.body })
  return item.kind === 'booking' ? recordBookingEvent(req, db, item.country, at) : recordLinePageEvent(req, db, at)
}

/** Checks an event without the database and queues it. If Blobs fails it is saved directly, as before. */
export async function queueEvent(req: Request, kind: Kind, db: () => QueryDatabase, country?: string, store = queueStore): Promise<Response> {
  if (req.method !== 'POST') return record({ kind, body: '', at: 0 }, db)
  const item: Queued = { kind, body: await req.text(), country, at: Date.now() }
  const checked = await record(item, () => ({ sql: async () => [] }) as unknown as QueryDatabase)
  if (checked.status !== 204) return checked
  try {
    await store().setJSON(`${item.at}-${randomUUID()}`, item)
    return checked
  } catch (error) {
    console.error(`event not queued: ${error instanceof Error ? error.message : 'unknown error'}`)
    return record(item, db)
  }
}

/** Saves the waiting events, oldest first. The database is not touched when there are none. */
export async function saveQueuedEvents(db: () => QueryDatabase, store = queueStore): Promise<void> {
  try {
    const { blobs } = await store().list()
    const keys = blobs.map((blob) => blob.key).sort()
    const started = Date.now()
    for (let next = 0; next < keys.length && Date.now() - started < BUDGET_MS; next += BATCH) {
      await Promise.all(keys.slice(next, next + BATCH).map(async (key) => {
        const item = (await store().get(key, { type: 'json' })) as Queued | null
        if (item && (await record(item, db, new Date(item.at))).status >= 500) return
        await store().delete(key)
      }))
    }
  } catch (error) {
    console.error(`queued events not saved: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

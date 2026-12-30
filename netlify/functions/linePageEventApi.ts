import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { json, saveFailed } from './leadHttp.ts'

const events = ['view', 'stay', 'tap', 'left']
const platforms = ['iphone', 'android', 'other']
const inApps = ['facebook', 'instagram', 'other']

/** `db` is read only once the event is known to be valid. */
export async function recordLinePageEvent(req: Request, db: () => QueryDatabase, at?: Date): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' })
  // sendBeacon posts a string as text/plain, so the content type is not checked.
  const raw = await req.text()
  let body: unknown = null
  try {
    if (raw.length <= 200) body = JSON.parse(raw)
  } catch {
    body = null
  }
  const { event, platform, inApp, ...rest } = (body ?? {}) as Record<string, unknown>
  const allowed = (value: unknown, list: string[]) => typeof value === 'string' && list.includes(value)
  if (!allowed(event, events) || !allowed(platform, platforms) || !allowed(inApp, inApps) || Object.keys(rest).length > 0) {
    return json(400, { error: 'Invalid event.' })
  }

  try {
    await db().sql`
      INSERT INTO line_page_events (event, platform, in_app, created_at)
      VALUES (${event as string}, ${platform as string}, ${inApp as string}, COALESCE(${at ?? null}::timestamptz, now()))
    `
    return new Response(null, { status: 204 })
  } catch (error) {
    return saveFailed('line page event', error)
  }
}

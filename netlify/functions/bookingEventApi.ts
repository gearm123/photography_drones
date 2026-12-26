import { funnelDevices, funnelEvents, funnelPeriods, type DeviceCounts, type FunnelDevice, type FunnelPeriod, type FunnelReport } from '../../src/lib/funnel.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { json, saveFailed } from './leadHttp.ts'

type Row = Record<string, unknown>

const DAY = 24 * 60 * 60 * 1000
/** Thailand is UTC+7 all year. */
const BANGKOK = 7 * 60 * 60 * 1000

const modes = ['now', 'scheduled']
const devices = ['iphone', 'android', 'desktop']
const inApps = ['facebook', 'instagram', 'other']
const details = ['name', 'phone', 'email', 'place', 'time', 'server', 'network']

export async function recordBookingEvent(req: Request, db: () => QueryDatabase): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' })
  // sendBeacon posts a string as text/plain, so the content type is not checked.
  const raw = await req.text()
  let body: unknown = null
  try {
    if (raw.length <= 500) body = JSON.parse(raw)
  } catch {
    body = null
  }
  const { visit, event, mode, source, device, inApp, ms, detail, ...rest } = (body ?? {}) as Record<string, unknown>
  const allowed = (value: unknown, list: readonly string[]) => typeof value === 'string' && list.includes(value)
  if (typeof visit !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(visit) || !allowed(event, funnelEvents) || Object.keys(rest).length > 0) {
    return json(400, { error: 'Invalid event.' })
  }
  // An optional value we do not know is left out, never stored as sent, and the event still counts.
  const known = (value: unknown, list: string[]) => (allowed(value, list) ? (value as string) : null)
  // A plain tag only, so an email address or a sentence cannot be stored here.
  const tag = typeof source === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(source) ? source.toLowerCase() : null
  // Missing means a normal browser; a value we do not know still means some app.
  const app = typeof inApp === 'string' && inApp !== '' ? (known(inApp, inApps) ?? 'other') : null
  const time = typeof ms === 'number' && Number.isInteger(ms) && ms >= 0 && ms <= DAY ? ms : null

  try {
    await db().sql`
      INSERT INTO booking_events (visit, event, detail, mode, source, device, in_app, ms)
      VALUES (${visit}, ${event as string}, ${known(detail, details) ?? ''}, ${known(mode, modes)}, ${tag}, ${known(device, devices)}, ${app}, ${time})
      ON CONFLICT (visit, event, detail) DO NOTHING
    `
    return new Response(null, { status: 204 })
  } catch (error) {
    return saveFailed('booking event', error)
  }
}

/** The period in Thailand days: from `start` up to, not including, `end`. */
export function periodRange(period: FunnelPeriod, now = Date.now()): { start: Date; end: Date } {
  const today = Math.floor((now + BANGKOK) / DAY) * DAY - BANGKOK
  const start = period === 'today' ? today : period === 'yesterday' ? today - DAY : today - 6 * DAY
  return { start: new Date(start), end: new Date(period === 'yesterday' ? today : today + DAY) }
}

const noCounts = (): DeviceCounts => ({ iphone: 0, android: 0, desktop: 0, unknown: 0 })

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2)
}

/** Counts visits, not rows. A visit matches the source, and has a device, if any of its events says so. */
export function summarizeFunnel(rows: Row[], source: string): Omit<FunnelReport, 'bookings'> {
  const visits = new Map<string, { sources: Set<string>; device: FunnelDevice; app: string; rows: Row[] }>()
  for (const row of rows) {
    const id = String(row.visit)
    const visit = visits.get(id) ?? { sources: new Set<string>(), device: 'unknown' as FunnelDevice, app: 'browser', rows: [] }
    visits.set(id, visit)
    visit.rows.push(row)
    if (row.source) visit.sources.add(String(row.source))
    if (row.device) visit.device = String(row.device) as FunnelDevice
    if (row.in_app) visit.app = String(row.in_app)
  }
  const all = [...visits.values()]
  const chosen = source === 'all' ? all : all.filter((visit) => visit.sources.has(source))
  const count = (matches: (row: Row) => boolean) => {
    const byDevice = noCounts()
    for (const visit of chosen) if (visit.rows.some(matches)) byDevice[visit.device] += 1
    return { visits: funnelDevices.reduce((sum, device) => sum + byDevice[device], 0), byDevice }
  }
  const total = count(() => true)
  const readyTimes = chosen.flatMap((visit) => visit.rows.filter((row) => row.event === 'ready' && row.ms != null).map((row) => Number(row.ms)))
  return {
    visits: total.visits,
    visitsByDevice: total.byDevice,
    visitsByApp: ['browser', ...inApps].map((app) => ({ app, visits: chosen.filter((visit) => visit.app === app).length })),
    steps: funnelEvents.map((event) => ({ event, ...count((row) => row.event === event) })),
    readyMedianMs: median(readyTimes),
    formErrors: details
      .map((field) => ({ field, ...count((row) => row.event === 'form_error' && row.detail === field) }))
      .filter((error) => error.visits > 0),
    sources: [...new Set(all.flatMap((visit) => [...visit.sources]))].sort(),
  }
}

export async function funnelReport(req: Request, db: QueryDatabase, now = Date.now()): Promise<Response> {
  const query = new URL(req.url).searchParams
  const period = funnelPeriods.find((item) => item.value === (query.get('period') ?? 'today'))?.value
  if (!period) return json(400, { error: 'Unknown period.' })
  const source = (query.get('source') ?? 'facebook').toLowerCase()
  const { start, end } = periodRange(period, now)

  try {
    const rows = await db.sql`
      SELECT visit, event, detail, source, device, in_app, ms FROM booking_events
      WHERE created_at >= ${start} AND created_at < ${end}
    `
    // PayPal holds the money first (authorized_at) and captures it later (paid_at); either one means the customer paid.
    const bookings = await db.sql`
      SELECT count(*) AS created, count(*) FILTER (WHERE paid_at IS NOT NULL OR authorized_at IS NOT NULL) AS paid
      FROM bookings WHERE created_at >= ${start} AND created_at < ${end}
    `
    const totals = (Array.isArray(bookings) ? (bookings as Row[]) : [])[0]
    const created = Number(totals?.created ?? 0)
    const paid = Number(totals?.paid ?? 0)
    const report: FunnelReport = {
      ...summarizeFunnel(Array.isArray(rows) ? (rows as Row[]) : [], source),
      bookings: { created, paid, unpaid: created - paid },
    }
    return json(200, report)
  } catch (error) {
    return saveFailed('admin funnel', error)
  }
}

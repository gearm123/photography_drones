import { funnelDevices, funnelEvents, funnelPeriods, funnelTouches, type DeviceCounts, type FunnelDevice, type FunnelPeriod, type FunnelReport, type NotReady, type Tally, type VisitRow } from '../../src/lib/funnel.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { json, saveFailed } from './leadHttp.ts'

type Row = Record<string, unknown>

const DAY = 24 * 60 * 60 * 1000
/** Thailand is UTC+7 all year. */
const BANGKOK = 7 * 60 * 60 * 1000

const modes = ['now', 'scheduled']
const devices = ['iphone', 'android', 'desktop']
const inApps = ['facebook', 'instagram', 'other']
const formDetails = ['name', 'phone', 'email', 'place', 'time', 'server', 'network']
const errorDetails = ['syntax', 'chunk_load', 'webgl', 'network', 'promise', 'other', 'own_script', 'external_script']
const errorPlaces = ['loading', 'home', 'search', 'confirm', 'form']
const nets = ['slow-2g', '2g', '3g', '4g']
/** "touch" says what was tapped, not how far the visit got. */
const pageEvents = funnelEvents.filter((event) => event !== 'touch')
/** The events that are steps forward, in order. */
const stages = pageEvents.filter((event) => event !== 'js_error' && event !== 'left')

/** `countryCode` comes from the server's own geo lookup; anything the client sends about it is rejected. */
export async function recordBookingEvent(req: Request, db: () => QueryDatabase, countryCode?: string, at?: Date): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' })
  // sendBeacon posts a string as text/plain, so the content type is not checked.
  const raw = await req.text()
  let body: unknown = null
  try {
    if (raw.length <= 1000) body = JSON.parse(raw)
  } catch {
    body = null
  }
  const { visit, event, mode, source, device, inApp, ms, detail, hidden, browserVersion, net, stage, where, ...rest } = (body ?? {}) as Record<string, unknown>
  const allowed = (value: unknown, list: readonly string[]) => typeof value === 'string' && list.includes(value)
  if (typeof visit !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(visit) || !allowed(event, funnelEvents) || Object.keys(rest).length > 0) {
    return json(400, { error: 'Invalid event.' })
  }
  if (event === 'touch' && !allowed(detail, funnelTouches)) return json(400, { error: 'Invalid event.' })
  // An optional value we do not know is left out, never stored as sent, and the event still counts.
  const known = (value: unknown, list: string[]) => (allowed(value, list) ? (value as string) : null)
  // A plain tag only, so an email address or a sentence cannot be stored here.
  const tag = typeof source === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(source) ? source.toLowerCase() : null
  // Missing means a normal browser; a value we do not know still means some app.
  const app = typeof inApp === 'string' && inApp !== '' ? (known(inApp, inApps) ?? 'other') : null
  const whole = (value: unknown, min: number, max: number) => (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null)
  const reason = known(detail, event === 'touch' ? [...funnelTouches] : event === 'js_error' ? errorDetails : formDetails) ?? ''
  const country = countryCode && /^[A-Z]{2}$/.test(countryCode) ? countryCode : null

  try {
    // A page can be left more than once, so "left" keeps the latest; every other event keeps the first.
    await db().sql`
      INSERT INTO booking_events (visit, event, detail, mode, source, device, in_app, ms, country, hidden, browser_version, net, stage, error_where, created_at)
      VALUES (${visit}, ${event as string}, ${reason}, ${known(mode, modes)}, ${tag}, ${known(device, devices)}, ${app}, ${whole(ms, 0, DAY)},
        ${country}, ${typeof hidden === 'boolean' ? hidden : null}, ${whole(browserVersion, 1, 999)}, ${known(net, nets)}, ${known(stage, pageEvents)}, ${event === 'js_error' ? known(where, errorPlaces) : null}, COALESCE(${at ?? null}::timestamptz, now()))
      ON CONFLICT (visit, event, detail) DO UPDATE
      SET ms = COALESCE(EXCLUDED.ms, booking_events.ms), stage = COALESCE(EXCLUDED.stage, booking_events.stage), net = COALESCE(EXCLUDED.net, booking_events.net)
      WHERE booking_events.event = 'left'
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

type Visit = { sources: Set<string>; device: FunnelDevice; app: string; country: string; rows: Row[] }

const has = (visit: Visit, event: string) => visit.rows.some((row) => row.event === event)

/** How many visits have each value. A visit counts once per value. Most common first. */
function tally(visits: Visit[], values: (visit: Visit) => unknown[]): Tally {
  const counts = new Map<string, number>()
  for (const visit of visits) {
    for (const value of new Set(values(visit).filter((value) => value != null).map(String))) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return [...counts].map(([value, count]) => ({ value, visits: count })).sort((a, b) => b.visits - a.visits || a.value.localeCompare(b.value))
}

/** What the page said when it was left, or else the furthest step that arrived. */
function lastStage(visit: Visit): string {
  const said = visit.rows.find((row) => row.event === 'left' && row.stage)?.stage
  return String(said ?? [...stages].reverse().find((stage) => has(visit, stage)) ?? 'unknown')
}

/** The later of the furthest step that arrived and the one the page named when it was left. */
function furthestStep(visit: Visit): string {
  const reached = visit.rows.flatMap((row) => [row.event, row.stage])
  return [...stages].reverse().find((stage) => reached.includes(stage)) ?? 'unknown'
}

const timeOf = (row: Row) => (row.created_at == null ? 0 : new Date(row.created_at as string | Date).getTime())

function visitRow(visit: Visit): VisitRow & { at: number } {
  const first = (event: string, key: string) => visit.rows.find((row) => row.event === event && row[key] != null)?.[key]
  const number = (value: unknown) => (value == null ? null : Number(value))
  const times = visit.rows.flatMap((row) => (row.created_at == null ? [] : [timeOf(row)]))
  const at = times.length ? Math.min(...times) : 0
  const hidden = first('open', 'hidden')
  return {
    at,
    time: at ? new Date(at + BANGKOK).toISOString().slice(0, 19).replace('T', ' ') : '',
    device: visit.device,
    app: visit.app,
    browserVersion: number(visit.rows.find((row) => row.browser_version != null)?.browser_version),
    hidden: typeof hidden === 'boolean' ? hidden : null,
    step: furthestStep(visit),
    readyMs: number(first('ready', 'ms')),
    leftMs: number(first('left', 'ms')),
    errors: [...new Set(visit.rows.filter((row) => row.event === 'js_error').map((row) => String(row.detail || 'unknown')))].sort(),
    touched: visit.rows
      .filter((row) => row.event === 'touch')
      .sort((a, b) => timeOf(a) - timeOf(b))
      .map((row) => String(row.detail)),
  }
}

function errorGroup(device: FunnelDevice, visits: Visit[]) {
  const errors = (visit: Visit) => visit.rows.filter((row) => row.event === 'js_error')
  return {
    device,
    visits: visits.length,
    errors: tally(visits, (visit) => errors(visit).map((row) => row.detail || 'unknown')),
    wheres: tally(visits, (visit) => errors(visit).map((row) => row.error_where || 'unknown')),
  }
}

function notReady(device: FunnelDevice, visits: Visit[]): NotReady {
  const rows = (visit: Visit, event: string) => visit.rows.filter((row) => row.event === event)
  return {
    device,
    visits: visits.length,
    leftMedianMs: median(visits.flatMap((visit) => rows(visit, 'left').filter((row) => row.ms != null).map((row) => Number(row.ms)))),
    stages: tally(visits, (visit) => [lastStage(visit)]),
    browserVersions: tally(visits, (visit) => visit.rows.map((row) => row.browser_version)),
    nets: tally(visits, (visit) => visit.rows.map((row) => row.net)),
    errors: tally(visits, (visit) => rows(visit, 'js_error').map((row) => row.detail || 'unknown')),
  }
}

/** Counts visits, not rows. A visit matches the source, and has a device or country, if any of its events says so. */
export function summarizeFunnel(rows: Row[], source: string, country = 'all'): Omit<FunnelReport, 'bookings'> {
  const visits = new Map<string, Visit>()
  for (const row of rows) {
    const id = String(row.visit)
    const visit = visits.get(id) ?? { sources: new Set<string>(), device: 'unknown' as FunnelDevice, app: 'browser', country: 'unknown', rows: [] }
    visits.set(id, visit)
    visit.rows.push(row)
    if (row.source) visit.sources.add(String(row.source))
    if (row.device) visit.device = String(row.device) as FunnelDevice
    if (row.in_app) visit.app = String(row.in_app)
    if (row.country) visit.country = String(row.country)
  }
  const all = [...visits.values()]
  const hiddenCopy = (visit: Visit) => !has(visit, 'ready') && visit.rows.some((row) => row.event === 'open' && row.hidden === true)
  const matching = source === 'all' ? all : all.filter((visit) => visit.sources.has(source))
  const fromSource = matching.filter((visit) => !hiddenCopy(visit))
  const chosen = country === 'all' ? fromSource : fromSource.filter((visit) => visit.country === country)
  const count = (matches: (row: Row) => boolean) => {
    const byDevice = noCounts()
    for (const visit of chosen) if (visit.rows.some(matches)) byDevice[visit.device] += 1
    return { visits: funnelDevices.reduce((sum, device) => sum + byDevice[device], 0), byDevice }
  }
  const total = count(() => true)
  const readyTimes = chosen.flatMap((visit) => visit.rows.filter((row) => row.event === 'ready' && row.ms != null).map((row) => Number(row.ms)))
  return {
    visitList: chosen
      .map(visitRow)
      .sort((a, b) => b.at - a.at)
      .slice(0, 200)
      .map(({ at: _at, ...row }) => row),
    visits: total.visits,
    hiddenCopies: matching.filter((visit) => hiddenCopy(visit) && (country === 'all' || visit.country === country)).length,
    visitsByDevice: total.byDevice,
    visitsByApp: ['browser', ...inApps].map((app) => ({ app, visits: chosen.filter((visit) => visit.app === app).length })),
    steps: pageEvents.map((event) => ({ event, ...count((row) => row.event === event) })),
    readyMedianMs: median(readyTimes),
    touches: funnelTouches
      .map((detail) => ({ detail, ...count((row) => row.event === 'touch' && row.detail === detail) }))
      .filter((touch) => touch.visits > 0),
    formErrors: formDetails
      .map((field) => ({ field, ...count((row) => row.event === 'form_error' && row.detail === field) }))
      .filter((error) => error.visits > 0),
    sources: [...new Set(all.flatMap((visit) => [...visit.sources]))].sort(),
    countries: [...new Set(all.map((visit) => visit.country))].sort(),
    // Not narrowed by the country filter, so countries can be compared.
    byCountry: tally(fromSource, (visit) => [visit.country]).map(({ value, visits }) => ({
      country: value,
      visits,
      ready: fromSource.filter((visit) => visit.country === value && has(visit, 'ready')).length,
    })),
    notReady: funnelDevices
      .map((device) => notReady(device, chosen.filter((visit) => visit.device === device && !has(visit, 'ready'))))
      .filter((group) => group.visits > 0),
    jsErrors: funnelDevices
      .map((device) => errorGroup(device, chosen.filter((visit) => visit.device === device && has(visit, 'js_error'))))
      .filter((group) => group.visits > 0),
  }
}

export async function funnelReport(req: Request, db: QueryDatabase, now = Date.now()): Promise<Response> {
  const query = new URL(req.url).searchParams
  const period = funnelPeriods.find((item) => item.value === (query.get('period') ?? 'today'))?.value
  if (!period) return json(400, { error: 'Unknown period.' })
  const source = (query.get('source') ?? 'facebook').toLowerCase()
  const asked = query.get('country') ?? 'all'
  const country = /^[a-z]{2}$/i.test(asked) ? asked.toUpperCase() : asked
  const { start, end } = periodRange(period, now)

  try {
    const rows = await db.sql`
      SELECT visit, event, detail, source, device, in_app, ms, country, hidden, browser_version, net, stage, error_where, created_at FROM booking_events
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
      ...summarizeFunnel(Array.isArray(rows) ? (rows as Row[]) : [], source, country),
      bookings: { created, paid, unpaid: created - paid },
    }
    return json(200, report)
  } catch (error) {
    return saveFailed('admin funnel', error)
  }
}

import assert from 'node:assert/strict'
import type { QueryDatabase } from '../src/lib/publicPhotographerApi.ts'
import { funnelReport, periodRange, recordBookingEvent, summarizeFunnel } from '../netlify/functions/bookingEventApi.ts'

// ---- Recording ----
const inserted: unknown[][] = []
const db: QueryDatabase = { async sql(_strings, ...values) { inserted.push(values.slice(0, -1)); return [] } } // The last value is the time of a queued event, see check-open-work.ts.
const send = (body: unknown) =>
  recordBookingEvent(new Request('http://x/api/booking-event', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: typeof body === 'string' ? body : JSON.stringify(body) }), () => db)
const good = { visit: 'a1b2c3d4-e5f6', event: 'ready', mode: 'now', source: 'Facebook', device: 'iphone', inApp: 'facebook', ms: 900 }

assert.equal((await send(good)).status, 204)
assert.deepEqual(inserted[0], ['a1b2c3d4-e5f6', 'ready', '', 'now', 'facebook', 'iphone', 'facebook', 900, null, null, null, null, null, null])
assert.equal((await send({ visit: 'a1b2c3d4', event: 'open' })).status, 204, 'only visit and event are required')
assert.deepEqual(inserted[1], ['a1b2c3d4', 'open', '', null, null, null, null, null, null, null, null, null, null, null])
const unknown = { visit: 'a1b2c3d4', event: 'open', mode: 'later', source: 'jane@example.com', device: 'ipad', inApp: 'line', ms: 1.5, detail: 'Jane Doe' }
assert.equal((await send(unknown)).status, 204, 'unknown optional values do not reject the event')
assert.deepEqual(inserted[2], ['a1b2c3d4', 'open', '', null, null, null, 'other', null, null, null, null, null, null, null])
for (const bad of [
  'not json', 'null', { event: 'open' }, { ...good, visit: 'x' }, { ...good, event: 'paid' }, { ...good, email: 'jane@example.com' }, { ...good, country: 'TH' },
]) assert.equal((await send(bad)).status, 400, JSON.stringify(bad))
assert.equal(inserted.length, 3)

// ---- Country and the fields about leaving early ----
const stored = async (body: object, country?: string) => {
  const req = new Request('http://x/api/booking-event', { method: 'POST', body: JSON.stringify({ visit: 'a1b2c3d4', ...body }) })
  assert.equal((await recordBookingEvent(req, () => db, country)).status, 204)
  const values = inserted.at(-1) ?? []
  return { event: values[1], detail: values[2], rest: values.slice(8) }
}
assert.deepEqual(await stored({ event: 'left', hidden: false, browserVersion: 131, net: '3g', stage: 'app_start' }, 'TH'), { event: 'left', detail: '', rest: ['TH', false, 131, '3g', 'app_start', null] })
assert.deepEqual((await stored({ event: 'app_start', hidden: 'yes', browserVersion: '131', net: '5g', stage: 'Jane', where: 'home' }, 'Thailand')).rest, [null, null, null, null, null, null])
assert.equal((await stored({ event: 'js_error', detail: 'chunk_load' })).detail, 'chunk_load')
assert.equal((await stored({ event: 'js_error', detail: 'TypeError: x is undefined' })).detail, '', 'error text is never stored')
assert.equal((await stored({ event: 'js_error', detail: 'phone' })).detail, '')
assert.equal((await stored({ event: 'form_error', detail: 'syntax' })).detail, '')

for (const event of ['start_tap', 'day_chosen', 'place_chosen']) assert.equal((await stored({ event })).event, event)
for (const detail of ['swipe', 'refund_link', 'tab_profile', 'other']) assert.equal((await stored({ event: 'touch', detail })).detail, detail)
const before = inserted.length
for (const detail of [undefined, '', 'phone', 'Jane Doe', 5]) assert.equal((await send({ visit: 'a1b2c3d4', event: 'touch', detail })).status, 400, `touch ${detail}`)
assert.equal(inserted.length, before)
assert.equal((await stored({ event: 'left', stage: 'touch' })).rest[4], null)
for (const detail of ['own_script', 'external_script']) assert.equal((await stored({ event: 'js_error', detail })).detail, detail)
assert.equal((await stored({ event: 'js_error', where: 'confirm' })).rest.at(-1), 'confirm')
assert.equal((await stored({ event: 'js_error', where: 'at app.js:12' })).rest.at(-1), null)

// ---- Periods are Thailand days ----
const now = Date.parse('2026-12-26T18:00:00Z') // 01:00 on the 27th in Thailand
const range = (period: 'today' | 'yesterday' | '7d') => Object.values(periodRange(period, now)).map((date) => date.toISOString())
assert.deepEqual(range('today'), ['2026-12-26T17:00:00.000Z', '2026-12-27T17:00:00.000Z'])
assert.deepEqual(range('yesterday'), ['2026-12-25T17:00:00.000Z', '2026-12-26T17:00:00.000Z'])
assert.deepEqual(range('7d'), ['2026-12-20T17:00:00.000Z', '2026-12-27T17:00:00.000Z'])

// ---- The report ----
const rows = [
  { visit: 'a', event: 'open', detail: '', source: 'facebook', device: 'iphone', ms: null },
  { visit: 'a', event: 'ready', detail: '', source: null, device: null, ms: 1000 },
  { visit: 'a', event: 'form_error', detail: 'phone', source: null, device: null, ms: null },
  { visit: 'a', event: 'form_error', detail: 'email', source: null, device: null, ms: null },
  { visit: 'b', event: 'open', detail: '', source: 'facebook', device: 'android', ms: null },
  { visit: 'b', event: 'ready', detail: '', source: 'facebook', device: 'android', ms: 3000 },
  { visit: 'c', event: 'open', detail: '', source: 'google', device: 'desktop', ms: null },
]
const facebook = summarizeFunnel(rows, 'facebook')
assert.equal(facebook.visits, 2)
assert.deepEqual(facebook.visitsByDevice, { iphone: 1, android: 1, desktop: 0, unknown: 0 })
assert.equal(facebook.steps.find((step) => step.event === 'ready')?.visits, 2)
assert.equal(facebook.readyMedianMs, 2000)
assert.deepEqual(facebook.visitsByApp.map((item) => [item.app, item.visits]), [['browser', 2], ['facebook', 0], ['instagram', 0], ['other', 0]])
assert.deepEqual(facebook.formErrors.map((item) => [item.field, item.visits]), [['phone', 1], ['email', 1]])
assert.deepEqual(facebook.sources, ['facebook', 'google'])
assert.equal(summarizeFunnel(rows, 'all').visits, 3)

const early = [
  { visit: 'd', event: 'open', detail: '', device: 'android', source: 'facebook', country: 'TH', hidden: true, browser_version: 120, net: '3g' },
  { visit: 'd', event: 'app_start', detail: '', country: 'TH', browser_version: 120 },
  { visit: 'd', event: 'js_error', detail: 'chunk_load', country: 'TH' },
  { visit: 'd', event: 'left', detail: '', ms: 4000, stage: 'app_start', country: 'TH' },
  { visit: 'e', event: 'open', detail: '', device: 'android', source: 'facebook', hidden: false, ms: 10 },
  { visit: 'e', event: 'left', detail: '', ms: 2000 },
]
const shown = summarizeFunnel(early, 'facebook')
assert.equal(shown.visits, 1, 'd opened hidden and never got ready')
assert.equal(shown.hiddenCopies, 1)
assert.equal(shown.visitList.length, 1)
assert.equal(summarizeFunnel([...early, { visit: 'd', event: 'ready', detail: '' }], 'facebook').hiddenCopies, 0, 'ready makes it a real visit')
assert.deepEqual(summarizeFunnel(rows, 'all').steps.map((step) => step.event).slice(2, 8), ['ready', 'interact', 'start_tap', 'day_chosen', 'place_chosen', 'form_open'])
const touched = summarizeFunnel([
  { visit: 't', event: 'ready', detail: '', device: 'iphone', created_at: new Date(1000) },
  { visit: 't', event: 'touch', detail: 'logo', created_at: new Date(3000) },
  { visit: 't', event: 'touch', detail: 'swipe', created_at: new Date(2000) },
  { visit: 'u', event: 'touch', detail: 'swipe', device: 'android', created_at: new Date(500) },
], 'all')
assert.deepEqual(touched.touches, [
  { detail: 'swipe', visits: 2, byDevice: { iphone: 1, android: 1, desktop: 0, unknown: 0 } },
  { detail: 'logo', visits: 1, byDevice: { iphone: 1, android: 0, desktop: 0, unknown: 0 } },
])
assert.deepEqual(touched.visitList.map((visit) => [visit.touched, visit.step]), [[['swipe', 'logo'], 'ready'], [['swipe'], 'unknown']])
// Without the hidden flag, d counts again.
const seen = early.map((row) => ({ ...row, hidden: false }))
const th = summarizeFunnel([...rows, ...seen], 'facebook', 'TH')
assert.equal(th.visits, 1)
assert.deepEqual(th.countries, ['TH', 'unknown'])
assert.deepEqual(th.byCountry, [{ country: 'unknown', visits: 3, ready: 2 }, { country: 'TH', visits: 1, ready: 0 }])
assert.deepEqual(summarizeFunnel([...rows, ...seen], 'facebook').notReady, [{
  device: 'android', visits: 2, leftMedianMs: 3000, 
  stages: [{ value: 'app_start', visits: 1 }, { value: 'open', visits: 1 }],
  browserVersions: [{ value: '120', visits: 1 }],
  nets: [{ value: '3g', visits: 1 }],
  errors: [{ value: 'chunk_load', visits: 1 }],
}])

assert.deepEqual(summarizeFunnel([
  { visit: 'f', event: 'ready', detail: '', device: 'iphone' },
  { visit: 'f', event: 'js_error', detail: 'own_script', error_where: 'search' },
  { visit: 'f', event: 'js_error', detail: 'external_script' },
], 'all').jsErrors, [{
  device: 'iphone', visits: 1,
  errors: [{ value: 'external_script', visits: 1 }, { value: 'own_script', visits: 1 }],
  wheres: [{ value: 'search', visits: 1 }, { value: 'unknown', visits: 1 }],
}])

const at = (second: number) => new Date(Date.UTC(2026, 11, 26, 18, 0, second))
const list = summarizeFunnel([
  { visit: 'g', event: 'open', detail: '', device: 'android', source: 'facebook', in_app: 'facebook', browser_version: 120, hidden: false, created_at: at(1) },
  { visit: 'g', event: 'left', detail: '', ms: 4000, stage: 'app_start', created_at: at(5) },
  { visit: 'g', event: 'js_error', detail: 'chunk_load', created_at: at(2) },
  { visit: 'h', event: 'open', detail: '', device: 'iphone', source: 'facebook', created_at: at(30).toISOString() },
  { visit: 'h', event: 'ready', detail: '', ms: 900, created_at: at(31).toISOString() },
  { visit: 'i', event: 'open', detail: '', source: 'google', created_at: at(40) },
], 'facebook').visitList
assert.deepEqual(list, [
  { time: '2026-12-27 01:00:30', device: 'iphone', app: 'browser', browserVersion: null, hidden: null, step: 'ready', readyMs: 900, leftMs: null, errors: [], touched: [] },
  { time: '2026-12-27 01:00:01', device: 'android', app: 'facebook', browserVersion: 120, hidden: false, step: 'app_start', readyMs: null, leftMs: 4000, errors: ['chunk_load'], touched: [] },
])
const many = Array.from({ length: 201 }, (_, index) => ({ visit: `v${index}`, event: 'open', detail: '', created_at: at(index) }))
const capped = summarizeFunnel(many, 'all').visitList
assert.equal(capped.length, 200)
assert.equal(capped[0].time, '2026-12-27 01:03:20', 'newest first, the oldest is dropped')

const reportDb: QueryDatabase = { async sql(strings) { return strings.join('?').includes('FROM bookings') ? [{ created: '5', paid: '2' }] : rows } }
const report = await (await funnelReport(new Request('http://x/api/admin/funnel'), reportDb)).json() as { visits: number; visitList: unknown[]; bookings: unknown }
assert.equal(report.visits, 2, 'facebook by default')
assert.equal(report.visitList.length, 2)
assert.deepEqual(report.bookings, { created: 5, paid: 2, unpaid: 3 })
assert.equal((await funnelReport(new Request('http://x/api/admin/funnel?period=year'), reportDb)).status, 400)

console.log('funnel checks passed')

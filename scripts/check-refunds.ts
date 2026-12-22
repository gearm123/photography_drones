import assert from 'node:assert/strict'
import type { QueryDatabase } from '../src/lib/publicPhotographerApi.ts'
import { exportWiseBatch, listPayouts, markPaid } from '../netlify/functions/adminPayoutsApi.ts'
import { actOnBooking } from '../netlify/functions/adminBookingApi.ts'
import { requestRefund, summary } from '../netlify/functions/bookingApi.ts'
import { route } from '../netlify/functions/booking.ts'
import { resolveRefund, type Notifier } from '../netlify/functions/refunds.ts'
import { localize, refundNotice } from '../netlify/functions/lineFlex.ts'
import { canTransition } from '../src/lib/bookingTransitions.ts'

type Row = Record<string, unknown>
const HOUR = 3_600_000
const now = Date.now()

function world(extra: Row = {}) {
  const booking: Row = {
    id: 1, reference: 'TF-1', status: 'completed', customer_token: 'tok', assigned_photographer_id: 9, currency: 'THB', service: 'traveler', hours: 2, start_at: new Date(now - 12 * HOUR), total_amount: 6000,
    captured_amount: 6000, refunded_amount: 0, completed_at: new Date(now - 10 * HOUR), updated_at: new Date(now - 10 * HOUR), refund_status: null, photographer_pay: 5200, ...extra,
  }
  const ledger: Row = { booking_id: 1, kind: 'job', pay: 5200, currency: 'THB', payout_id: null }
  const db: QueryDatabase = {
    async sql(strings, ...values) {
      const text = strings.join('?')
      if (text.includes('SELECT b.*')) return [{ ...booking }]
      if (text.includes('SELECT * FROM bookings')) return [{ ...booking }]
      if (text.includes("SET status = 'refund_requested', refund_status = 'requested', refund_reason")) {
        const closes = new Date(booking.completed_at as Date).getTime() + 48 * HOUR
        if (booking.status !== 'completed' || booking.refund_status != null || closes <= Date.now()) return []
        Object.assign(booking, { status: 'refund_requested', refund_status: 'requested', refund_reason: values[0], refund_text: values[1] })
        return [{ id: 1 }]
      }
      if (text.includes("SET status = 'completed', refund_status")) {
        if (booking.status !== 'refund_requested') return []
        Object.assign(booking, { status: 'completed', refund_status: values[0] })
        return [{ id: 1 }]
      }
      if (text.includes("SET status = 'refund_requested', refund_status = 'requested', refund_resolved_at = NULL")) { Object.assign(booking, { status: 'refund_requested', refund_status: 'requested' }); return [] }
      if (text.includes('FROM photographer_ledger WHERE booking_id')) return [{ ...ledger }]
      if (text.includes('UPDATE photographer_ledger SET pay')) { ledger.pay = values[0]; return [] }
      if (text.includes('UPDATE bookings SET photographer_pay')) { booking.photographer_pay = values[0]; return [] }
      return []
    },
  }
  return { booking, ledger, db }
}
const notices: { to: string; notice: unknown }[] = []
const notify: Notifier = async (to, notice) => { notices.push({ to, notice }) }
const report = (db: QueryDatabase, body: unknown, token = 'tok') =>
  requestRefund(new Request(`http://x/api/bookings/1/refund-request?token=${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), db, notify)

// ---- The customer's report ----
{
  const w = world()
  assert.equal((await report(w.db, { reason: 'nope' })).status, 400)
  assert.equal((await report(w.db, { reason: 'other', description: '' })).status, 400, 'other needs a description')
  assert.equal((await report(w.db, { reason: 'left_early' }, 'wrong')).status, 404)
  const open = summary(w.booking)
  assert.equal(open.refundRequestStatus, null)
  assert.equal(open.refundWindowEndsAt, new Date(now - 10 * HOUR + 48 * HOUR).toISOString())
  assert.equal((await report(w.db, { reason: 'left_early', description: 'Left after 20 minutes <b>' })).status, 200)
  assert.deepEqual([w.booking.status, w.booking.refund_status, w.booking.refund_reason, w.booking.refund_text], ['refund_requested', 'requested', 'left_early', 'Left after 20 minutes b'])
  assert.deepEqual(notices.at(-1), { to: '9', notice: { kind: 'requested', reference: 'TF-1' } })
  assert.equal(summary(w.booking).refundRequestStatus, 'requested')
  assert.equal((await report(w.db, { reason: 'other', description: 'again' })).status, 409, 'one report per booking')
}
{
  assert.equal((await report(world({ status: 'in_progress' }).db, { reason: 'behavior' })).status, 409, 'only after completion')
  const late = world({ completed_at: new Date(now - 49 * HOUR) })
  assert.equal((await report(late.db, { reason: 'behavior' })).status, 409, 'after 48 hours')
  assert.equal(late.booking.status, 'completed')
  assert.equal(summary(late.booking).refundWindowEndsAt, new Date(now - HOUR).toISOString())
  const viaRoute = world()
  const answer = await route(new Request('http://x/api/bookings/1/refund-request?token=tok', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'poor_quality' }) }), () => viaRoute.db, () => notify)
  assert.equal(answer.status, 200)
  assert.equal((await route(new Request('http://x/api/bookings/1/refund-request?token=tok'), () => viaRoute.db)).status, 405)
}
assert.ok(canTransition('completed', 'refund_requested') && canTransition('refund_requested', 'completed') && !canTransition('refund_requested', 'cancelled'))

// ---- The admin's decision ----
const refunds: number[] = []
const refundOk = async (_id: string | number, amount?: number) => { refunds.push(amount!); return amount! }
const requested = (extra: Row = {}) => world({ status: 'refund_requested', refund_status: 'requested', ...extra })
{
  const w = requested()
  const done = await resolveRefund(w.db, 1, { type: 'full' }, notify, refundOk, now)
  assert.deepEqual(done, { ok: true, status: 'refunded', refunded: 6000, photographerPay: 0 })
  assert.deepEqual(refunds, [6000])
  assert.deepEqual([w.ledger.pay, w.booking.photographer_pay, w.booking.status, w.booking.refund_status], [0, 0, 'completed', 'refunded'])
  assert.deepEqual(notices.at(-1), { to: '9', notice: { kind: 'refunded' } })
  assert.equal((await resolveRefund(w.db, 1, { type: 'full' }, notify, refundOk, now)).ok, false, 'decided once')
  assert.equal(refunds.length, 1)
}
{
  const w = requested()
  const done = await resolveRefund(w.db, 1, { type: 'partial', amount: 1500 }, notify, refundOk, now)
  assert.deepEqual(done, { ok: true, status: 'partial', refunded: 1500, photographerPay: 3900 }, '5200 × 4500/6000')
  assert.equal(w.ledger.pay, 3900)
  assert.equal(w.booking.refund_status, 'partial')
  const notice = notices.at(-1)!.notice as { kind: string; pay: { amount: number }; date: string }
  assert.deepEqual([notice.kind, notice.pay.amount], ['partial', 3900])
  assert.equal((await resolveRefund(requested().db, 1, { type: 'partial', amount: 0 }, notify, refundOk, now)).ok, false)
  assert.equal((await resolveRefund(requested().db, 1, { type: 'partial', amount: 6001 }, notify, refundOk, now)).ok, false)
}
{
  const w = requested()
  const before = refunds.length
  const done = await resolveRefund(w.db, 1, { type: 'reject' }, notify, refundOk, now)
  assert.deepEqual(done, { ok: true, status: 'rejected', refunded: 0, photographerPay: 5200 })
  assert.equal(refunds.length, before, 'no money moves')
  assert.deepEqual([w.ledger.pay, w.booking.status, w.booking.refund_status], [5200, 'completed', 'rejected'])
  // Completed 10 hours ago, so the window closes Tuesday; if decided later, the next Monday from then.
  assert.deepEqual((notices.at(-1)!.notice as { kind: string; date: string }).kind, 'rejected')
  const late = requested({ completed_at: new Date(Date.UTC(2026, 11, 1)) })
  await resolveRefund(late.db, 1, { type: 'reject' }, notify, refundOk, Date.UTC(2026, 11, 20, 3))
  assert.equal((notices.at(-1)!.notice as { date: string }).date, '21 Dec', 'window already closed: the next Monday from now')
}
{
  const w = requested()
  const failing = async () => { throw new Error('PayPal refused') }
  const done = await resolveRefund(w.db, 1, { type: 'full' }, notify, failing, now)
  assert.deepEqual(done, { ok: false, status: 409, error: 'PayPal refused' })
  assert.deepEqual([w.booking.status, w.booking.refund_status, w.ledger.pay], ['refund_requested', 'requested', 5200], 'a failed refund changes nothing')
}
{
  // Through the admin action.
  const w = requested()
  const act = (body: unknown) => actOnBooking(new Request('http://x/api/admin/bookings/1/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), w.db, notify, refundOk)
  assert.equal((await act({ action: 'refund_decision', decision: 'maybe' })).status, 400)
  assert.equal((await act({ action: 'refund_decision', decision: 'partial' })).status, 400, 'partial needs an amount')
  assert.equal((await act({ action: 'refund_decision', decision: 'partial', amount: 3000 })).status, 200)
  assert.equal(w.ledger.pay, 2600)
}

// ---- What the photographer reads ----
const text = (notice: Parameters<typeof refundNotice>[0], lang: 'en' | 'th') => JSON.stringify(localize([refundNotice(notice)], lang))
const pay = { amount: 5200, currency: 'THB' }
assert.ok(text({ kind: 'requested', reference: 'TF-1' }, 'en').includes("The customer reported a problem with job TF-1. Payment for this job is on hold while we review it. We'll contact you."))
assert.ok(text({ kind: 'requested', reference: 'TF-1' }, 'th').includes('ลูกค้าแจ้งปัญหาเกี่ยวกับงาน TF-1 การจ่ายเงินสำหรับงานนี้ถูกระงับไว้ระหว่างการตรวจสอบ เราจะติดต่อคุณ'))
assert.ok(text({ kind: 'rejected', pay, date: '28 Dec' }, 'en').includes("Review finished: you'll be paid ฿5200 on Monday 28 Dec."))
assert.ok(text({ kind: 'rejected', pay, date: '28 Dec' }, 'th').includes('ตรวจสอบเสร็จแล้ว: คุณจะได้รับเงิน ฿5200 ในวันจันทร์ที่ 28 Dec'))
assert.ok(text({ kind: 'refunded' }, 'en').includes("Review finished: the customer was refunded, so this job won't be paid."))
assert.ok(text({ kind: 'refunded' }, 'th').includes('ตรวจสอบเสร็จแล้ว: ลูกค้าได้รับเงินคืน งานนี้จึงไม่ได้รับค่าจ้าง'))
assert.ok(text({ kind: 'partial', pay, date: '28 Dec' }, 'en').includes('฿5200'))
assert.equal(/[\u0E01-\u0E3A\u0E40-\u0E5B]/.test(text({ kind: 'refunded' }, 'en')), false, 'English only')

// ---- Payout hold: every payout query leaves out jobs inside the window or with an open report ----
{
  const seen: string[] = []
  const spy: QueryDatabase = { async sql(strings) { const sql = strings.join('?'); seen.push(sql); return sql.includes('INSERT INTO photographer_payouts') ? [{ id: 1, currency: 'THB' }] : sql.includes('SELECT method FROM') ? [{ method: 'bank' }] : [] } }
  process.env.PAYOUT_ENCRYPTION_KEY = 'a-long-enough-test-key-123'
  await listPayouts(new Request('http://x/api/admin/payouts?from=2026-12-01&to=2026-12-31'), spy)
  await exportWiseBatch(new Request('http://x/api/admin/payouts/wise-export?from=2026-12-01&to=2026-12-31'), spy)
  await markPaid(new Request('http://x/api/admin/payouts/9/pay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: '2026-12-01', to: '2026-12-31', reference: 'KBANK-1', paidOn: '2026-12-20' }) }), spy, { line: null, lineUserOf: async () => null })
  const holds = seen.filter((sql) => sql.includes('photographer_ledger') && sql.includes('payout_id') && (sql.includes('owed') || sql.includes('SET payout_id')))
  assert.equal(holds.length, 3)
  assert.ok(holds.every((sql) => sql.includes('::date IS NULL')), 'the dates are optional filters')
  for (const sql of holds) assert.ok(sql.includes("interval '48 hours'") && sql.includes("status = 'refund_requested'"), sql.slice(0, 80))
}

// ---- No dates: everything payable and unpaid, whatever its completion date ----
{
  const seen: { sql: string; values: unknown[] }[] = []
  const spy: QueryDatabase = { async sql(strings, ...values) { const sql = strings.join('?'); seen.push({ sql, values }); return sql.includes('INSERT INTO photographer_payouts') ? [{ id: 1, currency: 'THB' }] : sql.includes('SELECT method FROM') ? [{ method: 'bank' }] : sql.includes('SELECT method FROM') ? [{ method: 'bank' }] : [] } }
  assert.equal((await listPayouts(new Request('http://x/api/admin/payouts'), spy)).status, 200)
  assert.equal(seen[0]!.values.slice(0, 2).every((value) => value === null), true, 'no date bounds sent')
  const wise = (await (await exportWiseBatch(new Request('http://x/api/admin/payouts/wise-export'), spy)).json()) as { asOf: string; reference: string }
  assert.ok(!Number.isNaN(Date.parse(wise.asOf)) && wise.reference.startsWith('Tripframe payout '))
  assert.equal((await listPayouts(new Request('http://x/api/admin/payouts?from=2026-12-31&to=2026-12-01'), spy)).status, 400)
  assert.equal((await listPayouts(new Request('http://x/api/admin/payouts?from=nope'), spy)).status, 400)
  assert.equal((await listPayouts(new Request('http://x/api/admin/payouts?from=2026-12-01'), spy)).status, 200, 'one bound is fine')
  const pay = (body: unknown) => markPaid(new Request('http://x/api/admin/payouts/9/pay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), spy, { line: null, lineUserOf: async () => null })
  assert.equal((await pay({ reference: 'KBANK-1', paidOn: '2026-12-20', asOf: wise.asOf })).status, 409, 'valid without dates (nothing to claim in this fake)')
  const claim = seen.find((item) => item.sql.includes('UPDATE photographer_ledger SET payout_id'))!
  assert.ok(claim.values.includes(new Date(wise.asOf).toISOString()), 'only what was in the file is paid')
  assert.equal((await pay({ from: 'bad', reference: 'KBANK-1', paidOn: '2026-12-20' })).status, 400)
}

console.log('refund checks passed')

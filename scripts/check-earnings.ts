import assert from 'node:assert/strict'
import { averageRating, checkPayoutDetails, jobPay, noShowPay } from '../src/lib/earnings.ts'
import { defaultPricing } from '../src/lib/pricing.ts'
import type { QueryDatabase } from '../src/lib/publicPhotographerApi.ts'
import { listPayouts, markPaid, savePayoutMethod } from '../netlify/functions/adminPayoutsApi.ts'
import { rateBooking } from '../netlify/functions/bookingApi.ts'
import { recordLedger, updatePhotographerRating } from '../netlify/functions/earnings.ts'
import type { LineApi, LineMessage } from '../netlify/functions/line.ts'
import { sendPayoutReceipt } from '../netlify/functions/lineBot.ts'
import { decryptText, encryptText } from '../netlify/functions/payoutCrypto.ts'

// ---- Pay rules ----
assert.equal(jobPay(defaultPricing, 'drone', 1), 2625)
assert.equal(jobPay(defaultPricing, 'drone', 3), 2625 + 2 * 1310)
assert.equal(jobPay(defaultPricing, 'phone', 2), 1000 + 500)
// No-show: the fee minus the commission (the share the first hour keeps: 2625 of 3500 for drone).
assert.equal(noShowPay(defaultPricing, 'drone', 3500), 2625)
assert.equal(noShowPay(defaultPricing, 'camera', 2990), 2100)
assert.equal(averageRating([5, 4, 4]), 4.3)
assert.equal(averageRating([]), null)
assert.equal(averageRating([6, 0, 3]), 3)

// ---- Encryption ----
const secret = 'a-long-test-secret-key'
const sealed = encryptText('{"accountNumber":"0812345678"}', secret)
assert.equal(sealed.includes('0812345678'), false)
assert.equal(decryptText(sealed, secret), '{"accountNumber":"0812345678"}')
assert.notEqual(encryptText('x', secret), encryptText('x', secret), 'a fresh IV each time')
assert.throws(() => decryptText(sealed, 'another-long-secret-key'))
assert.throws(() => decryptText(sealed.slice(0, -4) + 'AAAA', secret))
assert.equal(checkPayoutDetails({ method: 'promptpay', accountName: 'Ada L', accountNumber: '081 234 5678' }).ok, true)
assert.equal(checkPayoutDetails({ method: 'bank', accountName: 'Ada L', accountNumber: '1234567890' }).ok, false, 'bank needs a bank name')
assert.equal(checkPayoutDetails({ method: 'cash', accountName: 'Ada L', accountNumber: '1234567890' }).ok, false)
assert.equal(checkPayoutDetails({ method: 'truemoney', accountName: 'Ada L', accountNumber: 'abc' }).ok, false)

// ---- Ledger and ratings, with a small fake database ----
type Row = Record<string, unknown>
const bookings: Row[] = [
  { id: 1, assigned_photographer_id: 9, service: 'drone', hours: 3, country: 'Thailand', currency: 'THB', captured_amount: 6000, status: 'completed', customer_token: 'tok', rating: null },
  { id: 2, assigned_photographer_id: 9, service: 'drone', hours: 2, country: 'Thailand', currency: 'THB', captured_amount: 3500, status: 'completed_no_show', customer_token: 'tok2', rating: null },
  { id: 3, assigned_photographer_id: 9, service: 'phone', hours: 1, country: 'Thailand', currency: 'THB', captured_amount: 1150, status: 'completed', customer_token: 'tok3', rating: 4 },
  { id: 4, assigned_photographer_id: 9, service: 'phone', hours: 1, country: 'Thailand', currency: 'THB', captured_amount: 0, status: 'in_progress', customer_token: 'tok4', rating: null },
]
const ledger: Row[] = []
const ratings: Record<string, number> = {}
const db: QueryDatabase = {
  async sql(strings, ...values) {
    const text = strings.join(' ')
    if (text.includes('INSERT INTO photographer_ledger')) {
      if (ledger.some((row) => row.booking_id === values[0])) return []
      ledger.push({ booking_id: values[0], photographer_id: values[1], kind: values[2], pay: values[3], captured: values[4], currency: values[5] })
      return [{ id: ledger.length }]
    }
    if (text.includes('SELECT * FROM bookings WHERE id =') || text.includes('FROM bookings b')) return bookings.filter((row) => row.id === values[0] || String(values[0]) === String(row.id)).map((row) => ({ ...row, reference: `TF-${String(row.id)}`, total_amount: 1 }))
    if (text.includes('SELECT rating FROM bookings')) return bookings.filter((row) => row.rating != null).map((row) => ({ rating: row.rating }))
    if (text.includes('UPDATE photographer_profiles SET rating')) { ratings.profile = values[0] as number; return [] }
    if (text.includes('UPDATE photographer_leads SET rating')) { ratings.lead = values[0] as number; return [] }
    if (text.includes('UPDATE bookings SET rating')) {
      const row = bookings.find((item) => item.id === values[2])!
      if (row.rating != null) return []
      row.rating = values[0]
      return [{ id: row.id }]
    }
    return []
  },
}

assert.equal(await recordLedger(db, 1, 'job'), true)
assert.equal(await recordLedger(db, 1, 'job'), false, 'once per booking')
assert.equal(await recordLedger(db, 2, 'no_show'), true)
assert.deepEqual(ledger.map((row) => [row.booking_id, row.kind, row.pay, row.captured]), [[1, 'job', 2625 + 2 * 1310, 6000], [2, 'no_show', 2625, 3500]])

const rate = (id: number, token: string, body: unknown) =>
  rateBooking(new Request(`http://x/api/bookings/${id}/rate?token=${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), db)
assert.equal((await rate(1, 'tok', { rating: 6 })).status, 400)
assert.equal((await rate(1, 'tok', { rating: 4.5 })).status, 400)
assert.equal((await rate(1, 'wrong', { rating: 5 })).status, 404)
assert.equal((await rate(4, 'tok4', { rating: 5 })).status, 409, 'only after completed')
assert.equal((await rate(2, 'tok2', { rating: 5 })).status, 409, 'a no-show cannot be rated')
assert.equal((await rate(1, 'tok', { rating: 5, comment: 'Great <b>shots</b>' })).status, 200)
assert.equal(ratings.profile, 4.5, 'average of 5 and 4')
assert.equal(ratings.lead, 4.5)
assert.equal((await rate(1, 'tok', { rating: 1 })).status, 409, 'rated once')
assert.equal(await updatePhotographerRating(db, 9), 4.5)

// ---- Payouts ----
process.env.PAYOUT_ENCRYPTION_KEY = secret
const stored: Row[] = []
const payouts: Row[] = []
const open = [
  { photographer_id: 9, pay: 5200, currency: 'THB', claimed: false },
  { photographer_id: 9, pay: 2600, currency: 'THB', claimed: false },
]
const payDb: QueryDatabase = {
  async sql(strings, ...values) {
    const text = strings.join(' ')
    if (text.includes('INSERT INTO photographer_payout_methods')) { stored.push({ photographer_id: values[0], method: values[1], details_encrypted: values[2] }); return [] }
    if (text.includes('INSERT INTO photographer_payouts')) { payouts.push({ id: 1, reference: values[1], amount: 0 }); return [{ id: 1, currency: 'THB' }] }
    if (text.includes('UPDATE photographer_ledger SET payout_id')) {
      const rows = open.filter((row) => !row.claimed)
      rows.forEach((row) => { row.claimed = true })
      return rows.map((row) => ({ pay: row.pay }))
    }
    if (text.includes('UPDATE photographer_payouts SET amount')) { payouts[0]!.amount = values[0]; return [] }
    if (text.includes('DELETE FROM photographer_payouts')) { payouts.length = 0; return [] }
    if (text.includes('FROM photographer_ledger l JOIN')) return [{ photographer_id: 9, name: 'Ada Lens', jobs: 2, owed: 7800, currency: 'THB' }]
    if (text.includes('FROM photographer_payout_methods') && text.includes('details_encrypted')) return stored
    if (text.includes('SELECT method FROM photographer_payout_methods')) return stored.map((row) => ({ method: row.method }))
    if (text.includes('DISTINCT ON')) return []
    return []
  },
}
const put = (body: unknown) => savePayoutMethod(new Request('http://x/api/admin/payouts/method/9', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), payDb)
assert.equal((await put({ method: 'promptpay', accountName: 'Ada Lens', accountNumber: '0812345678' })).status, 200)
assert.equal(JSON.stringify(stored).includes('0812345678'), false, 'stored encrypted')
assert.equal((await put({ method: 'promptpay', accountName: 'A', accountNumber: '1' })).status, 400)

const listed = (await (await listPayouts(new Request('http://x/api/admin/payouts?from=2026-12-01&to=2026-12-31'), payDb)).json()) as { balances: { owed: number; payoutMethod: { label: string; details: { accountNumber: string } } }[] }
assert.equal(listed.balances[0]!.owed, 7800)
assert.equal(listed.balances[0]!.payoutMethod.label, 'PromptPay')
assert.equal(listed.balances[0]!.payoutMethod.details.accountNumber, '0812345678', 'admin sees the decrypted details')
assert.equal((await listPayouts(new Request('http://x/api/admin/payouts?from=2026-12-31&to=2026-12-01'), payDb)).status, 400)

const pushed: { to: string; messages: LineMessage[] }[] = []
const line: LineApi = { async push(to, messages) { pushed.push({ to, messages }) }, async reply() {} }
const pay = (deps: { line: LineApi | null }) =>
  markPaid(
    new Request('http://x/api/admin/payouts/9/pay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: '2026-12-01', to: '2026-12-31', reference: 'KBANK-123', paidOn: '2026-12-20' }) }),
    payDb,
    { ...deps, lineUserOf: async () => 'UADA' },
  )
const paid = (await (await pay({ line })).json()) as { amount: number; receiptSent: boolean; jobs: number }
assert.deepEqual([paid.amount, paid.jobs, paid.receiptSent], [7800, 2, true])
assert.equal(payouts[0]!.amount, 7800)
assert.equal(pushed.length, 1)
assert.equal(pushed[0]!.to, 'UADA')
const receipt = JSON.stringify(pushed[0]!.messages)
assert.ok(receipt.includes('7800 THB') && receipt.includes('KBANK-123') && receipt.includes('2026-12-20') && receipt.includes('PromptPay') && receipt.includes('โอนเงินแล้ว'))
assert.equal(receipt.includes('0812345678'), false, 'the receipt carries no account number')
const again = await pay({ line })
assert.equal(again.status, 409, 'the same jobs cannot be paid twice')
assert.equal(pushed.length, 1)
const noLine = (await (await (async () => { open.forEach((row) => { row.claimed = false }); return pay({ line: null }) })()).json()) as { receiptSent: boolean }
assert.equal(noLine.receiptSent, false)

await sendPayoutReceipt(line, 'U2', { amount: 1, currency: 'THB', reference: 'r1', paidOn: '2026-12-20', jobs: 1, methodLabel: '' })
assert.equal(pushed.length, 2)

// A photographer without payout details stays unpaid: waiting for bank details.
const noBankDb: QueryDatabase = { async sql() { return [] } }
const waitingPaid = await markPaid(new Request('http://x/api/admin/payouts/9/pay', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reference: 'KBANK-9', paidOn: '2026-12-20' }) }), noBankDb, { line: null, lineUserOf: async () => null })
assert.equal(waitingPaid.status, 409)
assert.ok(((await waitingPaid.json()) as { error: string }).error.startsWith('Waiting for bank details'))

console.log('earnings checks passed')

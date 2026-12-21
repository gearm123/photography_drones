import assert from 'node:assert/strict'
import { checkPayoutForm, maskPayout, thaiBanks, wiseBatchCsv, type PayoutDetails } from '../src/lib/earnings.ts'
import type { LineApi } from '../netlify/functions/line.ts'
import { exportWiseBatch } from '../netlify/functions/adminPayoutsApi.ts'
import { sqlLineStore } from '../netlify/functions/lineStore.ts'
import { decryptText, encryptText } from '../netlify/functions/payoutCrypto.ts'
import { createPayoutToken, payoutFormApi } from '../netlify/functions/payoutOnboarding.ts'

process.env.PAYOUT_ENCRYPTION_KEY = 'test-key-with-more-than-16-chars'

// The form's rules: a Thai bank account is required, PromptPay is an optional extra. Errors are English then Thai.
assert.ok(thaiBanks.length >= 10)
const full = { accountName: 'Ada Lovelace', bankName: thaiBanks[1], accountNumber: '123-4-56789-0' }
const noBank = checkPayoutForm({ accountName: 'Ada Lovelace', accountNumber: '1234567890', promptPay: '0812345678' })
assert.ok(!noBank.ok && noBank.error.includes('Choose your bank') && noBank.error.includes('เลือกธนาคาร'), 'PromptPay alone is not enough')
assert.equal(checkPayoutForm({ ...full, bankName: 'Some Other Bank' }).ok, false, 'bank must be on the list')
assert.equal(checkPayoutForm({ ...full, accountNumber: '12345' }).ok, false)
const noName = checkPayoutForm({ ...full, accountName: ' ' })
assert.ok(!noName.ok && noName.error.includes('account holder') && noName.error.includes('ชื่อเจ้าของบัญชี'))
const badPhone = checkPayoutForm({ ...full, promptPay: '12345' })
assert.ok(!badPhone.ok && badPhone.error.includes('PromptPay') && badPhone.error.includes('พร้อมเพย์'))
const bank = checkPayoutForm(full)
assert.ok(bank.ok && bank.value.method === 'bank' && bank.value.accountNumber === '1234567890' && bank.value.promptPay === undefined)
assert.equal(maskPayout(bank.value), `${thaiBanks[1]} ••••7890`)
const withPhone = checkPayoutForm({ ...full, promptPay: '+66 81 234 5678' })
assert.ok(withPhone.ok && withPhone.value.promptPay === '0812345678')

// Wise batch CSV.
const csv = wiseBatchCsv([{ name: 'Ada "A" Lovelace', bankName: 'Kasikornbank (KBank)', accountNumber: '1234567890', amount: 5200 }], 'Tripframe 2026-12-14 to 2026-12-20')
const csvLines = csv.trim().split('\r\n')
assert.equal(csvLines.length, 2)
assert.ok(csvLines[0]!.startsWith('name,recipientEmail,paymentReference,receiverType,amountCurrency,amount,sourceCurrency,targetCurrency'))
assert.equal(csvLines[1], '"Ada ""A"" Lovelace",,Tripframe 2026-12-14 to 2026-12-20,PERSON,target,5200,THB,THB,Kasikornbank (KBank),004,1234567890')

// The form API, on an in-memory database.
type Token = { photographerId: number; expiresAt: number; used: boolean }
const tokens = new Map<string, Token>()
const saved = new Map<number, { method: string; enc: string }>()
let now = Date.UTC(2026, 11, 20)
const tracked: string[] = []
let failInsert = false
const db = {
  async sql(strings: TemplateStringsArray, ...v: unknown[]) {
    const q = strings.join('?').replace(/\s+/g, ' ')
    if (q.startsWith('DELETE FROM photographer_payout_tokens')) {
      for (const [t, k] of tokens) if (k.photographerId === v[0] && !k.used) tokens.delete(t)
      return []
    }
    if (q.includes('INSERT INTO photographer_payout_tokens')) {
      tokens.set(v[0] as string, { photographerId: v[1] as number, expiresAt: now + 7 * 86_400_000, used: false })
      return []
    }
    if (q.includes('SELECT t.photographer_id, l.name FROM photographer_payout_tokens')) {
      const k = tokens.get(v[0] as string)
      return k && !k.used && k.expiresAt > now ? [{ photographer_id: k.photographerId, name: 'Ada Lovelace' }] : []
    }
    if (q.includes('UPDATE photographer_payout_tokens t SET used_at = now()')) {
      const k = tokens.get(v[0] as string)
      if (!k || k.used || k.expiresAt <= now) return []
      k.used = true
      return [{ photographer_id: k.photographerId, name: 'Ada Lovelace' }]
    }
    if (q.includes('INSERT INTO photographer_payout_methods')) {
      if (failInsert) throw new Error('db down')
      saved.set(v[0] as number, { method: v[1] as string, enc: v[2] as string })
      return []
    }
    if (q.startsWith('UPDATE photographer_payout_tokens SET used_at = NULL')) {
      tokens.get(v[0] as string)!.used = false
      return []
    }
    if (q.includes('FROM line_onboarding_tokens')) return []
    if (q.includes('INSERT INTO photographer_availability')) { tracked.push(q.includes('form_opened_at') ? 'opened' : q.includes('form_submitted_at') ? 'submitted' : 'other'); return [] }
    if (q.includes('SELECT channel, language FROM photographer_availability')) return [{ channel: 'UADA', language: 'en' }]
    throw new Error(`unexpected query: ${q}`)
  },
}
const pushed: { to: string; text: string }[] = []
const line: LineApi = { async push(to, messages) { pushed.push({ to, text: JSON.stringify(messages) }) }, async reply() {} }
const deps = { db: db as never, line }
const get = (token: string) => payoutFormApi(new Request(`http://x/api/payout-form?token=${token}`), deps)
const post = (body: unknown) => payoutFormApi(new Request('http://x/api/payout-form', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), deps)
const good = { accountName: 'Ada Lovelace', bankName: thaiBanks[0], accountNumber: '1234567890' }

const token = await createPayoutToken(db as never, '7')
assert.ok(token.length >= 20)
const info = await (await get(token)).json() as { name: string; banks: string[] }
assert.equal(info.name, 'Ada')
assert.deepEqual(tracked, ['opened'], 'opening the form is tracked')
assert.deepEqual(info.banks, [...thaiBanks])
assert.equal((await get('x'.repeat(20))).status, 410, 'unknown token')
assert.equal((await post({ token, ...good, accountNumber: '12' })).status, 400, 'bad details do not use the link up')
assert.equal(tokens.get(token)!.used, false)

failInsert = true
assert.equal((await post({ token, ...good })).status, 503)
assert.equal(tokens.get(token)!.used, false, 'a failed save keeps the link usable')
failInsert = false
assert.equal((await post({ token, ...good })).status, 200)
assert.equal(tokens.get(token)!.used, true)
assert.deepEqual(tracked, ['opened', 'submitted'], 'submitting is tracked')
const stored = saved.get(7)!
assert.ok(stored.enc.startsWith('v1:') && !stored.enc.includes('1234567890'), 'stored encrypted')
assert.equal((JSON.parse(decryptText(stored.enc, process.env.PAYOUT_ENCRYPTION_KEY!)) as PayoutDetails).accountNumber, '1234567890')
assert.equal(pushed.length, 1)
assert.equal(pushed[0]!.to, 'UADA')
assert.ok(pushed[0]!.text.includes("You're all set! How jobs work") && !/[\u0E01-\u0E3A\u0E40-\u0E5B]/.test(pushed[0]!.text), 'the how-jobs-work card follows the saved form, in the photographer\'s language')
assert.equal((await post({ token, ...good })).status, 410, 'the link works once')
assert.equal((await get(token)).status, 410)

const old = await createPayoutToken(db as never, '8')
now += 8 * 86_400_000
assert.equal((await get(old)).status, 410, 'expires after 7 days')
assert.equal((await post({ token: old, ...good })).status, 410)

const first = await createPayoutToken(db as never, '9')
const second = await createPayoutToken(db as never, '9')
assert.equal(tokens.has(first), false, 'a new link replaces the unused one')
assert.equal(tokens.has(second), true)

delete process.env.PAYOUT_ENCRYPTION_KEY
assert.equal((await post({ token: second, ...good })).status, 503, 'no key, no saving')
const english = JSON.stringify(await (await post({ token: second, ...good })).json())
assert.ok(english.includes('Please try again') && english.includes('กรุณาลองอีกครั้ง'), 'errors shown to the photographer are bilingual')
process.env.PAYOUT_ENCRYPTION_KEY = 'test-key-with-more-than-16-chars'

// The Wise export decrypts only on the server, sums per photographer and lists the ones without bank details apart.
{
  const key = process.env.PAYOUT_ENCRYPTION_KEY!
  const enc = (value: object) => encryptText(JSON.stringify(value), key)
  const exportDb = {
    async sql(strings: TemplateStringsArray) {
      const q = strings.join('?')
      if (q.includes('FROM photographer_ledger')) {
        return [
          { photographer_id: 1, name: 'Ada Lovelace', jobs: 2, owed: 5200 },
          { photographer_id: 2, name: 'Bo Only-PromptPay', jobs: 1, owed: 1000 },
          { photographer_id: 3, name: 'Cy No Details', jobs: 1, owed: 1700 },
        ]
      }
      if (q.includes('FROM photographer_payout_methods')) {
        return [
          { photographer_id: 1, method: 'bank', details_encrypted: enc({ method: 'bank', accountName: 'Ada Lovelace', bankName: thaiBanks[1], accountNumber: '1234567890' }) },
          { photographer_id: 2, method: 'promptpay', details_encrypted: enc({ method: 'promptpay', accountName: 'Bo', bankName: '', accountNumber: '0812345678' }) },
        ]
      }
      throw new Error('unexpected query')
    },
  }
  const result = await exportWiseBatch(new Request('http://x/api/admin/payouts/wise-export?from=2026-12-14&to=2026-12-20'), exportDb as never)
  const body = (await result.json()) as { reference: string; csv: string; exported: { name: string }[]; missing: { name: string; owed: number }[] }
  assert.equal(body.reference, 'Tripframe 2026-12-14 to 2026-12-20')
  assert.equal(body.exported.length, 1)
  assert.ok(body.csv.includes('Ada Lovelace') && body.csv.includes(',5200,THB,THB,') && body.csv.includes('1234567890') && body.csv.includes('Tripframe 2026-12-14 to 2026-12-20'))
  assert.ok(!body.csv.includes('Bo') && !body.csv.includes('Cy'), 'photographers without bank details are not in the file')
  assert.deepEqual(body.missing.map((item) => item.name), ['Bo Only-PromptPay', 'Cy No Details'])
  assert.equal((await exportWiseBatch(new Request('http://x/api/admin/payouts/wise-export?from=bad&to=2026-12-20'), exportDb as never)).status, 400)
}

// The pay shown in messages is the pay saved with the booking, not today's pricing.
{
  const store = sqlLineStore({ sql: async () => { throw new Error('down') } } as never)
  const saved = await store.pay({ country: 'Thailand', service: 'drone', hours: 2, photographerPay: 1234 } as never)
  assert.equal(saved.amount, 1234)
}
console.log('payout onboarding checks passed')

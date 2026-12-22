import { checkPayoutDetails, isDate, payoutMethodLabel, wiseBatchCsv, type PayoutDetails } from '../../src/lib/earnings.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import type { LineApi } from './line.ts'
import { sendPayoutReceipt } from './lineBot.ts'
import { json, readJson, saveFailed } from './leadHttp.ts'
import { decryptText, encryptText, payoutKey } from './payoutCrypto.ts'

type Row = Record<string, unknown>
const rows = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : [])
const text = (value: unknown) => (value == null ? '' : String(value))
const day = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : text(value).slice(0, 10))

/** The photographer's LINE id, and the LINE client, when MESSENGER=line is set up. Injected so it can be tested. */
export type ReceiptDeps = { line: LineApi | null; lineUserOf(photographerId: string): Promise<string | null>; languageOf?(photographerId: string): Promise<'en' | 'th'> }

/** The optional date filter (Thailand dates). Without it, everything payable and unpaid is included. Null when a date is malformed. */
function range(url: URL): { from: string | null; to: string | null } | null {
  const from = url.searchParams.get('from') || null
  const to = url.searchParams.get('to') || null
  if ((from !== null && !isDate(from)) || (to !== null && !isDate(to)) || (from !== null && to !== null && from > to)) return null
  return { from, to }
}

/** Balance owed per photographer for the date range (Thailand dates), with payout method and last payout. */
export async function listPayouts(req: Request, db: QueryDatabase): Promise<Response> {
  const dates = range(new URL(req.url))
  if (!dates) return json(400, { error: 'Send from and to as YYYY-MM-DD, with from not after to, or leave them out.' })
  const secret = payoutKey()
  try {
    const owed = rows(await db.sql`
      SELECT l.photographer_id, p.name, count(*) AS jobs, sum(l.pay) AS owed, max(l.currency) AS currency
      FROM photographer_ledger l JOIN photographer_leads p ON p.id = l.photographer_id
      WHERE l.payout_id IS NULL AND (${dates.from}::date IS NULL OR (l.created_at AT TIME ZONE 'Asia/Bangkok')::date >= ${dates.from}::date) AND (${dates.to}::date IS NULL OR (l.created_at AT TIME ZONE 'Asia/Bangkok')::date <= ${dates.to}::date)
        AND (l.kind <> 'job' OR l.created_at + interval '48 hours' <= now()) AND NOT EXISTS (SELECT 1 FROM bookings hb WHERE hb.id = l.booking_id AND hb.status = 'refund_requested')
      GROUP BY l.photographer_id, p.name ORDER BY p.name
    `)
    const methods = rows(await db.sql`SELECT photographer_id, method, details_encrypted FROM photographer_payout_methods`)
    const last = rows(await db.sql`
      SELECT DISTINCT ON (photographer_id) photographer_id, amount, currency, reference, paid_on FROM photographer_payouts ORDER BY photographer_id, id DESC
    `)
    const history = rows(await db.sql`
      SELECT o.id, o.photographer_id, p.name, o.amount, o.currency, o.reference, o.paid_on, o.period_from, o.period_to
      FROM photographer_payouts o JOIN photographer_leads p ON p.id = o.photographer_id ORDER BY o.id DESC LIMIT 50
    `)
    const payoutMethod = (id: string) => {
      const found = methods.find((row) => text(row.photographer_id) === id)
      if (!found) return null
      let details: PayoutDetails | null = null
      try {
        details = secret ? (JSON.parse(decryptText(text(found.details_encrypted), secret)) as PayoutDetails) : null
      } catch {
        details = null
      }
      return { method: text(found.method), label: payoutMethodLabel(text(found.method)), details, readable: details !== null }
    }
    return json(200, {
      from: dates.from,
      to: dates.to,
      keyConfigured: secret !== null,
      balances: owed.map((row) => {
        const id = text(row.photographer_id)
        const previous = last.find((item) => text(item.photographer_id) === id)
        return {
          photographerId: id,
          name: text(row.name),
          jobs: Number(row.jobs),
          owed: Number(row.owed),
          currency: text(row.currency),
          payoutMethod: payoutMethod(id),
          lastPayout: previous ? { amount: Number(previous.amount), currency: text(previous.currency), reference: text(previous.reference), paidOn: day(previous.paid_on) } : null,
        }
      }),
      history: history.map((row) => ({
        id: text(row.id), photographerId: text(row.photographer_id), name: text(row.name), amount: Number(row.amount), currency: text(row.currency),
        reference: text(row.reference), paidOn: day(row.paid_on), from: day(row.period_from), to: day(row.period_to),
      })),
    })
  } catch (error) {
    return saveFailed('admin payouts', error)
  }
}

/** Stores a photographer's payout method with the account details encrypted. */
export async function savePayoutMethod(req: Request, db: QueryDatabase): Promise<Response> {
  const parsed = await readJson(req, 'PUT')
  if (!parsed.ok) return parsed.response
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-1) ?? ''
  if (!/^\d{1,15}$/.test(id)) return json(404, { error: 'Photographer not found.' })
  const secret = payoutKey()
  if (!secret) return json(503, { error: 'Set PAYOUT_ENCRYPTION_KEY (16+ characters) before saving payout details.' })
  const checked = checkPayoutDetails(parsed.body)
  if (!checked.ok) return json(400, { error: checked.error })
  try {
    await db.sql`
      INSERT INTO photographer_payout_methods (photographer_id, method, details_encrypted, updated_at)
      VALUES (${Number(id)}, ${checked.value.method}, ${encryptText(JSON.stringify(checked.value), secret)}, now())
      ON CONFLICT (photographer_id) DO UPDATE SET method = EXCLUDED.method, details_encrypted = EXCLUDED.details_encrypted, updated_at = now()
    `
    return json(200, { ok: true })
  } catch (error) {
    return saveFailed('payout method', error)
  }
}

/** Marks everything owed in the range as paid (jobs still inside their 48-hour report window, or with an open refund request, stay on hold), with the bank or wallet reference, and sends the LINE receipt. */
export async function markPaid(req: Request, db: QueryDatabase, receipt: ReceiptDeps): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-2) ?? ''
  const { paidOn } = parsed.body
  const from = parsed.body.from ?? null
  const to = parsed.body.to ?? null
  const asOf = typeof parsed.body.asOf === 'string' && !Number.isNaN(Date.parse(parsed.body.asOf)) ? new Date(parsed.body.asOf).toISOString() : null
  const reference = typeof parsed.body.reference === 'string' ? parsed.body.reference.trim().replace(/[<>]/g, '') : ''
  if (!/^\d{1,15}$/.test(id) || (from !== null && !isDate(from)) || (to !== null && !isDate(to)) || (isDate(from) && isDate(to) && from > to) || !isDate(paidOn)) return json(400, { error: 'Send paidOn as YYYY-MM-DD; from and to are optional dates.' })
  if (reference.length < 2 || reference.length > 80) return json(400, { error: 'Enter the payment reference.' })
  try {
    // Jobs of a photographer without payout details stay unpaid until they add them.
    if (rows(await db.sql`SELECT method FROM photographer_payout_methods WHERE photographer_id = ${Number(id)}`).length === 0) return json(409, { error: 'Waiting for bank details: this photographer has not added a payout method yet.' })
    const created = rows(await db.sql`
      INSERT INTO photographer_payouts (photographer_id, amount, currency, reference, paid_on, period_from, period_to)
      SELECT ${Number(id)}, 0, COALESCE(max(currency), 'THB'), ${reference}, ${paidOn}::date, COALESCE(${from}::date, min((created_at AT TIME ZONE 'Asia/Bangkok')::date), ${paidOn}::date), COALESCE(${to}::date, ${paidOn}::date)
      FROM photographer_ledger WHERE photographer_id = ${Number(id)} AND payout_id IS NULL
      RETURNING id, currency
    `)[0]
    if (!created) return json(500, { error: 'The payout could not be created.' })
    // Claiming the entries first means two clicks cannot pay the same job twice.
    const claimed = rows(await db.sql`
      UPDATE photographer_ledger SET payout_id = ${Number(created.id)}
      WHERE photographer_id = ${Number(id)} AND payout_id IS NULL
        AND (${from}::date IS NULL OR (created_at AT TIME ZONE 'Asia/Bangkok')::date >= ${from}::date) AND (${to}::date IS NULL OR (created_at AT TIME ZONE 'Asia/Bangkok')::date <= ${to}::date)
        AND (${asOf}::timestamptz IS NULL OR created_at <= ${asOf}::timestamptz)
        AND (kind <> 'job' OR created_at + interval '48 hours' <= now())
        AND NOT EXISTS (SELECT 1 FROM bookings hb WHERE hb.id = photographer_ledger.booking_id AND hb.status = 'refund_requested')
      RETURNING pay
    `)
    const amount = claimed.reduce((sum, row) => sum + Number(row.pay), 0)
    if (claimed.length === 0) {
      await db.sql`DELETE FROM photographer_payouts WHERE id = ${Number(created.id)}`
      return json(409, { error: 'Nothing payable is owed to this photographer.' })
    }
    await db.sql`UPDATE photographer_payouts SET amount = ${amount} WHERE id = ${Number(created.id)}`
    const payout = { amount, currency: text(created.currency), reference, paidOn, jobs: claimed.length }

    let receiptSent = false
    try {
      const user = receipt.line ? await receipt.lineUserOf(id) : null
      if (receipt.line && user) {
        const method = rows(await db.sql`SELECT method FROM photographer_payout_methods WHERE photographer_id = ${Number(id)}`)[0]
        await sendPayoutReceipt(receipt.line, user, { ...payout, methodLabel: method ? payoutMethodLabel(text(method.method)) : '' }, (await receipt.languageOf?.(id)) ?? 'both')
        receiptSent = true
      }
    } catch (error) {
      console.error(`payout receipt failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
    return json(200, { ok: true, ...payout, receiptSent })
  } catch (error) {
    return saveFailed('mark payout paid', error)
  }
}

/**
 * The Wise batch CSV for the range: one row per photographer (summed), THB to a Thai bank account.
 * Account details are decrypted here only. Photographers without readable bank details are returned apart, not in the file.
 */
export async function exportWiseBatch(req: Request, db: QueryDatabase): Promise<Response> {
  const dates = range(new URL(req.url))
  if (!dates) return json(400, { error: 'Send from and to as YYYY-MM-DD, with from not after to, or leave them out.' })
  // Mark-paid sends this back, so only jobs that were in the file are paid.
  const asOf = new Date().toISOString()
  const secret = payoutKey()
  if (!secret) return json(503, { error: 'Set PAYOUT_ENCRYPTION_KEY before exporting.' })
  try {
    const owed = rows(await db.sql`
      SELECT l.photographer_id, p.name, count(*) AS jobs, sum(l.pay) AS owed
      FROM photographer_ledger l JOIN photographer_leads p ON p.id = l.photographer_id
      WHERE l.payout_id IS NULL AND l.currency = 'THB' AND (${dates.from}::date IS NULL OR (l.created_at AT TIME ZONE 'Asia/Bangkok')::date >= ${dates.from}::date) AND (${dates.to}::date IS NULL OR (l.created_at AT TIME ZONE 'Asia/Bangkok')::date <= ${dates.to}::date)
        AND (${asOf}::timestamptz IS NULL OR l.created_at <= ${asOf}::timestamptz)
        AND (l.kind <> 'job' OR l.created_at + interval '48 hours' <= now()) AND NOT EXISTS (SELECT 1 FROM bookings hb WHERE hb.id = l.booking_id AND hb.status = 'refund_requested')
      GROUP BY l.photographer_id, p.name HAVING sum(l.pay) > 0 ORDER BY p.name
    `)
    const methods = rows(await db.sql`SELECT photographer_id, method, details_encrypted FROM photographer_payout_methods`)
    const items: { photographerId: string; name: string; bankName: string; accountNumber: string; amount: number; jobs: number }[] = []
    const missing: { photographerId: string; name: string; owed: number; jobs: number }[] = []
    for (const row of owed) {
      const id = text(row.photographer_id)
      const found = methods.find((item) => text(item.photographer_id) === id && text(item.method) === 'bank')
      let details: PayoutDetails | null = null
      try {
        details = found ? (JSON.parse(decryptText(text(found.details_encrypted), secret)) as PayoutDetails) : null
      } catch {
        details = null
      }
      if (details?.accountNumber && details.bankName && details.accountName) {
        items.push({ photographerId: id, name: details.accountName, bankName: details.bankName, accountNumber: details.accountNumber, amount: Number(row.owed), jobs: Number(row.jobs) })
      } else {
        missing.push({ photographerId: id, name: text(row.name), owed: Number(row.owed), jobs: Number(row.jobs) })
      }
    }
    const reference = dates.from && dates.to ? `Tripframe ${dates.from} to ${dates.to}` : `Tripframe payout ${asOf.slice(0, 10)}`
    return json(200, {
      asOf,
      reference,
      csv: items.length > 0 ? wiseBatchCsv(items, reference) : '',
      exported: items.map((item) => ({ photographerId: item.photographerId, name: item.name, amount: item.amount, jobs: item.jobs })),
      missing,
    })
  } catch (error) {
    return saveFailed('wise export', error)
  }
}

// The photographer's payout details form: a single-use link (7 days) sent in LINE, saved encrypted like the admin's payout methods.
import { randomBytes } from 'node:crypto'
import { checkPayoutForm, thaiBanks } from '../../src/lib/earnings.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import type { LineApi } from './line.ts'
import { allSetCard, localize } from './lineFlex.ts'
import { json, readJson } from './leadHttp.ts'
import { encryptText, payoutKey } from './payoutCrypto.ts'

type Row = Record<string, unknown>
const rows = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : [])
const text = (value: unknown) => (value == null ? '' : String(value))
const firstName = (name: unknown) => text(name).split(/\s+/)[0] ?? ''

/** A new payout link token for an approved photographer. Older unused tokens stop working. */
export async function createPayoutToken(db: QueryDatabase, photographerId: string): Promise<string> {
  const token = randomBytes(18).toString('base64url')
  await db.sql`DELETE FROM photographer_payout_tokens WHERE photographer_id = ${Number(photographerId)} AND used_at IS NULL`
  await db.sql`
    INSERT INTO photographer_payout_tokens (token, photographer_id, expires_at) VALUES (${token}, ${Number(photographerId)}, now() + interval '7 days')
  `
  return token
}

const GONE = 'This link has expired or was already used. Ask Tripframe for a new one. / ลิงก์นี้หมดอายุหรือถูกใช้แล้ว กรุณาขอลิงก์ใหม่จาก Tripframe'
const RETRY = 'We could not save this right now. Please try again shortly. / ตอนนี้บันทึกไม่ได้ กรุณาลองอีกครั้งในอีกสักครู่'
const validToken = (value: unknown) => (typeof value === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(value) ? value : null)

export type PayoutFormDeps = { db: QueryDatabase; line: LineApi | null }

/** GET ?token= checks the link and gives the first name. POST saves the details. */
export async function payoutFormApi(req: Request, deps: PayoutFormDeps): Promise<Response> {
  const { db } = deps
  if (req.method === 'GET') {
    const token = validToken(new URL(req.url).searchParams.get('token'))
    if (!token) return json(404, { error: GONE })
    try {
      const row = rows(await db.sql`
        SELECT l.name FROM photographer_payout_tokens t JOIN photographer_leads l ON l.id = t.photographer_id
        WHERE t.token = ${token} AND t.used_at IS NULL AND t.expires_at > now() AND l.status = 'approved'
      `)[0]
      return row ? json(200, { name: firstName(row.name), banks: thaiBanks }) : json(410, { error: GONE })
    } catch (error) {
      console.error(`payout form failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      return json(503, { error: RETRY })
    }
  }
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed. / ไม่รองรับวิธีนี้' })
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response
  const token = validToken(parsed.body.token)
  if (!token) return json(404, { error: GONE })
  const secret = payoutKey()
  if (!secret) return json(503, { error: RETRY })
  const checked = checkPayoutForm(parsed.body)
  if (!checked.ok) return json(400, { error: checked.error })
  try {
    // Claim the link first so it works once, even with two taps.
    const claimed = rows(await db.sql`
      UPDATE photographer_payout_tokens t SET used_at = now() FROM photographer_leads l
      WHERE t.token = ${token} AND t.used_at IS NULL AND t.expires_at > now() AND l.id = t.photographer_id AND l.status = 'approved'
      RETURNING t.photographer_id, l.name
    `)[0]
    if (!claimed) return json(410, { error: GONE })
    const id = Number(claimed.photographer_id)
    try {
      await db.sql`
        INSERT INTO photographer_payout_methods (photographer_id, method, details_encrypted, updated_at)
        VALUES (${id}, ${checked.value.method}, ${encryptText(JSON.stringify(checked.value), secret)}, now())
        ON CONFLICT (photographer_id) DO UPDATE SET method = EXCLUDED.method, details_encrypted = EXCLUDED.details_encrypted, updated_at = now()
      `
    } catch (error) {
      await db.sql`UPDATE photographer_payout_tokens SET used_at = NULL WHERE token = ${token}`
      throw error
    }
    // Now the photographer hears that they are linked. Best effort: the details are saved either way.
    try {
      const known = rows(await db.sql`SELECT channel, language FROM photographer_availability WHERE photographer_id = ${id}`)[0]
      if (deps.line && known?.channel) await deps.line.push(text(known.channel), localize([allSetCard()], known.language === 'en' ? 'en' : 'th'))
    } catch (error) {
      console.error(`payout form: LINE message failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
    return json(200, { ok: true })
  } catch (error) {
    console.error(`payout form failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return json(503, { error: RETRY })
  }
}

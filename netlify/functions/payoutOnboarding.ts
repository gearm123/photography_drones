// The photographer's payout details form: a single-use link (7 days) sent in LINE, saved encrypted like the admin's payout methods.
import { randomBytes } from 'node:crypto'
import { checkPayoutForm, thaiBanks } from '../../src/lib/earnings.ts'
import { bestEffortPhone } from '../../src/lib/leadRules.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import type { LineApi } from './line.ts'
import { both, checkingText, localize, text as lineText } from './lineFlex.ts'
import { json, readJson } from './leadHttp.ts'
import { markFormOpened, markFormSubmitted } from './onboardingTracking.ts'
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

/** A single-use form link (7 days) for a LINE user who is not linked yet. The user must already be in line_unlinked_users. */
export async function createOnboardingToken(db: QueryDatabase, lineUserId: string): Promise<string> {
  const token = randomBytes(18).toString('base64url')
  await db.sql`DELETE FROM line_onboarding_tokens WHERE line_user_id = ${lineUserId} AND used_at IS NULL`
  await db.sql`INSERT INTO line_onboarding_tokens (token, line_user_id, expires_at) VALUES (${token}, ${lineUserId}, now() + interval '7 days')`
  return token
}

/**
 * The phone as typed on the onboarding form, in international form. A leading 0 means Thailand (+66); otherwise the number needs its country code.
 * Returns null for anything that is not a plausible number.
 */
export function onboardingPhone(country: unknown, number: unknown): string | null {
  const code = typeof country === 'string' ? country.replace(/[^\d]/g, '') : '66'
  const digits = typeof number === 'string' ? number.replace(/[\s().-]/g, '') : ''
  if (!/^\+?\d{6,15}$/.test(digits) || !/^\d{1,4}$/.test(code)) return null
  const full = digits.startsWith('+') ? digits : digits.startsWith('00') ? `+${digits.slice(2)}` : `+${code}${digits.replace(/^0+/, '')}`
  return bestEffortPhone(full) ?? (/^\+[1-9]\d{7,14}$/.test(full) ? full : null)
}

const GONE = 'This link has expired or was already used. Ask Tripframe for a new one. / ลิงก์นี้หมดอายุหรือถูกใช้แล้ว กรุณาขอลิงก์ใหม่จาก Tripframe'
const RETRY = 'We could not save this right now. Please try again shortly. / ตอนนี้บันทึกไม่ได้ กรุณาลองอีกครั้งในอีกสักครู่'
const validToken = (value: unknown) => (typeof value === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(value) ? value : null)

export type PayoutFormDeps = {
  db: QueryDatabase
  line: LineApi | null
  /** Links a new LINE friend to the one photographer with their phone, if there is exactly one. True when linked. */
  autoLink?: (userId: string, phone: string) => Promise<boolean>
  /** True when any photographer already has this phone. Without it, every phone counts as known (no application is made). */
  phoneKnown?: (phone: string) => Promise<boolean>
  /** Makes a pending application from the form and links the LINE user to it. */
  apply?: (userId: string, phone: string, name: string, application: Application, token: string) => Promise<void>
}

export const islands = ['Koh Samui', 'Koh Phangan', 'Koh Tao'] as const
export const applicationServices = ['phone', 'camera', 'drone'] as const
const tierOf = { phone: 'mobile', camera: 'professional', drone: 'drone' } as const

export type Application = { island: (typeof islands)[number]; specialties: ('mobile' | 'professional' | 'drone')[]; years: number; experience: string; portfolioUrls: string[] }

/** The application fields of the form: island, services, years of experience and an optional portfolio link or Instagram. */
export function checkApplication(body: Record<string, unknown>): { ok: true; value: Application } | { ok: false; error: string } {
  const island = (islands as readonly string[]).find((item) => item === body.island)
  if (!island) return { ok: false, error: 'Choose your island. / เลือกเกาะของคุณ' }
  const picked = Array.isArray(body.services) ? body.services.filter((item): item is (typeof applicationServices)[number] => (applicationServices as readonly unknown[]).includes(item)) : []
  if (picked.length === 0) return { ok: false, error: 'Choose at least one service. / เลือกบริการอย่างน้อยหนึ่งอย่าง' }
  const years = typeof body.years === 'number' || (typeof body.years === 'string' && body.years.trim() !== '') ? Number(body.years) : NaN
  if (!Number.isInteger(years) || years < 0 || years > 60) return { ok: false, error: 'Enter your years of experience (0 to 60). / กรอกประสบการณ์เป็นปี (0-60)' }
  const raw = typeof body.portfolio === 'string' ? body.portfolio.trim().slice(0, 300) : ''
  const handle = raw.replace(/^@/, '')
  let portfolio: string | null = null
  if (raw) {
    if (/^https?:\/\/[^\s<>]+$/i.test(raw)) portfolio = raw
    else if (/^[A-Za-z0-9._]{2,30}$/.test(handle)) portfolio = `https://instagram.com/${handle}`
    else return { ok: false, error: 'Enter a link or your Instagram name, or leave it empty. / กรอกลิงก์หรือชื่อ Instagram หรือเว้นว่างไว้' }
  }
  return {
    ok: true,
    value: {
      island: island as Application['island'],
      specialties: [...new Set(picked.map((item) => tierOf[item]))],
      years,
      experience: years === 0 ? 'Less than 1 year' : years === 1 ? '1 year' : `${years} years`,
      portfolioUrls: portfolio ? [portfolio] : [],
    },
  }
}

/** GET ?token= checks the link and gives the first name. POST saves the details. */
export async function payoutFormApi(req: Request, deps: PayoutFormDeps): Promise<Response> {
  const { db } = deps
  if (req.method === 'GET') {
    const token = validToken(new URL(req.url).searchParams.get('token'))
    if (!token) return json(404, { error: GONE })
    try {
      const row = rows(await db.sql`
        SELECT t.photographer_id, l.name FROM photographer_payout_tokens t JOIN photographer_leads l ON l.id = t.photographer_id
        WHERE t.token = ${token} AND t.used_at IS NULL AND t.expires_at > now() AND l.status = 'approved'
      `)[0]
      if (row) {
        await markFormOpened(db, { photographerId: text(row.photographer_id) })
        return json(200, { name: firstName(row.name), banks: thaiBanks })
      }
      // Not a photographer's link: a new LINE friend's onboarding link.
      const friend = rows(await db.sql`SELECT line_user_id FROM line_onboarding_tokens WHERE token = ${token} AND used_at IS NULL AND expires_at > now()`)[0]
      if (!friend) return json(410, { error: GONE })
      await markFormOpened(db, { userId: text(friend.line_user_id) })
      return json(200, { onboarding: true, banks: thaiBanks })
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
  try {
    const friend = rows(await db.sql`SELECT 1 FROM line_onboarding_tokens WHERE token = ${token}`)[0]
    if (friend) return await onboardingSubmit(parsed.body, token, deps)
    if (!secret) return json(503, { error: RETRY })
  } catch (error) {
    console.error(`onboarding form failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return json(503, { error: RETRY })
  }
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
    await markFormSubmitted(db, String(id))
    // Now the photographer hears that they are linked. Best effort: the details are saved either way.
    try {
      const known = rows(await db.sql`SELECT channel, language FROM photographer_availability WHERE photographer_id = ${id}`)[0]
      if (deps.line && known?.channel) await deps.line.push(text(known.channel), localize([lineText(both('Bank account saved. We will pay you every Monday. Thank you!', 'บันทึกบัญชีธนาคารแล้ว เราจะจ่ายเงินให้คุณทุกวันจันทร์ ขอบคุณครับ'))], known.language === 'en' ? 'en' : 'th'))
    } catch (error) {
      console.error(`payout form: LINE message failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
    return json(200, { ok: true })
  } catch (error) {
    console.error(`payout form failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return json(503, { error: RETRY })
  }
}

/** The new friend's form: full name, phone (and the application fields). Saved on the unlinked LINE user. One matching photographer links them at once; otherwise an admin confirms who they are. */
async function onboardingSubmit(body: Record<string, unknown>, token: string, deps: PayoutFormDeps): Promise<Response> {
  const { db } = deps
  const name = typeof body.fullName === 'string' ? body.fullName.trim().replace(/[<>]/g, '').replace(/\s+/g, ' ').slice(0, 80) : ''
  if (name.length < 2) return json(400, { error: 'Enter your full name. / กรอกชื่อ-นามสกุล' })
  const phone = onboardingPhone(body.countryCode, body.phone)
  if (!phone) return json(400, { error: 'Enter the phone number you applied with, with the country code. / กรอกเบอร์โทรที่ใช้สมัคร พร้อมรหัสประเทศ' })
  // Bank details are asked after the first completed job, not here.
  // Nobody has this phone: this is a new application, so the application fields count too.
  const isNew = deps.phoneKnown && deps.apply ? !(await deps.phoneKnown(phone)) : false
  const application = isNew ? checkApplication(body) : null
  if (application && !application.ok) return json(400, { error: application.error })
  // Claim the link first so it works once.
  const claimed = rows(await db.sql`
    UPDATE line_onboarding_tokens SET used_at = now() WHERE token = ${token} AND used_at IS NULL AND expires_at > now() RETURNING line_user_id
  `)[0]
  if (!claimed) return json(410, { error: GONE })
  const userId = text(claimed.line_user_id)
  let language: string | null = null
  try {
    const saved = rows(await db.sql`
      UPDATE line_unlinked_users SET entered_name = ${name}, entered_phone = ${phone}, payout_encrypted = NULL, submitted_at = now()
      WHERE line_user_id = ${userId} RETURNING language
    `)[0]
    if (!saved) throw new Error('unlinked user is gone')
    language = saved.language == null ? null : text(saved.language)
  } catch (error) {
    await db.sql`UPDATE line_onboarding_tokens SET used_at = NULL WHERE token = ${token}`
    throw error
  }
  if (isNew && application?.ok && deps.apply) {
    try {
      await deps.apply(userId, phone, name, application.value, token)
      return json(200, { ok: true, onboarding: true, application: true })
    } catch (error) {
      console.error(`onboarding application failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
  }
  // Exactly one photographer has this phone: linked now, and "You're all set" is sent instead of the waiting message.
  try {
    if (deps.autoLink && (await deps.autoLink(userId, phone))) return json(200, { ok: true, onboarding: true, linked: true })
  } catch (error) {
    console.error(`onboarding auto-link failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
  try {
    if (deps.line) await deps.line.push(userId, localize([lineText(checkingText(name.split(' ')[0] ?? name))], language === 'en' ? 'en' : language === 'th' ? 'th' : 'both'))
  } catch (error) {
    console.error(`onboarding form: LINE message failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
  return json(200, { ok: true, onboarding: true })
}

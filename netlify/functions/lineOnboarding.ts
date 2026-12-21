// Matching a new LINE friend (who filled in the form) to an approved photographer, and linking them.
import { bestEffortPhone } from '../../src/lib/leadRules.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import type { LineApi } from './line.ts'
import { onboardingMessage } from './lineBot.ts'
import { allSetCard, both, localize, text as lineText } from './lineFlex.ts'
import { leadKey, MAX_SAMPLES, pendingKey, type PhotoStore } from './applicationPhotos.ts'
import type { Application } from './payoutOnboarding.ts'
import { sqlLineStore } from './lineStore.ts'
import { markOnboardingSent } from './onboardingTracking.ts'

type Row = Record<string, unknown>
const rows = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : [])
const text = (value: unknown) => (value == null ? '' : String(value))
const siteUrl = () => process.env.URL || 'https://photography-invite.netlify.app'

export type Candidate = { id: string; name: string; phone: string | null; phoneNormalized: string | null }

/** Approved photographers, and applicants still waiting for a decision, that have no LINE account yet. */
export async function unlinkedPhotographers(db: QueryDatabase): Promise<Candidate[]> {
  const found = rows(await db.sql`
    SELECT l.id, l.name, l.phone, l.phone_normalized FROM photographer_leads l LEFT JOIN photographer_availability av ON av.photographer_id = l.id
    WHERE l.status IN ('approved', 'pending') AND av.channel IS NULL ORDER BY l.name
  `)
  return found.map((row) => ({ id: text(row.id), name: text(row.name), phone: row.phone == null ? null : text(row.phone), phoneNormalized: row.phone_normalized == null ? null : text(row.phone_normalized) }))
}

/** The one photographer whose phone is this number, or null when none or several have it. */
export function suggestMatch(phone: string | null, photographers: Candidate[]): { id: string; name: string } | null {
  if (!phone) return null
  const same = photographers.filter((item) => (item.phoneNormalized ?? (item.phone ? bestEffortPhone(item.phone) : null)) === phone)
  return same.length === 1 ? { id: same[0]!.id, name: same[0]!.name } : null
}

export type Linked = { ok: true; messaged: boolean } | { ok: false; status: number; error: string }

/**
 * Links the LINE user to the photographer, moves the payout details they entered onto the photographer, copies their language,
 * and sends the next message, Thai by default: "You're all set" when payout details are on file, otherwise the bank-details card.
 */
export async function linkLineUser(db: QueryDatabase, line: LineApi | null, userId: string, photographerId: string): Promise<Linked> {
  const user = rows(await db.sql`SELECT language, payout_encrypted, onboarding_sent_at, onboarding_send_ok, form_opened_at, submitted_at FROM line_unlinked_users WHERE line_user_id = ${userId}`)[0]
  const photographer = rows(await db.sql`SELECT id, name, status FROM photographer_leads WHERE id = ${Number(photographerId)} AND status IN ('approved', 'pending')`)[0]
  if (!user || !photographer) return { ok: false, status: 404, error: 'That LINE user or photographer was not found.' }
  if (rows(await db.sql`SELECT 1 FROM photographer_availability WHERE channel = ${userId}`).length > 0) return { ok: false, status: 409, error: 'That LINE user is already linked.' }
  if (rows(await db.sql`SELECT 1 FROM photographer_availability WHERE photographer_id = ${Number(photographerId)} AND channel IS NOT NULL`).length > 0) {
    return { ok: false, status: 409, error: 'That photographer is already linked to a LINE account.' }
  }
  const language = user.language === 'en' ? 'en' : user.language === 'th' ? 'th' : null
  const store = sqlLineStore(db)
  await attachLineUser(db, userId, photographerId, user)
  if (!line) return { ok: true, messaged: false }
  try {
    // An applicant still waiting for a decision hears that we are checking; the onboarding card comes with the approval.
    if (photographer.status === 'pending') {
      await line.push(userId, localize([applicationThanks()], language ?? 'th'))
      return { ok: true, messaged: true }
    }
    const person = { id: photographerId, name: text(photographer.name).split(/\s+/)[0] ?? '', language: (language ?? 'th') as 'en' | 'th' }
    await line.push(userId, localize([await onboardingMessage(store, person, siteUrl())], language ?? 'th'))
    await markOnboardingSent(db, { photographerId }, true)
    return { ok: true, messaged: true }
  } catch (error) {
    await markOnboardingSent(db, { photographerId }, false)
    console.error(`line link: message failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return { ok: true, messaged: false }
  }
}

/** Links the LINE user to the photographer and moves what they did before (language, tracking, payout details) onto the photographer. */
async function attachLineUser(db: QueryDatabase, userId: string, photographerId: string, user: Row): Promise<void> {
  const language = user.language === 'en' ? 'en' : user.language === 'th' ? 'th' : null
  const store = sqlLineStore(db)
  await store.link(photographerId, userId)
  if (language) await store.setLanguage(photographerId, language)
  // What happened before they were linked (message sent, form opened, form sent) moves with them.
  await db.sql`
    UPDATE photographer_availability SET onboarding_sent_at = COALESCE(onboarding_sent_at, ${user.onboarding_sent_at ?? null}::timestamptz), onboarding_send_ok = COALESCE(onboarding_send_ok, ${user.onboarding_send_ok ?? null}::boolean),
      form_opened_at = COALESCE(form_opened_at, ${user.form_opened_at ?? null}::timestamptz), form_submitted_at = COALESCE(form_submitted_at, ${user.submitted_at ?? null}::timestamptz)
    WHERE photographer_id = ${Number(photographerId)}
  `
  if (user.payout_encrypted) {
    await db.sql`
      INSERT INTO photographer_payout_methods (photographer_id, method, details_encrypted, updated_at)
      VALUES (${Number(photographerId)}, 'bank', ${text(user.payout_encrypted)}, now())
      ON CONFLICT (photographer_id) DO UPDATE SET method = EXCLUDED.method, details_encrypted = EXCLUDED.details_encrypted, updated_at = now()
    `
  }
}

/** Right after the form: links without an admin when exactly one approved, unlinked photographer has this phone. True when linked. */
export async function autoLink(db: QueryDatabase, line: LineApi | null, userId: string, phone: string): Promise<boolean> {
  const match = suggestMatch(phone, await unlinkedPhotographers(db))
  if (!match) return false
  const result = await linkLineUser(db, line, userId, match.id)
  return result.ok
}

/** Whether any photographer, whatever their status, already has this phone. */
export async function phoneKnown(db: QueryDatabase, phone: string): Promise<boolean> {
  return rows(await db.sql`SELECT 1 FROM photographer_leads WHERE phone_normalized = ${phone} OR phone = ${phone} LIMIT 1`).length > 0
}

export const applicationThanks = () =>
  lineText(both("Thanks! We've received your application and will reply here within 1–2 days.", 'ขอบคุณครับ! เราได้รับใบสมัครของคุณแล้ว จะแจ้งผลทาง LINE นี้ภายใน 1–2 วันครับ'))

/**
 * Nobody has this phone: the form becomes a new application (pending, "via LINE"), the LINE user is linked to it with their bank details,
 * their sample photos move to the application, and they get the Thai thank-you. The admin approves or rejects it from the Pending list.
 */
export async function createApplication(db: QueryDatabase, line: LineApi | null, photos: PhotoStore | null, token: string, userId: string, phone: string, name: string, application: Application): Promise<string> {
  const user = rows(await db.sql`SELECT language, payout_encrypted, onboarding_sent_at, onboarding_send_ok, form_opened_at, submitted_at FROM line_unlinked_users WHERE line_user_id = ${userId}`)[0]
  if (!user) throw new Error('unlinked user is gone')
  const specialties = application.specialties
  const created = rows(await db.sql`
    INSERT INTO photographer_leads (name, phone, phone_normalized, location, working_areas, experience, specialties, specialization, portfolio_url, portfolio_urls, status, source)
    VALUES (${name}, ${phone}, ${phone}, ${application.island}, ${application.island}, ${application.experience}, ${specialties}, ${specialties.length === 1 ? specialties[0]! : 'multiple'},
      ${application.portfolioUrls[0] ?? null}, ${application.portfolioUrls.length > 0 ? application.portfolioUrls : null}, 'pending', 'line')
    RETURNING id
  `)[0]
  if (!created) throw new Error('the application could not be saved')
  const id = text(created.id)
  await attachLineUser(db, userId, id, user)
  if (photos) {
    let kept = 0
    for (let n = 0; n < MAX_SAMPLES; n += 1) {
      try {
        const found = await photos.get(pendingKey(token, n))
        if (!found) continue
        await photos.put(leadKey(id, kept), found.bytes, found.type)
        await photos.delete(pendingKey(token, n))
        kept += 1
      } catch (error) {
        console.error(`application photo failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      }
    }
    if (kept > 0) await db.sql`UPDATE photographer_leads SET sample_photos = ${kept} WHERE id = ${Number(id)}`
  }
  if (line) {
    try {
      await line.push(userId, localize([applicationThanks()], user.language === 'en' ? 'en' : 'th'))
    } catch (error) {
      console.error(`application thanks failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    }
  }
  return id
}

/** The decision on a LINE application: approved gets "You're all set! How jobs work" (they are linked and have bank details), rejected a short polite message. Best effort. */
export async function notifyApplicant(db: QueryDatabase, line: LineApi | null, photographerId: string, action: 'approve' | 'reject'): Promise<void> {
  if (!line) return
  try {
    const found = rows(await db.sql`SELECT channel, language FROM photographer_availability WHERE photographer_id = ${Number(photographerId)}`)[0]
    if (!found?.channel) return
    const language = found.language === 'en' ? 'en' : 'th'
    const message = action === 'approve'
      ? allSetCard()
      : lineText(both("Thank you for applying to Tripframe. We can't take your application forward right now, but we really appreciate your interest.", 'ขอบคุณที่สมัครเป็นช่างภาพกับ Tripframe ครับ ตอนนี้เรายังไม่สามารถรับใบสมัครของคุณได้ แต่ขอบคุณมากที่สนใจครับ'))
    await line.push(text(found.channel), localize([message], language))
    if (action === 'approve') await markOnboardingSent(db, { photographerId }, true)
  } catch (error) {
    console.error(`applicant notice failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

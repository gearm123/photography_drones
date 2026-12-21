// Matching a new LINE friend (who filled in the form) to an approved photographer, and linking them.
import { bestEffortPhone } from '../../src/lib/leadRules.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import type { LineApi } from './line.ts'
import { onboardingMessage } from './lineBot.ts'
import { localize } from './lineFlex.ts'
import { sqlLineStore } from './lineStore.ts'
import { markOnboardingSent } from './onboardingTracking.ts'

type Row = Record<string, unknown>
const rows = (value: unknown): Row[] => (Array.isArray(value) ? (value as Row[]) : [])
const text = (value: unknown) => (value == null ? '' : String(value))
const siteUrl = () => process.env.URL || 'https://photography-invite.netlify.app'

export type Candidate = { id: string; name: string; phone: string | null; phoneNormalized: string | null }

/** Approved photographers that have no LINE account yet. */
export async function unlinkedPhotographers(db: QueryDatabase): Promise<Candidate[]> {
  const found = rows(await db.sql`
    SELECT l.id, l.name, l.phone, l.phone_normalized FROM photographer_leads l LEFT JOIN photographer_availability av ON av.photographer_id = l.id
    WHERE l.status = 'approved' AND av.channel IS NULL ORDER BY l.name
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
  const photographer = rows(await db.sql`SELECT id, name FROM photographer_leads WHERE id = ${Number(photographerId)} AND status = 'approved'`)[0]
  if (!user || !photographer) return { ok: false, status: 404, error: 'That LINE user or photographer was not found.' }
  if (rows(await db.sql`SELECT 1 FROM photographer_availability WHERE channel = ${userId}`).length > 0) return { ok: false, status: 409, error: 'That LINE user is already linked.' }
  if (rows(await db.sql`SELECT 1 FROM photographer_availability WHERE photographer_id = ${Number(photographerId)} AND channel IS NOT NULL`).length > 0) {
    return { ok: false, status: 409, error: 'That photographer is already linked to a LINE account.' }
  }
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
  if (!line) return { ok: true, messaged: false }
  try {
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

/** Right after the form: links without an admin when exactly one approved, unlinked photographer has this phone. True when linked. */
export async function autoLink(db: QueryDatabase, line: LineApi | null, userId: string, phone: string): Promise<boolean> {
  const match = suggestMatch(phone, await unlinkedPhotographers(db))
  if (!match) return false
  const result = await linkLineUser(db, line, userId, match.id)
  return result.ok
}

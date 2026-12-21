// Onboarding tracking: sent (and whether LINE accepted it), form opened, form submitted. Best effort: tracking never breaks onboarding.
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'

export type OnboardingTarget = { photographerId: string } | { userId: string }

/** An onboarding or bank-details message went out (ok = LINE accepted it). */
export async function markOnboardingSent(db: QueryDatabase, target: OnboardingTarget, ok: boolean): Promise<void> {
  try {
    if ('photographerId' in target) {
      await db.sql`
        INSERT INTO photographer_availability (photographer_id, onboarding_sent_at, onboarding_send_ok, updated_at) VALUES (${Number(target.photographerId)}, now(), ${ok}, now())
        ON CONFLICT (photographer_id) DO UPDATE SET onboarding_sent_at = now(), onboarding_send_ok = EXCLUDED.onboarding_send_ok
      `
    } else {
      await db.sql`UPDATE line_unlinked_users SET onboarding_sent_at = now(), onboarding_send_ok = ${ok} WHERE line_user_id = ${target.userId}`
    }
  } catch (error) {
    console.error(`onboarding tracking failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

/** The form link was opened (first time only). */
export async function markFormOpened(db: QueryDatabase, target: OnboardingTarget): Promise<void> {
  try {
    if ('photographerId' in target) {
      await db.sql`
        INSERT INTO photographer_availability (photographer_id, form_opened_at, updated_at) VALUES (${Number(target.photographerId)}, now(), now())
        ON CONFLICT (photographer_id) DO UPDATE SET form_opened_at = COALESCE(photographer_availability.form_opened_at, now())
      `
    } else {
      await db.sql`UPDATE line_unlinked_users SET form_opened_at = COALESCE(form_opened_at, now()) WHERE line_user_id = ${target.userId}`
    }
  } catch (error) {
    console.error(`onboarding tracking failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

/** A photographer's own form was submitted. (A new friend's submission is kept as submitted_at on the unlinked user.) */
export async function markFormSubmitted(db: QueryDatabase, photographerId: string): Promise<void> {
  try {
    await db.sql`
      INSERT INTO photographer_availability (photographer_id, form_submitted_at, updated_at) VALUES (${Number(photographerId)}, now(), now())
      ON CONFLICT (photographer_id) DO UPDATE SET form_submitted_at = now()
    `
  } catch (error) {
    console.error(`onboarding tracking failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

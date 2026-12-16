import type { Config } from '@netlify/functions'
import { readPhotographerBody, type FieldErrors } from '../../src/lib/leadRules.ts'
import { isSameApplicant } from '../../src/lib/photographerDuplicate.ts'
import { submitPhotographerForm } from '../../src/lib/netlifyForm.ts'
import { mapPhotographer } from '../../src/lib/photographerRecord.ts'
import { checkSpam, database, errorText, json, readJson, saveFailed } from './leadHttp.ts'

type LeadRow = Record<string, unknown>

export default async function handler(req: Request): Promise<Response> {
  const parsed = await readJson(req)
  if (!parsed.ok) return parsed.response

  const spam = checkSpam(parsed.body)
  if (spam.action === 'discard') return json(200, { ok: true })
  if (spam.action === 'reject') return spam.response

  const lead = readPhotographerBody(parsed.body, true)
  if (!lead.ok) return json(400, { error: 'Check the highlighted fields.', fields: lead.fields })

  try {
    const db = database()

    const open = await db.sql<LeadRow>`
      SELECT phone, line_id FROM photographer_leads WHERE status IN ('pending', 'approved')
    `
    // A repeat gets the normal success answer, with nothing saved and no notice sent.
    if (asRows(open).some((row) => isSameApplicant(lead.value, { phone: row.phone, lineId: row.line_id }))) {
      return json(200, { ok: true, status: 'pending' })
    }

    const inserted = await db.sql<LeadRow>`
      INSERT INTO photographer_leads (
        name,
        email,
        location,
        specialization,
        portfolio_url,
        phone,
        phone_normalized,
        equipment,
        experience,
        availability,
        working_areas,
        hourly_rate_cents,
        currency,
        specialties,
        portfolio_urls,
        status,
        line_id,
        utm_source,
        utm_campaign
      )
      VALUES (
        ${lead.value.name},
        ${lead.value.email || null},
        ${lead.value.location || null},
        ${lead.value.specialization},
        ${lead.value.portfolioUrl},
        ${lead.value.phone || null},
        ${lead.value.phoneNormalized},
        ${lead.value.equipment},
        ${lead.value.experience},
        ${lead.value.availability},
        ${lead.value.workingAreas || null},
        ${lead.value.hourlyRateCents},
        ${lead.value.currency},
        ${lead.value.specialties.length > 0 ? lead.value.specialties : null},
        ${lead.value.portfolioUrls.length > 0 ? lead.value.portfolioUrls : null},
        'pending',
        ${lead.value.lineId},
        ${lead.value.utmSource},
        ${lead.value.utmCampaign}
      )
      RETURNING id, name, email, phone, location, equipment, experience, availability, working_areas,
        hourly_rate_cents, currency, specialties, specialization, portfolio_urls, portfolio_url, status, created_at,
        line_id, utm_source, utm_campaign
    `
    const row = asRows(inserted)[0]
    if (row) {
      try {
        const notice = await submitPhotographerForm(mapPhotographer(row), siteOrigin())
        if (!notice.ok) console.error(`photographer form notice failed: ${notice.error}`)
      } catch (error) {
        console.error(`photographer form notice failed: ${error instanceof Error ? error.message : 'unknown error'}`)
      }
    }
    return json(200, { ok: true, status: 'pending' })
  } catch (error) {
    const duplicate = duplicateFromError(error)
    if (duplicate) return json(409, { error: 'This photographer is already registered.', fields: duplicate })
    return saveFailed('photographer lead', error)
  }
}

function siteOrigin(): string {
  return process.env.DEPLOY_PRIME_URL || process.env.URL || 'https://photography-invite.netlify.app'
}

function asRows(rows: LeadRow[] | LeadRow): LeadRow[] {
  return Array.isArray(rows) ? rows : []
}

function duplicateFromError(error: unknown): FieldErrors | null {
  const text = errorText(error)
  if (!text.includes('23505') && !text.toLowerCase().includes('duplicate key')) return null
  const email = text.includes('email')
  const phone = text.includes('phone')
  const fields: FieldErrors = {}
  if (email || !phone) fields.email = 'An application with this email is already saved.'
  if (phone || !email) fields.phone = 'An application with this WhatsApp number is already saved.'
  return fields
}

export const config: Config = {
  path: '/api/photographer-leads',
  method: 'POST',
  rateLimit: {
    windowLimit: 8,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

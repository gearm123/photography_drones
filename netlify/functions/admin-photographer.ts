import type { Config } from '@netlify/functions'
import { parseRating, readPhotographerBody } from '../../src/lib/leadRules.ts'
import { submitPhotographerForm } from '../../src/lib/netlifyForm.ts'
import { isSameApplicant } from '../../src/lib/photographerDuplicate.ts'
import { mergePhotographerEdit } from '../../src/lib/photographerEdit.ts'
import { mapPhotographer } from '../../src/lib/photographerRecord.ts'
import { statusAfter } from '../../src/lib/photographerStatus.ts'
import { syncPublicProfile } from '../../src/lib/publicProfileSync.ts'
import { agentKeyIsValid, sessionIsValid } from './adminSession.ts'
import { database, errorText, json, readJson, saveFailed } from './leadHttp.ts'
import { lineSettings, realLineApi } from './line.ts'
import { notifyApplicant } from './lineOnboarding.ts'
import { thenMarkWork } from './openWork.ts'

type LeadRow = Record<string, unknown>

function siteOrigin(): string {
  return process.env.DEPLOY_PRIME_URL || process.env.URL || 'https://photography-invite.netlify.app'
}

function photographerId(req: Request): number | null {
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-1) ?? ''
  if (!/^\d{1,18}$/.test(id)) return null
  const value = Number(id)
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

function firstRow(rows: LeadRow[] | LeadRow): LeadRow | undefined {
  return Array.isArray(rows) ? rows[0] : undefined
}

async function findPhotographer(db: ReturnType<typeof database>, id: number): Promise<LeadRow | undefined> {
  const found = await db.sql<LeadRow>`
    SELECT id, name, email, phone, location, equipment, experience, availability, working_areas,
      hourly_rate_cents, currency, specialties, specialization, portfolio_urls, portfolio_url, status, created_at,
        line_id, utm_source, utm_campaign, phone_normalized, rating, source, sample_photos
    FROM photographer_leads
    WHERE id = ${id}
    LIMIT 1
  `
  return firstRow(found)
}

async function finish(row: LeadRow) {
  try {
    await syncPublicProfile(row)
  } catch (error) {
    console.error(`public profile sync failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
  return mapPhotographer(row)
}

function duplicateFields(rows: LeadRow[], email: string, phone: string) {
  const fields: Record<string, string> = {}
  if (rows.some((row) => String(row.email).toLowerCase() === email)) {
    fields.email = 'Another photographer already uses this email.'
  }
  if (rows.some((row) => row.phone === phone)) {
    fields.phone = 'Another photographer already uses this WhatsApp number.'
  }
  return Object.keys(fields).length > 0 ? fields : null
}

export default function handler(req: Request): Promise<Response> {
  return req.method === 'GET' ? route(req) : thenMarkWork(() => route(req))
}

async function route(req: Request): Promise<Response> {
  if (!(sessionIsValid(req) || agentKeyIsValid(req))) return json(401, { error: 'Sign in required.' })

  const id = photographerId(req)
  if (!id) return json(404, { error: 'Photographer not found.' })

  if (req.method === 'GET') {
    try {
      const row = await findPhotographer(database(), id)
      if (!row) return json(404, { error: 'Photographer not found.' })
      return json(200, { photographer: mapPhotographer(row) })
    } catch (error) {
      return saveFailed('photographer lookup', error)
    }
  }

  const parsed = await readJson(req, 'PATCH')
  if (!parsed.ok) return parsed.response

  const action = typeof parsed.body.action === 'string' ? parsed.body.action : ''

  try {
    const db = database()
    const current = await findPhotographer(db, id)
    if (!current) return json(404, { error: 'Photographer not found.' })
    const currentStatus = typeof current.status === 'string' ? current.status : 'pending'

    if (action === 'notify') {
      const notice = await submitPhotographerForm(mapPhotographer(current), siteOrigin())
      if (!notice.ok) return json(502, { error: notice.error })
      return json(200, { photographer: mapPhotographer(current) })
    }

    if (action === 'edit') {
      const lead = readPhotographerBody(mergePhotographerEdit(mapPhotographer(current), parsed.body))
      if (!lead.ok) return json(400, { error: 'Check the highlighted fields.', fields: lead.fields })
      const rating = parseRating(String(parsed.body.rating ?? mapPhotographer(current).rating))
      if (rating === null) {
        return json(400, { error: 'Check the highlighted fields.', fields: { rating: 'Enter a rating from 1.0 to 5.0.' } })
      }

      const clashes = await db.sql<LeadRow>`
        SELECT email, phone
        FROM photographer_leads
        WHERE id <> ${id} AND (lower(email) = ${lead.value.email} OR phone = ${lead.value.phone})
        LIMIT 5
      `
      const fields = duplicateFields(Array.isArray(clashes) ? clashes : [], lead.value.email, lead.value.phone)
      if (fields) return json(409, { error: 'Those contact details are already in use.', fields })

      const updated = await db.sql<LeadRow>`
        UPDATE photographer_leads
        SET
          name = ${lead.value.name},
          email = ${lead.value.email || null},
          phone = ${lead.value.phone || null},
          phone_normalized = ${lead.value.phoneNormalized},
          location = ${lead.value.location || null},
          equipment = ${lead.value.equipment},
          experience = ${lead.value.experience},
          availability = ${lead.value.availability},
          working_areas = ${lead.value.workingAreas || null},
          hourly_rate_cents = ${lead.value.hourlyRateCents},
          currency = ${lead.value.currency},
          specialties = ${lead.value.specialties.length > 0 ? lead.value.specialties : null},
          specialization = ${lead.value.specialization},
          portfolio_urls = ${lead.value.portfolioUrls.length > 0 ? lead.value.portfolioUrls : null},
          portfolio_url = ${lead.value.portfolioUrl},
          rating = ${rating}
        WHERE id = ${id}
        RETURNING id, name, email, phone, location, equipment, experience, availability, working_areas,
          hourly_rate_cents, currency, specialties, specialization, portfolio_urls, portfolio_url, status, created_at,
        line_id, utm_source, utm_campaign, phone_normalized, rating, source, sample_photos
      `
      const row = firstRow(updated)
      if (!row) return json(404, { error: 'Photographer not found.' })
      return json(200, { photographer: await finish(row) })
    }

    const next = statusAfter(action, currentStatus)
    if (!next) return json(409, { error: 'That status change is not available for this photographer.' })

    if (action === 'approve') {
      const approved = await db.sql<LeadRow>`
        SELECT phone, line_id FROM photographer_leads WHERE status = 'approved' AND id <> ${id}
      `
      const applicant = { phone: current.phone, lineId: current.line_id }
      const match = (Array.isArray(approved) ? approved : []).some((row) =>
        isSameApplicant(applicant, { phone: row.phone, lineId: row.line_id }),
      )
      if (match) {
        // Only a pending duplicate is removed; a rejected application stays as it is.
        const removed = await db.sql<LeadRow>`
          DELETE FROM photographer_leads WHERE id = ${id} AND status = 'pending' RETURNING id
        `
        return json(200, { duplicate: true, removedId: firstRow(removed) ? String(id) : null })
      }
    }

    const updated = await db.sql<LeadRow>`
      UPDATE photographer_leads
      SET status = ${next}
      WHERE id = ${id} AND status = ${currentStatus}
      RETURNING id, name, email, phone, location, equipment, experience, availability, working_areas,
        hourly_rate_cents, currency, specialties, specialization, portfolio_urls, portfolio_url, status, created_at,
        line_id, utm_source, utm_campaign, phone_normalized, rating, source, sample_photos
    `
    const row = firstRow(updated)
    if (!row) return json(409, { error: 'That application changed. Refresh and try again.' })
    // An applicant who is already linked on LINE hears the decision there.
    if (action === 'approve' || action === 'reject') {
      const line = lineSettings()
      await notifyApplicant(db, line ? realLineApi(line.token) : null, String(id), action)
    }
    return json(200, { photographer: await finish(row) })
  } catch (error) {
    const text = errorText(error)
    if (text.includes('23505') || text.toLowerCase().includes('duplicate key')) {
      const fields: Record<string, string> = {}
      if (text.includes('email') || !text.includes('phone')) {
        fields.email = 'Another photographer already uses this email.'
      }
      if (text.includes('phone') || !text.includes('email')) {
        fields.phone = 'Another photographer already uses this WhatsApp number.'
      }
      return json(409, { error: 'Those contact details are already in use.', fields })
    }
    return saveFailed('photographer profile', error)
  }
}

export const config: Config = {
  path: '/api/admin/photographers/:id',
  method: ['GET', 'PATCH'],
  rateLimit: {
    windowLimit: 30,
    windowSize: 60,
    aggregateBy: 'ip',
  },
}

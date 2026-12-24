import { currencyOptions, serviceOptions, specializationOptions } from './leadRules.ts'
import {
  availabilityOptions,
  choiceLabel,
  equipmentOptions,
  experienceOptions,
  israelCities,
} from './photographerChoices.ts'
import type { PhotographerRecord } from './photographerRecord.ts'

const FORM_NAME = 'photographer-application'
const labels = [...serviceOptions, ...specializationOptions]

export async function submitPhotographerForm(
  photographer: PhotographerRecord,
  origin: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const site = origin.trim().replace(/\/$/, '') || 'https://photography-invite.netlify.app'
  const specialties = photographer.specialties
    .map((value) => labels.find((option) => option.value === value)?.label ?? value)
    .join(', ')
  const params = new URLSearchParams({
    'form-name': FORM_NAME,
    'bot-field': '',
    subject: `New Tripframe photographer application: ${clip(photographer.name, 80)}`,
    name: clip(photographer.name, 80),
    email: clip(photographer.email, 120),
    phone: clip(photographer.phone, 40),
    'line-id': clip(photographer.lineId, 50),
    'utm-source': clip(photographer.utmSource, 100),
    location: clip(cityLine(photographer.location), 120),
    'working-areas': clip(areasLine(photographer.workingAreas), 800),
    specialties: clip(specialties, 200),
    'hourly-rate': clip(rateLine(photographer.hourlyRateCents, photographer.currency), 40),
    availability: clip(choiceLabel(photographer.availability, availabilityOptions), 300),
    experience: clip(choiceLabel(photographer.experience, experienceOptions), 300),
    equipment: clip(choiceLabel(photographer.equipment, equipmentOptions), 400),
    portfolio: clip(photographer.portfolioUrls.join('\n'), 1000),
  })

  try {
    const response = await fetch(`${site}/forms.html`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    })
    if (!response.ok) {
      return {
        ok: false,
        error: `Netlify Forms returned ${response.status}. Publish this deploy so the photographer-application form is detected, then try again.`,
      }
    }
    return { ok: true }
  } catch {
    return { ok: false, error: 'Netlify Forms could not be reached. Publish this deploy, then try again.' }
  }
}

function rateLine(cents: string, currency: string): string {
  const amount = Number(cents)
  if (!Number.isFinite(amount) || amount <= 0 || !currencyOptions.some((option) => option.value === currency)) {
    return 'Not provided'
  }
  return new Intl.NumberFormat('en', { style: 'currency', currency }).format(amount / 100)
}

function cityLine(value: string): string {
  return israelCities.find((city) => city === value) ?? value
}

function areasLine(value: string): string {
  return value
    .split(',')
    .map((part) => cityLine(part.trim()))
    .filter(Boolean)
    .join(', ')
}

function clip(value: string, max: number): string {
  const text = value.trim()
  return text.length <= max ? text : text.slice(0, max)
}

export type BookingNotice = {
  bookingId: string
  reference: string
  customerWhatsapp: string
  customerName: string
  phone: string
  email: string
  photographer: string
  photographerId: string
  region: string
  service: string
  hours: string
  startAt: string
  total: string
  meetingPoint: string
  notes: string
  /** Set for a follow-up about a booking that was already announced; it leads the email subject. */
  problem?: string
}

/** An urgent admin alert, sent through the same form so it reaches the same inbox. */
export async function submitAlertForm(
  title: string,
  detail: string,
  origin: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const site = origin.trim().replace(/\/$/, '') || 'https://photography-invite.netlify.app'
  const params = new URLSearchParams({ 'form-name': 'new-booking', 'bot-field': '', subject: title, notes: detail })

  try {
    const response = await fetch(`${site}/forms.html`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      // A hanging form post must not hold up dispatch.
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) return { ok: false, error: `Netlify Forms returned ${response.status}.` }
    return { ok: true }
  } catch {
    return { ok: false, error: 'Netlify Forms could not be reached.' }
  }
}

export async function submitBookingForm(
  booking: BookingNotice,
  origin: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const site = origin.trim().replace(/\/$/, '') || 'https://photography-invite.netlify.app'
  const params = new URLSearchParams({
    'form-name': 'new-booking',
    'bot-field': '',
    subject: `${booking.problem ? `${booking.problem}:` : 'New'} Tripframe booking ${booking.reference}: ${clip(booking.customerName, 80)}`,
    'booking-id': booking.bookingId,
    reference: booking.reference,
    'customer-whatsapp': booking.customerWhatsapp,
    name: booking.customerName,
    phone: booking.phone,
    email: booking.email,
    photographer: booking.photographer,
    'photographer-id': booking.photographerId,
    region: booking.region,
    service: booking.service,
    hours: booking.hours,
    'start-at': booking.startAt,
    total: booking.total,
    'meeting-point': booking.meetingPoint,
    notes: booking.notes,
  })

  try {
    const response = await fetch(`${site}/forms.html`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    })
    if (!response.ok) return { ok: false, error: `Netlify Forms returned ${response.status}.` }
    return { ok: true }
  } catch {
    return { ok: false, error: 'Netlify Forms could not be reached.' }
  }
}

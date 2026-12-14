/** Two applications are the same person when a phone number or a LINE ID matches. Names are not compared. */
export type ContactKeys = { phone: unknown; lineId: unknown }

const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙'

/** Digits only, with the Thai country code written as the local leading 0. */
export function phoneKey(value: unknown): string {
  if (typeof value !== 'string') return ''
  const digits = value.replace(/[๐-๙]/g, (digit) => String(THAI_DIGITS.indexOf(digit))).replace(/\D/g, '')
  return digits.replace(/^(?:00)?660?(?=\d{8,9}$)/, '0')
}

export function lineKey(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

export function isSameApplicant(a: ContactKeys, b: ContactKeys): boolean {
  const phone = phoneKey(a.phone)
  const lineId = lineKey(a.lineId)
  return (phone !== '' && phone === phoneKey(b.phone)) || (lineId !== '' && lineId === lineKey(b.lineId))
}

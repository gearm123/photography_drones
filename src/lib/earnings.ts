import type { PricingConfig } from './pricing.ts'

/** What a photographer earns for a finished job: first-hour pay plus each extra hour. */
export function jobPay(config: PricingConfig, service: string, hours: number): number {
  const tier = config.tiers.find((item) => item.id === service)
  return tier ? tier.payFirstHour + tier.payExtraHour * (hours - 1) : 0
}

/**
 * Pay for a customer no-show: the captured fee minus the platform's commission.
 * The commission is the same share the first hour keeps (1 - payFirstHour / firstHourPrice).
 */
export function noShowPay(config: PricingConfig, service: string, fee: number): number {
  const tier = config.tiers.find((item) => item.id === service)
  return tier ? Math.round((fee * tier.payFirstHour) / tier.firstHourPrice) : 0
}

/** The average of whole-star ratings, to one decimal, or null when there are none. */
export function averageRating(ratings: number[]): number | null {
  const valid = ratings.filter((value) => Number.isInteger(value) && value >= 1 && value <= 5)
  return valid.length === 0 ? null : Math.round((valid.reduce((sum, value) => sum + value, 0) / valid.length) * 10) / 10
}

export function isDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
}

export const payoutMethods = [
  { value: 'promptpay', label: 'PromptPay' },
  { value: 'truemoney', label: 'TrueMoney' },
  { value: 'bank', label: 'Bank transfer' },
] as const

export type PayoutMethod = (typeof payoutMethods)[number]['value']

export type PayoutDetails = { method: PayoutMethod; accountName: string; accountNumber: string; bankName: string }

export const payoutMethodLabel = (value: string): string => payoutMethods.find((item) => item.value === value)?.label ?? value

/** Checks admin input for a payout method. */
export function checkPayoutDetails(input: unknown): { ok: true; value: PayoutDetails } | { ok: false; error: string } {
  const body = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const method = payoutMethods.find((item) => item.value === body.method)?.value
  if (!method) return { ok: false, error: 'Choose PromptPay, TrueMoney or bank transfer.' }
  const clean = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().replace(/[<>]/g, '').slice(0, max) : '')
  const accountName = clean(body.accountName, 80)
  const accountNumber = clean(body.accountNumber, 40).replace(/[\s-]/g, '')
  const bankName = clean(body.bankName, 60)
  if (accountName.length < 2) return { ok: false, error: 'Enter the account holder name.' }
  if (!/^\d{8,20}$/.test(accountNumber)) return { ok: false, error: 'Enter the phone, ID or account number (8 to 20 digits).' }
  if (method === 'bank' && bankName.length < 2) return { ok: false, error: 'Enter the bank name.' }
  return { ok: true, value: { method, accountName, accountNumber, bankName: method === 'bank' ? bankName : '' } }
}

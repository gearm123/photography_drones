import type { PricingConfig } from './pricing.ts'

/** After a job, the customer has 48 hours to report a problem; the photographer's pay is held until then. */
export const REFUND_WINDOW_MS = 48 * 3_600_000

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

export type PayoutDetails = { method: PayoutMethod; accountName: string; accountNumber: string; bankName: string; /** Optional extra: the PromptPay mobile number. */ promptPay?: string }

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

/** Major Thai banks for the payout form, with their Bank of Thailand codes. */
export const thaiBankCodes: Record<string, string> = {
  'Bangkok Bank': '002', 'Kasikornbank (KBank)': '004', 'Krungthai Bank': '006', 'SCB (Siam Commercial Bank)': '014',
  'Bank of Ayudhya (Krungsri)': '025', 'TMBThanachart Bank (ttb)': '011', 'Government Savings Bank (GSB)': '030',
  'Bank for Agriculture and Agricultural Cooperatives (BAAC)': '034', 'CIMB Thai Bank': '022', 'Kiatnakin Phatra Bank (KKP)': '069',
  'United Overseas Bank (UOB) Thailand': '024', 'Land and Houses Bank (LH Bank)': '073', 'Government Housing Bank (GH Bank)': '033',
  'Islamic Bank of Thailand': '066', 'Industrial and Commercial Bank of China (Thai)': '070',
}
export const thaiBanks = Object.keys(thaiBankCodes)

/** Photographer-facing errors are English first, then Thai. */
const bi = (en: string, th: string) => `${en} / ${th}`

/**
 * The photographer's own form. A Thai bank account is required (Wise pays bank accounts); a PromptPay mobile number is an optional extra.
 */
export function checkPayoutForm(input: unknown): { ok: true; value: PayoutDetails } | { ok: false; error: string } {
  const body = (typeof input === 'object' && input !== null ? input : {}) as Record<string, unknown>
  const clean = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().replace(/[<>]/g, '').slice(0, max) : '')
  const accountName = clean(body.accountName, 80)
  if (accountName.length < 2) return { ok: false, error: bi('Enter the account holder name.', 'กรอกชื่อเจ้าของบัญชี') }
  const bankName = typeof body.bankName === 'string' ? body.bankName : ''
  if (!thaiBanks.includes(bankName)) return { ok: false, error: bi('Choose your bank from the list.', 'เลือกธนาคารของคุณจากรายการ') }
  const accountNumber = typeof body.accountNumber === 'string' ? body.accountNumber.replace(/[\s-]/g, '') : ''
  if (!/^\d{10,15}$/.test(accountNumber)) return { ok: false, error: bi('Enter the bank account number (10 to 15 digits).', 'กรอกเลขที่บัญชีธนาคาร (10-15 หลัก)') }
  const phone = typeof body.promptPay === 'string' ? body.promptPay.replace(/[\s-]/g, '').replace(/^\+?66/, '0') : ''
  if (phone && !/^0\d{9}$/.test(phone)) return { ok: false, error: bi('PromptPay: enter a 10-digit mobile number, or leave it empty.', 'พร้อมเพย์: กรอกเบอร์มือถือ 10 หลัก หรือเว้นว่างไว้') }
  return { ok: true, value: { method: 'bank', accountName, accountNumber, bankName, ...(phone ? { promptPay: phone } : null) } }
}

/** What the admin sees: the bank and the last 4 digits of the account. */
export function maskPayout(details: PayoutDetails): string {
  const tail = details.accountNumber.slice(-4)
  return details.method === 'bank' ? `${details.bankName} ••••${tail}` : `${payoutMethodLabel(details.method)} ••••••${tail}`
}

const csvCell = (value: string | number) => {
  const text = String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** One row per photographer, THB to a Thai bank account, for Wise's batch payments upload. */
export function wiseBatchCsv(items: { name: string; bankName: string; accountNumber: string; amount: number }[], reference: string): string {
  const header = ['name', 'recipientEmail', 'paymentReference', 'receiverType', 'amountCurrency', 'amount', 'sourceCurrency', 'targetCurrency', 'bankName', 'bankCode', 'accountNumber']
  const lines = items.map((item) =>
    [item.name, '', reference, 'PERSON', 'target', item.amount, 'THB', 'THB', item.bankName, thaiBankCodes[item.bankName] ?? '', item.accountNumber].map(csvCell).join(','),
  )
  return `${[header.join(','), ...lines].join('\r\n')}\r\n`
}

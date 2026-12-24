import { customerBookingUrl } from '../../src/lib/bookingLink.ts'
import { bestEffortPhone } from '../../src/lib/leadRules.ts'
import type { PaymentProvider } from './paymentProvider.ts'

const HOSTS = { sandbox: 'https://api-m.sandbox.paypal.com', live: 'https://api-m.paypal.com' } as const
const DONE_URL = 'https://photography-invite.netlify.app/pay/done'

type Settings = { env: keyof typeof HOSTS; clientId: string; secret: string; webhookId: string }

export function paypalSettings(): Settings | null {
  const env = process.env.PAYPAL_ENV?.trim()
  const clientId = process.env.PAYPAL_CLIENT_ID?.trim()
  const secret = process.env.PAYPAL_CLIENT_SECRET?.trim()
  const webhookId = process.env.PAYPAL_WEBHOOK_ID?.trim() ?? ''
  if ((env !== 'sandbox' && env !== 'live') || !clientId || !secret) return null
  return { env, clientId, secret, webhookId }
}

// Kept for as long as this function instance lives, or until the token is about to expire.
let cached: { key: string; token: string; expiresAt: number } | null = null

async function accessToken(s: Settings): Promise<string> {
  const key = `${s.env}:${s.clientId}`
  if (cached?.key === key && Date.now() < cached.expiresAt - 60_000) return cached.token
  const response = await fetch(`${HOSTS[s.env]}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      authorization: `Basic ${Buffer.from(`${s.clientId}:${s.secret}`).toString('base64')}`,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(8000),
  })
  const body = (await response.json().catch(() => ({}))) as { access_token?: unknown; expires_in?: unknown }
  if (!response.ok || typeof body.access_token !== 'string') throw new Error(`PayPal login returned ${response.status}.`)
  cached = { key, token: body.access_token, expiresAt: Date.now() + Number(body.expires_in || 0) * 1000 }
  return body.access_token
}

// Errors name the request and PayPal's error name only, never a request or response body.
async function call(s: Settings, path: string, body: unknown, requestId?: string) {
  const response = await fetch(`${HOSTS[s.env]}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${await accessToken(s)}`,
      'content-type': 'application/json',
      ...(requestId ? { 'paypal-request-id': requestId } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  })
  const result = (await response.json().catch(() => ({}))) as Record<string, unknown>
  return { ok: response.ok, status: response.status, result }
}

/** A refused request. `issues` are PayPal's details[].issue codes, which hold no customer data. */
export class PaypalError extends Error {
  status: number
  issues: string[]
  constructor(message: string, status: number, issues: string[]) {
    super(message)
    this.status = status
    this.issues = issues
  }
}

function failure(what: string, status: number, result: Record<string, unknown>) {
  const name = typeof result.name === 'string' ? ` (${result.name})` : ''
  const details = Array.isArray(result.details) ? (result.details as { issue?: unknown }[]) : []
  const issues = details.map((item) => String(item.issue)).filter((issue) => /^[A-Z0-9_]+$/.test(issue))
  return new PaypalError(`PayPal ${what} returned ${status}${name}${issues.length ? ` ${issues.join(', ')}` : ''}.`, status, issues)
}

/** International dialling codes, longest first where one is a prefix of another. Used to split a number into code and national part. */
const DIAL_CODES = ['972', '66', '65', '60', '62', '63', '84', '81', '82', '86', '91', '61', '64', '44', '49', '33', '34', '39', '31', '32', '41', '43', '46', '47', '45', '48', '30', '351', '353', '358', '380', '90', '971', '966', '7', '1']

export type Payer = { name?: string; phone?: string; email?: string }

/** The PayPal `payer` object prefilled from the booking. Empty or unusable fields are left out; null when nothing is left. */
export function paypalPayer(input: Payer): Record<string, unknown> | null {
  const payer: Record<string, unknown> = {}
  const given = input.name?.trim().split(/\s+/)[0] ?? ''
  if (given) payer.name = { given_name: given.slice(0, 140) }
  if (input.email?.trim()) payer.email_address = input.email.trim()
  const e164 = bestEffortPhone(input.phone ?? '')
  const code = e164 ? DIAL_CODES.find((item) => e164.startsWith(`+${item}`)) : undefined
  const national = e164 && code ? e164.slice(code.length + 1) : ''
  if (/^\d{4,14}$/.test(national)) payer.phone = { phone_type: 'MOBILE', phone_number: { national_number: national } }
  return Object.keys(payer).length > 0 ? payer : null
}

/** A BCP-47 language-region tag such as "th-TH", normalised to "th-TH"; anything else is "en-US". */
export function paypalLocale(value: unknown): string {
  const match = typeof value === 'string' ? /^([a-z]{2})[-_]([a-z]{2})$/i.exec(value.trim()) : null
  return match ? `${match[1]!.toLowerCase()}-${match[2]!.toUpperCase()}` : 'en-US'
}

const DIAL_COUNTRIES: Record<string, string> = {
  '972': 'IL', '66': 'TH', '65': 'SG', '60': 'MY', '62': 'ID', '63': 'PH', '84': 'VN', '81': 'JP', '82': 'KR', '86': 'CN', '91': 'IN', '61': 'AU', '64': 'NZ',
  '44': 'GB', '49': 'DE', '33': 'FR', '34': 'ES', '39': 'IT', '31': 'NL', '32': 'BE', '41': 'CH', '43': 'AT', '46': 'SE', '47': 'NO', '45': 'DK', '48': 'PL',
  '30': 'GR', '351': 'PT', '353': 'IE', '358': 'FI', '380': 'UA', '90': 'TR', '971': 'AE', '966': 'SA', '7': 'RU', '1': 'US',
}

/** The browser's language with the country of the phone's dialling code, so checkout opens where the customer's number is from. */
export function paypalOrderLocale(browserLocale: unknown, phone?: string): string {
  const e164 = bestEffortPhone(phone ?? '')
  const code = e164 ? DIAL_CODES.find((item) => e164.startsWith(`+${item}`)) : undefined
  let country = code ? DIAL_COUNTRIES[code] : undefined
  if (!country) return paypalLocale(browserLocale)
  const tag = typeof browserLocale === 'string' ? browserLocale.trim() : ''
  const language = /^([a-z]{2})(?:[-_]|$)/i.exec(tag)?.[1]?.toLowerCase() ?? 'en'
  // +1 is shared: keep a Canadian or US browser's own country.
  if (code === '1' && /[-_]CA$/i.test(tag)) country = 'CA'
  return `${language}-${country}`
}

const isLocaleRejection = (result: Record<string, unknown>) =>
  Array.isArray(result.details) && (result.details as { field?: unknown; issue?: unknown; description?: unknown }[]).some((item) => /locale/i.test(`${item.field} ${item.issue} ${item.description}`))

export async function createPaypalOrder(
  s: Settings,
  booking: { reference: string; totalAmount: number; currency: string; payer?: Payer; locale?: string; replaces?: string },
  returnUrl = DONE_URL,
): Promise<{ orderId: string; approveUrl: string }> {
  const payer = paypalPayer(booking.payer ?? {})
  let locale = paypalOrderLocale(booking.locale, booking.payer?.phone)
  let withPayer = true
  let fellBack = false
  const send = () => call(
    s,
    '/v2/checkout/orders',
    {
      intent: 'AUTHORIZE',
      ...(withPayer && payer ? { payer } : {}),
      purchase_units: [
        {
          reference_id: booking.reference,
          invoice_id: booking.reference,
          description: `Tripframe photo session ${booking.reference}`,
          amount: { currency_code: booking.currency, value: `${booking.totalAmount}.00` },
        },
      ],
      payment_source: {
        paypal: {
          experience_context: {
            brand_name: 'Tripframe',
            landing_page: 'GUEST_CHECKOUT',
            locale,
            shipping_preference: 'NO_SHIPPING',
            user_action: 'PAY_NOW',
            return_url: returnUrl,
            cancel_url: returnUrl,
          },
        },
      },
    },
    // A replacement order needs its own request id, or PayPal answers with the refused order again.
    `tripframe-order-${booking.reference}${booking.replaces ? `-after-${booking.replaces}` : ''}${withPayer ? '' : '-nopayer'}${fellBack ? '-enus' : ''}`,
  )
  let { ok, status, result } = await send()
  // A rejected locale or prefill must not lose the booking: log it and try once with en-US, and once without the payer.
  while (!ok && status >= 400 && status < 500) {
    if (!fellBack && locale !== 'en-US' && isLocaleRejection(result)) {
      console.error(`${failure('create order', status, result).message} Retrying with en-US.`)
      locale = 'en-US'
      fellBack = true
    } else if (withPayer && payer) {
      console.error(`${failure('create order', status, result).message} Retrying without the payer.`)
      withPayer = false
    } else break
    ;({ ok, status, result } = await send())
  }
  if (!ok) throw failure('create order', status, result)
  const links = Array.isArray(result.links) ? (result.links as { rel?: string; href?: string }[]) : []
  const link = links.find((item) => item.rel === 'payer-action') ?? links.find((item) => item.rel === 'approve')
  if (typeof result.id !== 'string' || !link?.href) throw new Error('PayPal create order returned no approval link.')
  return { orderId: result.id, approveUrl: link.href }
}

/** Web bookings come back to the customer's booking page; app bookings use the plain done page. */
export function paypalReturnUrl(booking: Record<string, unknown>): string | undefined {
  const site = process.env.BOOKING_SITE_URL?.trim()
  return booking.source === 'web' && site ? customerBookingUrl({ id: booking.id, customer_token: booking.customer_token }, site) : undefined
}

const money = (amount: number, currency: string) => ({ currency_code: currency, value: `${amount}.00` })

/** Holds the approved order's money. A retry with the same order returns the same authorization. */
export async function authorizePaypalOrder(s: Settings, orderId: string): Promise<string> {
  const { ok, status, result } = await call(s, `/v2/checkout/orders/${encodeURIComponent(orderId)}/authorize`, {}, `tripframe-authorize-${orderId}`)
  if (!ok) throw failure('authorize', status, result)
  const units = Array.isArray(result.purchase_units) ? (result.purchase_units as { payments?: { authorizations?: { id?: unknown }[] } }[]) : []
  const id = units[0]?.payments?.authorizations?.[0]?.id
  if (typeof id !== 'string') throw new Error('PayPal authorize returned no authorization.')
  return id
}

/** Captures part or all of an authorization. final_capture releases whatever is left. Returns the capture id. */
export async function capturePaypalAuthorization(s: Settings, authorizationId: string, amount: number, currency: string): Promise<string> {
  const { ok, status, result } = await call(
    s,
    `/v2/payments/authorizations/${encodeURIComponent(authorizationId)}/capture`,
    { amount: money(amount, currency), final_capture: true },
    `tripframe-capture-${authorizationId}-${amount}`,
  )
  if (!ok) throw failure('capture', status, result)
  if (typeof result.id !== 'string') throw new Error('PayPal capture returned no capture id.')
  return result.id
}

/** Returns the new authorization id. PayPal allows this only after the 3 day honor period. */
export async function reauthorizePaypal(s: Settings, authorizationId: string, amount: number, currency: string): Promise<string> {
  const { ok, status, result } = await call(
    s,
    `/v2/payments/authorizations/${encodeURIComponent(authorizationId)}/reauthorize`,
    { amount: money(amount, currency) },
    `tripframe-reauth-${authorizationId}`,
  )
  if (!ok) throw failure('reauthorize', status, result)
  return typeof result.id === 'string' ? result.id : authorizationId
}

/** An authorization that is already voided counts as voided. */
export async function voidPaypalAuthorization(s: Settings, authorizationId: string): Promise<void> {
  const { ok, status, result } = await call(s, `/v2/payments/authorizations/${encodeURIComponent(authorizationId)}/void`, {}, `tripframe-void-${authorizationId}`)
  if (ok) return
  const details = Array.isArray(result.details) ? (result.details as { issue?: string }[]) : []
  if (details.some((item) => item.issue === 'AUTHORIZATION_ALREADY_VOIDED')) return
  throw failure('void', status, result)
}

export async function refundPaypalCapture(s: Settings, captureId: string, amount: number, currency: string): Promise<void> {
  const { ok, status, result } = await call(
    s,
    `/v2/payments/captures/${encodeURIComponent(captureId)}/refund`,
    { amount: money(amount, currency) },
    `tripframe-refund-${captureId}-${amount}`,
  )
  if (!ok) throw failure('refund', status, result)
}

export async function verifyPaypalWebhook(s: Settings, headers: Headers, event: unknown): Promise<boolean> {
  if (!s.webhookId) return false
  const { ok, result } = await call(s, '/v1/notifications/verify-webhook-signature', {
    auth_algo: headers.get('paypal-auth-algo'),
    cert_url: headers.get('paypal-cert-url'),
    transmission_id: headers.get('paypal-transmission-id'),
    transmission_sig: headers.get('paypal-transmission-sig'),
    transmission_time: headers.get('paypal-transmission-time'),
    webhook_id: s.webhookId,
    webhook_event: event,
  })
  return ok && result.verification_status === 'SUCCESS'
}

/** The order is created with the booking; the customer approves it, then the webhook authorizes it. */
export const paypalProvider: PaymentProvider = {
  name: 'paypal',
  initialStatus: 'payment_pending',
  async createPayment(booking) {
    const settings = paypalSettings()
    if (!settings || !booking.reference) throw new Error('PayPal is not configured.')
    const order = await createPaypalOrder(settings, { reference: booking.reference, totalAmount: booking.totalAmount, currency: booking.currency, payer: booking.payer, locale: booking.locale }, booking.returnUrl)
    return { paymentId: order.orderId, checkoutUrl: order.approveUrl }
  },
  async capture() {},
  async cancel() {},
}

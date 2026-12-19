import { customerBookingUrl } from '../../src/lib/bookingLink.ts'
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

function failure(what: string, status: number, result: Record<string, unknown>) {
  const name = typeof result.name === 'string' ? ` (${result.name})` : ''
  return new Error(`PayPal ${what} returned ${status}${name}.`)
}

export async function createPaypalOrder(
  s: Settings,
  booking: { reference: string; totalAmount: number; currency: string },
  returnUrl = DONE_URL,
): Promise<{ orderId: string; approveUrl: string }> {
  const { ok, status, result } = await call(
    s,
    '/v2/checkout/orders',
    {
      intent: 'AUTHORIZE',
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
            shipping_preference: 'NO_SHIPPING',
            user_action: 'PAY_NOW',
            return_url: returnUrl,
            cancel_url: returnUrl,
          },
        },
      },
    },
    `tripframe-order-${booking.reference}`,
  )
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
    const order = await createPaypalOrder(settings, { reference: booking.reference, totalAmount: booking.totalAmount, currency: booking.currency }, booking.returnUrl)
    return { paymentId: order.orderId, checkoutUrl: order.approveUrl }
  },
  async capture() {},
  async cancel() {},
}

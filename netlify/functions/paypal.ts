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
      intent: 'CAPTURE',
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

/** Treats an order that was already captured as success, so retried webhooks stay harmless. */
export async function capturePaypalOrder(s: Settings, orderId: string): Promise<void> {
  const { ok, status, result } = await call(s, `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {}, `tripframe-capture-${orderId}`)
  if (ok) return
  const details = Array.isArray(result.details) ? (result.details as { issue?: string }[]) : []
  if (details.some((item) => item.issue === 'ORDER_ALREADY_CAPTURED')) return
  throw failure('capture', status, result)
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

/** Orders are created by the admin "Photographer confirmed" action, so this provider only needs to close bookings. */
export const paypalProvider: PaymentProvider = {
  name: 'paypal',
  initialStatus: 'payment_pending',
  async createPayment() {
    return { paymentId: null, checkoutUrl: null }
  },
  async capture() {},
  async cancel() {},
}

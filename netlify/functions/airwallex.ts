import { randomUUID } from 'node:crypto'
import type { PaymentProvider } from './paymentProvider.ts'

const HOSTS = { demo: 'https://api-demo.airwallex.com', prod: 'https://api.airwallex.com' } as const

export type AirwallexEnv = keyof typeof HOSTS

type Config = { env: AirwallexEnv; clientId: string; apiKey: string }

function config(): Config | null {
  const env = process.env.AIRWALLEX_ENV?.trim()
  const clientId = process.env.AIRWALLEX_CLIENT_ID?.trim()
  const apiKey = process.env.AIRWALLEX_API_KEY?.trim()
  if ((env !== 'demo' && env !== 'prod') || !clientId || !apiKey) return null
  return { env, clientId, apiKey }
}

// Kept for as long as this function instance lives, or until the token is about to expire.
let cached: { key: string; token: string; expiresAt: number } | null = null

async function accessToken({ env, clientId, apiKey }: Config): Promise<string> {
  const key = `${env}:${clientId}`
  if (cached?.key === key && Date.now() < cached.expiresAt - 60_000) return cached.token

  const response = await fetch(`${HOSTS[env]}/api/v1/authentication/login`, {
    method: 'POST',
    headers: { 'x-client-id': clientId, 'x-api-key': apiKey },
    signal: AbortSignal.timeout(8000),
  })
  const body = (await response.json().catch(() => ({}))) as { token?: unknown; expires_at?: unknown }
  if (!response.ok || typeof body.token !== 'string') throw new Error(`Airwallex login returned ${response.status}.`)
  // expires_at looks like 2026-01-01T00:00:00+0000. If it cannot be read, do not reuse the token.
  const expiresAt = Date.parse(String(body.expires_at).replace(/([+-]\d\d)(\d\d)$/, '$1:$2'))
  cached = { key, token: body.token, expiresAt: Number.isFinite(expiresAt) ? expiresAt : 0 }
  return body.token
}

// Errors name the request and Airwallex's error code only, never a request or response body.
async function call(settings: Config, path: string, body?: Record<string, unknown>) {
  const response = await fetch(`${HOSTS[settings.env]}/api/v1/pa/payment_intents/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${await accessToken(settings)}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  })
  const result = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (!response.ok) {
    const code = typeof result.code === 'string' ? ` (${result.code})` : ''
    throw new Error(`Airwallex ${path.split('/').at(-1)} returned ${response.status}${code}.`)
  }
  return result
}

/** The provider, or null when its environment variables are missing. */
export function airwallexProvider(): PaymentProvider | null {
  const settings = config()
  if (!settings) return null
  return {
    name: 'airwallex',
    initialStatus: 'awaiting_payment',
    async createPayment(booking) {
      const intent = await call(settings, 'create', {
        request_id: randomUUID(),
        // Airwallex takes major units (2000 THB is 2000), as stored on the booking.
        amount: booking.totalAmount,
        currency: booking.currency,
        merchant_order_id: booking.id,
      })
      if (typeof intent.id !== 'string') throw new Error('Airwallex create returned no intent id.')
      return { paymentId: intent.id, checkoutUrl: `/pay/${booking.id}?token=${booking.customerToken}` }
    },
    async capture(booking) {
      if (!booking.paymentId) throw new Error('This booking has no payment to capture.')
      await call(settings, `${encodeURIComponent(booking.paymentId)}/capture`, {
        request_id: randomUUID(),
        amount: booking.totalAmount,
      })
    },
    async cancel(booking) {
      // A booking whose payment was never created has nothing to release.
      if (!booking.paymentId) return
      await call(settings, `${encodeURIComponent(booking.paymentId)}/cancel`, { request_id: randomUUID() })
    },
  }
}

/** What the payment page needs to open Airwallex's hosted page for one intent. */
export async function airwallexCheckout(paymentId: string) {
  const settings = config()
  if (!settings) return null
  const intent = await call(settings, encodeURIComponent(paymentId))
  if (typeof intent.client_secret !== 'string') throw new Error('Airwallex retrieve returned no client secret.')
  return { env: settings.env, intentId: paymentId, clientSecret: intent.client_secret }
}

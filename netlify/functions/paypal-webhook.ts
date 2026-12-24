import type { Config } from '@netlify/functions'
import { database } from './leadHttp.ts'
import { paypalWebhook } from './paypalWebhookApi.ts'

export default function handler(req: Request): Promise<Response> {
  const origin = process.env.DEPLOY_PRIME_URL || process.env.URL || 'https://photography-invite.netlify.app'
  return paypalWebhook(req, database(), origin)
}

export const config: Config = {
  path: '/api/paypal-webhook',
  method: 'POST',
}

import type { Config } from '@netlify/functions'
import { airwallexWebhook } from './airwallexWebhookApi.ts'
import { database } from './leadHttp.ts'

export default function handler(req: Request): Promise<Response> {
  const origin = process.env.DEPLOY_PRIME_URL || process.env.URL || 'https://photography-invite.netlify.app'
  return airwallexWebhook(req, database(), origin)
}

export const config: Config = {
  path: '/api/airwallex-webhook',
  method: 'POST',
}

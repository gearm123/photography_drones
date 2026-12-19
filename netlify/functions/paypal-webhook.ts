import type { Config } from '@netlify/functions'
import { database } from './leadHttp.ts'
import { paypalWebhook } from './paypalWebhookApi.ts'

export default function handler(req: Request): Promise<Response> {
  return paypalWebhook(req, database())
}

export const config: Config = {
  path: '/api/paypal-webhook',
  method: 'POST',
}

import type { Config } from '@netlify/functions'
import { createHmac } from 'node:crypto'
import { sessionIsValid } from './adminSession.ts'
import { json } from './leadHttp.ts'

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url')
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET') return json(405, { error: 'Method not allowed.' })
  if (!sessionIsValid(req)) return json(401, { error: 'Sign in required.' })

  const companyId = process.env.BOT_COMPANY_ID
  const email = process.env.BOT_ADMIN_EMAIL
  const secret = process.env.BOT_EMBED_SECRET
  if (!companyId || !email || !secret) {
    return json(503, {
      error: 'The assistant is not configured. Set BOT_COMPANY_ID, BOT_ADMIN_EMAIL and BOT_EMBED_SECRET.',
    })
  }

  const body = b64url(
    JSON.stringify({ company_id: companyId, email, exp: Math.floor(Date.now() / 1000) + 600 }),
  )
  const signature = b64url(createHmac('sha256', secret).update(body).digest())
  return json(200, { token: `${body}.${signature}` })
}

export const config: Config = {
  path: '/api/admin/assistant-token',
  method: 'GET',
}

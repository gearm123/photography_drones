import type { Config } from '@netlify/functions'
import { lineSettings, realLineApi } from './line.ts'
import { handleLineWebhook } from './lineBot.ts'
import { configuredDeps, sqlLineStore } from './lineStore.ts'
import { database } from './leadHttp.ts'

export default async function handler(req: Request): Promise<Response> {
  const line = lineSettings()
  if (!line) return new Response('LINE is not configured', { status: 503 })
  const db = database()
  const site = process.env.URL || 'https://photography-invite.netlify.app'
  return handleLineWebhook(req, {
    secret: line.secret,
    line: realLineApi(line.token),
    store: sqlLineStore(db),
    deps: configuredDeps(db),
    signupUrl: process.env.PHOTOGRAPHER_SIGNUP_URL?.trim() || site,
  })
}

export const config: Config = { path: '/api/line-webhook', method: ['POST'] }

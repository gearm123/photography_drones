import { createHmac, timingSafeEqual } from 'node:crypto'

export type LineMessage = Record<string, unknown>

/** The two LINE calls the bot needs. Replies use a free reply token; pushes count against the monthly quota. */
export type LineApi = {
  push(to: string, messages: LineMessage[]): Promise<void>
  reply(replyToken: string, messages: LineMessage[]): Promise<void>
  /** The display name of a LINE user, or null when it cannot be read. */
  profile?(userId: string): Promise<string | null>
}

export function lineSettings(): { secret: string; token: string } | null {
  const secret = process.env.LINE_CHANNEL_SECRET?.trim()
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN?.trim()
  return secret && token ? { secret, token } : null
}

/** LINE signs the raw body with the channel secret (HMAC-SHA256, base64). */
export function lineSignatureIsValid(secret: string, rawBody: string, signature: string | null): boolean {
  if (!signature) return false
  const expected = Buffer.from(createHmac('sha256', secret).update(rawBody).digest('base64'))
  const sent = Buffer.from(signature)
  return expected.length === sent.length && timingSafeEqual(expected, sent)
}

export function realLineApi(token: string): LineApi {
  const send = async (path: string, body: unknown) => {
    const response = await fetch(`https://api.line.me/v2/bot/message/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    })
    // Errors name the call and status only, never the message.
    if (!response.ok) throw new Error(`LINE ${path} returned ${response.status}.`)
  }
  return {
    push: (to, messages) => send('push', { to, messages: messages.slice(0, 5) }),
    reply: (replyToken, messages) => send('reply', { replyToken, messages: messages.slice(0, 5) }),
    async profile(userId) {
      const response = await fetch(`https://api.line.me/v2/bot/profile/${encodeURIComponent(userId)}`, {
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) return null
      const body = (await response.json().catch(() => null)) as { displayName?: unknown } | null
      return typeof body?.displayName === 'string' ? body.displayName : null
    },
  }
}

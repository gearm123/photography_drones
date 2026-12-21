import type { Config } from '@netlify/functions'
import { blobPhotoStore, leadKey, MAX_SAMPLES } from './applicationPhotos.ts'
import { sessionIsValid } from './adminSession.ts'

/** A sample photo of a LINE application, for the admin only. */
export default async function handler(req: Request): Promise<Response> {
  if (!sessionIsValid(req)) return Response.json({ error: 'Sign in required.' }, { status: 401 })
  const parts = new URL(req.url).pathname.split('/').filter(Boolean)
  const id = parts.at(-2) ?? ''
  const n = Number(parts.at(-1))
  if (!/^\d{1,18}$/.test(id) || !Number.isInteger(n) || n < 0 || n >= MAX_SAMPLES) return Response.json({ error: 'Photo not found.' }, { status: 404 })
  try {
    const found = await blobPhotoStore().get(leadKey(id, n))
    if (!found) return Response.json({ error: 'Photo not found.' }, { status: 404 })
    return new Response(found.bytes, { headers: { 'content-type': found.type, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' } })
  } catch (error) {
    console.error(`application photo read failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return Response.json({ error: 'Photo unavailable.' }, { status: 503 })
  }
}

export const config: Config = {
  path: '/api/admin/application-photo/:id/:n',
  method: 'GET',
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: 'ip' },
}

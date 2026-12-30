import type { Config } from '@netlify/functions'
import { getStore } from '@netlify/blobs'
import { PHOTO_STORE } from '../../src/lib/photographerPhoto.ts'
import { database } from './leadHttp.ts'
import { cachedRead } from './openWork.ts'

const notFound = () => Response.json({ error: 'Photo not found.' }, { status: 404, headers: { 'cache-control': 'no-store' } })

export default async function handler(req: Request): Promise<Response> {
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-1) ?? ''
  if (!/^\d{1,18}$/.test(id)) return notFound()
  try {
    const published = await cachedRead(`photo:${id}`, async () => {
      const rows = await database().sql<Record<string, unknown>>`
        SELECT 1 FROM photographer_profiles WHERE photographer_id = ${Number(id)} AND active = true LIMIT 1
      `
      return { value: Array.isArray(rows) && rows.length > 0, keep: true }
    })
    if (!published) return notFound()
    const found = await getStore(PHOTO_STORE).getWithMetadata(id, { type: 'arrayBuffer' })
    if (!found) return notFound()
    const type = typeof found.metadata.contentType === 'string' ? found.metadata.contentType : 'image/jpeg'
    return new Response(found.data, {
      headers: {
        'content-type': type,
        'cache-control': 'public, max-age=31536000, immutable',
        'access-control-allow-origin': '*',
        'x-content-type-options': 'nosniff',
      },
    })
  } catch (error) {
    console.error(`photographer photo read failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return Response.json({ error: 'Photo unavailable.' }, { status: 503, headers: { 'cache-control': 'no-store' } })
  }
}

export const config: Config = {
  path: '/api/photographer-photo/:id',
  method: 'GET',
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: 'ip' },
}

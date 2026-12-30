import type { Config } from '@netlify/functions'
import { getStore } from '@netlify/blobs'
import { MAX_PHOTO_BYTES, PHOTO_STORE, sniffImageType } from '../../src/lib/photographerPhoto.ts'
import { agentKeyIsValid, sessionIsValid } from './adminSession.ts'
import { database, json, saveFailed } from './leadHttp.ts'
import { thenMarkWork } from './openWork.ts'

export default function handler(req: Request): Promise<Response> {
  return req.method === 'GET' ? route(req) : thenMarkWork(() => route(req))
}

async function route(req: Request): Promise<Response> {
  if (!(sessionIsValid(req) || agentKeyIsValid(req))) return json(401, { error: 'Sign in required.' })
  const id = new URL(req.url).pathname.split('/').filter(Boolean).at(-2) ?? ''
  if (!/^\d{1,18}$/.test(id) || Number(id) <= 0) return json(404, { error: 'Photographer not found.' })

  try {
    const store = getStore(PHOTO_STORE)
    if (req.method === 'GET') {
      const found = await store.getWithMetadata(id, { type: 'arrayBuffer' })
      if (!found) return json(404, { error: 'No photo.' })
      const type = typeof found.metadata.contentType === 'string' ? found.metadata.contentType : 'image/jpeg'
      return new Response(found.data, { headers: { 'content-type': type, 'cache-control': 'private, no-store' } })
    }

    const db = database()
    const exists = await db.sql<Record<string, unknown>>`SELECT 1 FROM photographer_leads WHERE id = ${Number(id)} LIMIT 1`
    if (!Array.isArray(exists) || exists.length === 0) return json(404, { error: 'Photographer not found.' })

    if (req.method === 'DELETE') {
      await store.delete(id)
      await db.sql`DELETE FROM photographer_photos WHERE photographer_id = ${Number(id)}`
      return json(200, { photoUrl: null })
    }

    const bytes = new Uint8Array(await req.arrayBuffer())
    if (bytes.length === 0) return json(400, { error: 'Choose a photo to upload.' })
    if (bytes.length > MAX_PHOTO_BYTES) return json(413, { error: 'The photo must be 3 MB or smaller.' })
    const type = sniffImageType(bytes)
    if (!type) return json(415, { error: 'Upload a JPG, PNG, or WebP photo.' })

    await store.set(id, bytes.buffer as ArrayBuffer, { metadata: { contentType: type } })
    const version = Date.now()
    await db.sql`
      INSERT INTO photographer_photos (photographer_id, version, content_type)
      VALUES (${Number(id)}, ${version}, ${type})
      ON CONFLICT (photographer_id) DO UPDATE SET version = EXCLUDED.version, content_type = EXCLUDED.content_type
    `
    return json(200, { version })
  } catch (error) {
    return saveFailed('photographer photo', error)
  }
}

export const config: Config = {
  path: '/api/admin/photographers/:id/photo',
  method: ['GET', 'PUT', 'DELETE'],
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: 'ip' },
}

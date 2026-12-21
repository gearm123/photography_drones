// Sample photos for an application made through LINE. They wait under the form token until the application exists, then move to the new photographer.
import { getStore } from '@netlify/blobs'
import { sniffImageType } from '../../src/lib/photographerPhoto.ts'
import type { QueryDatabase } from '../../src/lib/publicPhotographerApi.ts'
import { json } from './leadHttp.ts'

export const MAX_SAMPLES = 3
export const MAX_SAMPLE_BYTES = 1_500_000

export type PhotoStore = {
  put(key: string, bytes: ArrayBuffer, type: string): Promise<void>
  get(key: string): Promise<{ bytes: ArrayBuffer; type: string } | null>
  delete(key: string): Promise<void>
}

export const blobPhotoStore = (): PhotoStore => {
  const store = getStore('application-photos')
  return {
    async put(key, bytes, type) {
      await store.set(key, bytes, { metadata: { contentType: type } })
    },
    async get(key) {
      const found = await store.getWithMetadata(key, { type: 'arrayBuffer' })
      return found ? { bytes: found.data, type: typeof found.metadata.contentType === 'string' ? found.metadata.contentType : 'image/jpeg' } : null
    },
    async delete(key) {
      await store.delete(key)
    },
  }
}

export const pendingKey = (token: string, n: number) => `pending/${token}/${n}`
export const leadKey = (leadId: string, n: number) => `lead/${leadId}/${n}`

/** POST ?token=&n=0..2 with the raw image: keeps a sample photo while the applicant fills in the form. */
export async function uploadSamplePhoto(req: Request, db: QueryDatabase, photos: PhotoStore): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' })
  const url = new URL(req.url)
  const token = url.searchParams.get('token') ?? ''
  const n = Number(url.searchParams.get('n'))
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token) || !Number.isInteger(n) || n < 0 || n >= MAX_SAMPLES) return json(400, { error: 'Bad request. / คำขอไม่ถูกต้อง' })
  const bytes = await req.arrayBuffer()
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SAMPLE_BYTES) return json(413, { error: 'The photo is too large. / รูปใหญ่เกินไป' })
  const type = sniffImageType(new Uint8Array(bytes))
  if (!type) return json(415, { error: 'Send a JPEG, PNG or WebP photo. / กรุณาส่งรูป JPEG, PNG หรือ WebP' })
  try {
    const found = await db.sql`SELECT 1 FROM line_onboarding_tokens WHERE token = ${token} AND used_at IS NULL AND expires_at > now()`
    if (!Array.isArray(found) || found.length === 0) return json(410, { error: 'This link has expired or was already used. / ลิงก์นี้หมดอายุหรือถูกใช้แล้ว' })
    await photos.put(pendingKey(token, n), bytes, type)
    return json(200, { ok: true })
  } catch (error) {
    console.error(`sample photo failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return json(503, { error: 'We could not save the photo. / บันทึกรูปไม่สำเร็จ' })
  }
}

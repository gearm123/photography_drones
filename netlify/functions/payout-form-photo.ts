import type { Config } from '@netlify/functions'
import { blobPhotoStore, uploadSamplePhoto } from './applicationPhotos.ts'
import { database, json } from './leadHttp.ts'

export default async function handler(req: Request): Promise<Response> {
  try {
    return await uploadSamplePhoto(req, database(), blobPhotoStore())
  } catch (error) {
    console.error(`sample photo failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return json(500, { error: 'Something went wrong. Please try again. / เกิดข้อผิดพลาด กรุณาลองอีกครั้ง' })
  }
}

export const config: Config = {
  path: '/api/payout-form/photo',
  method: 'POST',
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: 'ip' },
}

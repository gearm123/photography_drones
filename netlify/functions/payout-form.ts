import type { Config } from '@netlify/functions'
import { lineSettings, realLineApi } from './line.ts'
import { database, json } from './leadHttp.ts'
import { blobPhotoStore } from './applicationPhotos.ts'
import { autoLink, createApplication, phoneKnown } from './lineOnboarding.ts'
import { payoutFormApi } from './payoutOnboarding.ts'

export default async function handler(req: Request): Promise<Response> {
  const line = lineSettings()
  try {
    const db = database()
    const api = line ? realLineApi(line.token) : null
    return await payoutFormApi(req, { db, line: api, autoLink: (userId, phone) => autoLink(db, api, userId, phone), phoneKnown: (phone) => phoneKnown(db, phone), apply: async (userId, phone, name, application, token) => {
        await createApplication(db, api, blobPhotoStore(), token, userId, phone, name, application)
      },
    })
  } catch (error) {
    console.error(`payout form failed: ${error instanceof Error ? error.message : 'unknown error'}`)
    return json(500, { error: 'Something went wrong. Please try again. / เกิดข้อผิดพลาด กรุณาลองอีกครั้ง' })
  }
}

export const config: Config = {
  path: '/api/payout-form',
  method: ['GET', 'POST'],
  rateLimit: { windowLimit: 30, windowSize: 60, aggregateBy: 'ip' },
}

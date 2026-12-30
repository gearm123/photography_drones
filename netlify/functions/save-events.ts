import type { Config } from '@netlify/functions'
import { saveQueuedEvents } from './eventQueue.ts'
import { database } from './leadHttp.ts'

export default function handler(): Promise<void> {
  return saveQueuedEvents(database)
}

export const config: Config = { schedule: '0 */6 * * *' }

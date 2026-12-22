import type { Config } from '@netlify/functions'
import { tick } from './dispatchEngine.ts'
import { lineSettings, realLineApi } from './line.ts'
import { sendReminders } from './lineBot.ts'
import { configuredDeps, sqlLineStore } from './lineStore.ts'
import { database } from './leadHttp.ts'

export default async function handler(): Promise<void> {
  try {
    const db = database()
    await tick(configuredDeps(db))
    const line = lineSettings()
    if (process.env.MESSENGER?.trim() === 'line' && line) await sendReminders(sqlLineStore(db), realLineApi(line.token), Date.now(), process.env.URL || 'https://photography-invite.netlify.app')
  } catch (error) {
    console.error(`dispatch tick failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

export const config: Config = { schedule: '* * * * *' }

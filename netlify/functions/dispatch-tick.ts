import type { Config } from '@netlify/functions'
import { tick } from './dispatchEngine.ts'
import { sqlDeps } from './dispatchStore.ts'
import { database } from './leadHttp.ts'

export default async function handler(): Promise<void> {
  try {
    await tick(sqlDeps(database()))
  } catch (error) {
    console.error(`dispatch tick failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

export const config: Config = { schedule: '* * * * *' }

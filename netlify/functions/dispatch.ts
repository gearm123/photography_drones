import { dispatchStart as start } from './dispatchEngine.ts'
import { sqlDeps } from './dispatchStore.ts'
import { database } from './leadHttp.ts'

/** Starts looking for a photographer for a paid booking. Called once the payment is authorized. */
export async function dispatchStart(bookingId: string | number): Promise<void> {
  try {
    await start(sqlDeps(database()), String(bookingId))
  } catch (error) {
    // The booking stays searching, and the scheduled job starts it again.
    console.error(`dispatchStart failed: ${error instanceof Error ? error.message : 'unknown error'}`)
  }
}

// When an admin screen may ask the server again. Nothing repeats unless a booking is open and someone is watching.

export const LIVE_EVERY_MS = 60_000
export const IDLE_STOP_MS = 30 * 60_000

/** A booking that can change on its own while someone watches. */
export const isOpenBooking = (status: string) => ['searching', 'assigned', 'en_route', 'in_progress'].includes(status)

export type PageEnv = {
  now(): number
  visible(): boolean
  /** Both return a function that undoes it. */
  every(run: () => void, ms: number): () => void
  listen(what: 'visibility' | 'activity', run: () => void): () => void
}

/**
 * Reloads once on return to the tab (at most once a minute), and every minute only while `setOpen(true)`, the tab is
 * visible and there was activity in the last 30 minutes. The caller does the first load.
 */
export function watchPage(env: PageEnv, load: () => unknown, onLive: (live: boolean) => void) {
  let open = false
  let lastLoad = env.now()
  let lastActivity = env.now()
  let stopTimer: (() => void) | null = null

  const reload = () => {
    lastLoad = env.now()
    return load()
  }
  const reloadIfOld = () => {
    if (env.now() - lastLoad >= LIVE_EVERY_MS) void reload()
  }
  const sync = () => {
    const live = open && env.visible() && env.now() - lastActivity < IDLE_STOP_MS
    if (live && !stopTimer) {
      stopTimer = env.every(() => {
        sync()
        if (stopTimer) void reload()
      }, LIVE_EVERY_MS)
    } else if (!live && stopTimer) {
      stopTimer()
      stopTimer = null
    }
    onLive(live)
  }

  const unlisten = [
    env.listen('visibility', () => {
      if (env.visible()) {
        lastActivity = env.now()
        reloadIfOld()
      }
      sync()
    }),
    env.listen('activity', () => {
      lastActivity = env.now()
      if (open && !stopTimer && env.visible()) {
        reloadIfOld()
        sync()
      }
    }),
  ]

  return {
    setOpen(value: boolean) {
      open = value
      sync()
    },
    /** The Refresh button. */
    refresh() {
      lastActivity = env.now()
      const done = reload()
      sync()
      return done
    },
    stop() {
      for (const undo of unlisten) undo()
      stopTimer?.()
      stopTimer = null
    },
  }
}

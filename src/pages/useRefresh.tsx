import { useCallback, useEffect, useRef, useState } from 'react'
import { watchPage, type PageEnv } from '../lib/liveRefresh.ts'

const activity = ['pointerdown', 'pointermove', 'keydown', 'scroll']

const browser: PageEnv = {
  now: () => Date.now(),
  visible: () => document.visibilityState === 'visible',
  every(run, ms) {
    const timer = window.setInterval(run, ms)
    return () => window.clearInterval(timer)
  },
  listen(what, run) {
    const events = what === 'visibility' ? ['visibilitychange'] : activity
    for (const event of events) document.addEventListener(event, run, { passive: true, capture: true })
    return () => {
      for (const event of events) document.removeEventListener(event, run, { capture: true })
    }
  },
}

/** `open` turns on the one-minute updates; see src/lib/liveRefresh.ts for when they run. */
export function useRefresh(load: () => unknown, open = false) {
  const [live, setLive] = useState(false)
  const watcher = useRef<ReturnType<typeof watchPage> | null>(null)
  useEffect(() => {
    const watching = watchPage(browser, load, setLive)
    watcher.current = watching
    return () => watching.stop()
  }, [load])
  useEffect(() => watcher.current?.setOpen(open), [open, load])
  const refresh = useCallback(() => void watcher.current?.refresh(), [])
  return { live, refresh }
}

export function RefreshBar({ updatedAt, live, refresh }: { updatedAt: Date | null; live: boolean; refresh: () => void }) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-muted">
      <button type="button" className="inline-flex min-h-10 items-center rounded-full border border-line px-4 font-medium text-ink hover:border-ink/30" onClick={refresh}>
        Refresh
      </button>
      {updatedAt ? <span>Last updated {updatedAt.toLocaleTimeString('en-GB')}</span> : null}
      {live ? <span className="rounded-full bg-sand px-3 py-1 text-xs font-medium text-ink">Live updates on</span> : null}
    </div>
  )
}

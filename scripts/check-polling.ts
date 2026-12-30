// Fails if a page can ask the server on its own while no booking is open.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { IDLE_STOP_MS, isOpenBooking, watchPage, type PageEnv } from '../src/lib/liveRefresh.ts'

const MIN = 60_000
let clock = 0
let visible = true
let loads = 0
let live = false
let timer: { run: () => void; ms: number; next: number } | null = null
const listeners = new Map<string, () => void>()
const env: PageEnv = {
  now: () => clock,
  visible: () => visible,
  every(run, ms) {
    timer = { run, ms, next: clock + ms }
    return () => (timer = null)
  },
  listen(what, run) {
    listeners.set(what, run)
    return () => listeners.delete(what)
  },
}
function pass(minutes: number, active = false) {
  for (let i = 0; i < minutes; i++) {
    clock += MIN
    if (active) listeners.get('activity')?.()
    if (timer && clock >= timer.next) {
      timer.next += timer.ms
      timer.run()
    }
  }
}
const show = (value: boolean) => {
  visible = value
  listeners.get('visibility')?.()
}
const loadsDuring = (run: () => void) => {
  const before = loads
  run()
  return loads - before
}

const page = watchPage(env, () => loads++, (value) => (live = value))

// Nothing open: however long the page stays, and whatever is done on it, it asks nothing.
page.setOpen(false)
assert.equal(loadsDuring(() => pass(180, true)), 0, 'no polling while nothing is open')
assert.equal(timer, null)
assert.equal(live, false)

// Returning to the tab reloads once, and not again within a minute.
assert.equal(loadsDuring(() => (show(false), show(true))), 1)
assert.equal(loadsDuring(() => (show(false), show(true))), 0)

// An open booking: every minute while visible.
page.setOpen(true)
assert.equal(live, true)
assert.equal(loadsDuring(() => pass(5, true)), 5)
// Hidden: stops.
show(false)
assert.equal(timer, null)
assert.equal(live, false)
assert.equal(loadsDuring(() => pass(60)), 0)
// Left alone: stops after 30 minutes, and activity starts it again.
show(true)
assert.equal(loadsDuring(() => pass(IDLE_STOP_MS / MIN * 4)), IDLE_STOP_MS / MIN - 1, 'not forever')
assert.equal(timer, null)
assert.equal(live, false)
listeners.get('activity')?.()
assert.equal(live, true)
// The booking closes: stops.
page.setOpen(false)
assert.equal(loadsDuring(() => pass(60, true)), 0)
page.stop()
assert.equal(listeners.size, 0)

assert.deepEqual(['payment_pending', 'searching', 'assigned', 'en_route', 'in_progress', 'completed', 'no_match', 'cancelled'].filter(isOpenBooking), ['searching', 'assigned', 'en_route', 'in_progress'])

// No page may start its own timer or stream. Add to this list only for something that asks the server nothing.
const allowed: Record<string, number> = {
  'src/pages/useRefresh.tsx': 1, // the one-minute timer checked above
  'src/pages/DispatchAdmin.tsx': 1, // clears the "Copied" label
  'public/line/index.html': 1, // times a tap on the LINE button
}
const files = ['src', 'public'].flatMap((dir) => readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((name) => `${dir}/${name.replaceAll('\\', '/')}`))
for (const file of files.filter((name) => /\.(tsx?|jsx?|mjs|html)$/.test(name))) {
  const found = readFileSync(file, 'utf8').match(/setInterval\(|setTimeout\(|new EventSource|new WebSocket|http-equiv=["']?refresh/gi)?.length ?? 0
  assert.equal(found, allowed[file] ?? 0, `${file} has a timer or stream that could poll`)
}

console.log('polling checks passed')

import assert from 'node:assert/strict'
import { queueEvent, saveQueuedEvents } from '../netlify/functions/eventQueue.ts'
import { cachedRead, markWork, whileWorkIsOpen } from '../netlify/functions/openWork.ts'

function memory() {
  const data = new Map<string, unknown>()
  const store = {
    get: async (key: string) => data.get(key) ?? null,
    set: async (key: string, value: unknown) => void data.set(key, value),
    setJSON: async (key: string, value: unknown) => void data.set(key, value),
    delete: async (key: string) => void data.delete(key),
    list: async () => ({ blobs: [...data.keys()].map((key) => ({ key })) }),
  }
  return { data, make: () => store as never }
}

// A scheduled job asks the database only while something is open, or after something changed.
const flags = memory()
let open = false
let runs = 0
let reads = 0
const db = () => (reads++, { sql: async () => (open ? [{}] : []) }) as never
const scheduled = () => whileWorkIsOpen(db, async () => void runs++, flags.make)
await scheduled()
await scheduled()
assert.deepEqual([runs, reads], [1, 1], 'idle after finding nothing')
open = true
await markWork(flags.make)
await scheduled()
await scheduled()
assert.equal(runs, 3, 'runs every time while a booking is open')
open = false
await scheduled()
await scheduled()
assert.equal(runs, 4, 'idle again once it closes')
// A booking made while a run was looking is seen by the next one.
await markWork(flags.make)
await whileWorkIsOpen(db, () => markWork(flags.make), flags.make)
await scheduled()
assert.equal(runs, 5)
// A failed run is repeated.
await markWork(flags.make)
await assert.rejects(whileWorkIsOpen(db, async () => Promise.reject(new Error('down')), flags.make))
await scheduled()
assert.equal(runs, 6)

// A public read is answered from Blobs until something changes; a failed one is not saved.
const cache = memory()
let loads = 0
const read = (keep: boolean, key: string) => cachedRead(key, async () => ({ value: ++loads, keep }), flags.make, cache.make)
assert.deepEqual([await read(true, 'a'), await read(true, 'a')], [1, 1])
await markWork(flags.make)
assert.equal(await read(true, 'a'), 2)
assert.deepEqual([await read(false, 'b'), await read(false, 'b')], [3, 4])

// Visitor events wait in Blobs and are saved later with the time they happened.
const queue = memory()
const saved: unknown[][] = []
const events = () => ({ sql: async (_: TemplateStringsArray, ...values: unknown[]) => (saved.push(values), []) }) as never
const send = (kind: 'booking' | 'line', body: unknown) => queueEvent(new Request('http://x/', { method: 'POST', body: JSON.stringify(body) }), kind, events, 'TH', queue.make)
assert.equal((await send('booking', { visit: 'visit-0001', event: 'open' })).status, 204)
assert.equal((await send('line', { event: 'view', platform: 'iphone', inApp: 'facebook' })).status, 204)
assert.equal((await send('line', { event: 'nope' })).status, 400)
assert.equal(saved.length, 0, 'the database is not touched')
assert.equal(queue.data.size, 2)
await saveQueuedEvents(events, queue.make)
assert.equal(saved.length, 2)
assert.ok(saved.every((values) => values.at(-1) instanceof Date))
assert.equal(queue.data.size, 0)

console.log('open work checks passed')

import assert from 'node:assert/strict'
import { savePricing } from '../netlify/functions/admin-pricing.ts'
import { moneyBackOpen } from '../netlify/functions/moneyBack.ts'
import { defaultPricing, publicPricing, setBuildPricing, toPublicPricing } from '../src/lib/pricing.ts'
import { fetchLivePricing, priceCacheWaitMs } from './livePricing.mjs'

const realFetch = globalThis.fetch

// ---- Build: live prices, or the defaults ----
const live = toPublicPricing({ ...defaultPricing, tiers: defaultPricing.tiers.map((tier) => ({ ...tier, firstHourPrice: tier.firstHourPrice + 10 })) })
const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch
assert.equal(await fetchLivePricing('http://x', answer({}, 500)), null)
assert.equal(await fetchLivePricing('http://x', answer({ tiers: [] })), null)
assert.equal(await fetchLivePricing('http://x', (async () => { throw new Error('offline') }) as typeof fetch), null)
const read = await fetchLivePricing('http://x', answer(live))
assert.equal(publicPricing('thailand').tiers[0]?.firstHourPrice, 1690)
setBuildPricing(read)
assert.equal(publicPricing('thailand').tiers[0]?.firstHourPrice, 1700)
setBuildPricing(null)
assert.equal(publicPricing('thailand').tiers[0]?.firstHourPrice, 1690)
assert.equal(priceCacheWaitMs({}), 0)
assert.equal(priceCacheWaitMs({ INCOMING_HOOK_URL: 'x' }), 65_000)

// ---- Saving: the hook is called, and its failure changes nothing ----
let saves = 0
const db = { async sql() { saves += 1; return [] } } as unknown as Parameters<typeof savePricing>[1]
const save = () => savePricing(new Request('http://x/api/admin/pricing', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(defaultPricing) }), db)
const calls: string[] = []
const hook = (run: () => Response) => { globalThis.fetch = (async (input: unknown) => { calls.push(String(input)); return run() }) as typeof fetch }
try {
  delete process.env.PRICE_BUILD_HOOK_URL
  hook(() => new Response(null))
  assert.equal((await save()).status, 200)
  assert.deepEqual(calls, [], 'no hook when the variable is not set')
  process.env.PRICE_BUILD_HOOK_URL = 'http://hook.example/build'
  assert.equal((await save()).status, 200)
  hook(() => new Response(null, { status: 500 }))
  assert.equal((await save()).status, 200)
  hook(() => { throw new Error('offline') })
  assert.equal((await save()).status, 200)
  assert.equal(calls.length, 3)
  assert.equal(saves, 4)
} finally {
  globalThis.fetch = realFetch
  delete process.env.PRICE_BUILD_HOOK_URL
}

// ---- The money-back flag: open for the first 20 completed bookings ----
const completed = (n: number) => ({ async sql() { return [{ n: String(n) }] } })
assert.equal(await moneyBackOpen(completed(0)), true)
assert.equal(await moneyBackOpen(completed(19)), true)
assert.equal(await moneyBackOpen(completed(20)), false)
assert.equal(await moneyBackOpen({ async sql() { throw new Error('down') } }), false)

console.log('price build checks passed')

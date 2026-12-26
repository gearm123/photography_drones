// Build-time read of the public prices, which the admin sets. The caller keeps the built-in defaults when this returns null.
const price = (value) => Number.isInteger(value) && value > 0

export async function fetchLivePricing(url, fetchImpl = fetch) {
  try {
    const response = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error(`status ${response.status}`)
    const data = await response.json()
    const complete = ['phone', 'camera', 'drone'].every((id) => data.tiers?.some((tier) => tier.id === id))
    if (!complete || !data.tiers.every((tier) => price(tier.firstHourPrice) && price(tier.extraHourPrice))) throw new Error('unexpected answer')
    return data
  } catch (error) {
    console.warn(`Live prices not read (${error instanceof Error ? error.message : 'unknown error'}); using the built-in defaults.`)
    return null
  }
}

/** A saved price can stay cached for 60 seconds, so a build started by the save waits that out. Netlify sets INCOMING_HOOK_URL for hook builds. */
export const priceCacheWaitMs = (env) => (env.INCOMING_HOOK_URL ? 65_000 : 0)

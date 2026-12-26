/** Rebuilds the prerendered pages after a price change. Never throws: the price is already saved. */
export async function triggerPriceBuild(): Promise<void> {
  const url = process.env.PRICE_BUILD_HOOK_URL?.trim()
  if (!url) return
  try {
    const response = await fetch(url, { method: 'POST', body: '{}', signal: AbortSignal.timeout(3000) })
    if (!response.ok) console.error(`price build hook failed: status ${response.status}`)
  } catch (error) {
    // The URL is a secret, so it is not logged.
    console.error(`price build hook failed: ${error instanceof Error ? error.name : 'unknown error'}`)
  }
}

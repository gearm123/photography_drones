export const supportEmail = 'gearmzizou@hotmail.com'

export const launchLocations = ['Koh Samui', 'Koh Phangan', 'Koh Tao', 'Bangkok', 'Phuket'] as const

export const appStores = [
  { name: 'App Store', detail: 'Download for iPhone', href: '' },
  { name: 'Google Play', detail: 'Download for Android', href: '' },
] as const

export function storeUrl(href: string): string | null {
  try {
    const url = new URL(href)
    if (url.protocol !== 'https:') return null
    return url.href
  } catch {
    return null
  }
}

export const appsAreLive = appStores.every((store) => storeUrl(store.href))

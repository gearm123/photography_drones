export const MAX_PHOTO_BYTES = 3 * 1024 * 1024
export const PHOTO_STORE = 'photographer-photos'

export function sniffImageType(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  const tag = (start: number) => String.fromCharCode(...bytes.slice(start, start + 4))
  if (bytes.length > 12 && tag(0) === 'RIFF' && tag(8) === 'WEBP') return 'image/webp'
  return null
}

export function photoUrlFor(origin: string, id: string, version: unknown): string | null {
  const v = typeof version === 'bigint' ? version.toString() : typeof version === 'number' || typeof version === 'string' ? String(version) : ''
  if (!/^\d+$/.test(v)) return null
  return `${origin}/api/photographer-photo/${id}?v=${v}`
}

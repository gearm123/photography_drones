import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

/** AES-256-GCM with a key derived from PAYOUT_ENCRYPTION_KEY. Stored as v1:iv:tag:ciphertext (base64). */
function key(secret: string): Buffer {
  return createHash('sha256').update(secret).digest()
}

export function payoutKey(): string | null {
  const secret = process.env.PAYOUT_ENCRYPTION_KEY?.trim()
  return secret && secret.length >= 16 ? secret : null
}

export function encryptText(plain: string, secret: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':')
}

/** Throws when the key is wrong or the text was changed. */
export function decryptText(stored: string, secret: string): string {
  const [version, iv, tag, data] = stored.split(':')
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('Unknown payout detail format.')
  const decipher = createDecipheriv('aes-256-gcm', key(secret), Buffer.from(iv, 'base64'))
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8')
}

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'

/**
 * Secret encryption: AES-256-GCM with a 32-byte key from PORTALGOO_SECRET_KEY (base64).
 * The secret's name is bound in as associated data, so a ciphertext copied onto another name won't decrypt.
 */

export class SecretKeyError extends Error {}

export function generateKey(): string {
  return randomBytes(32).toString('base64')
}

export function parseKey(base64: string | undefined): Buffer {
  if (!base64) throw new SecretKeyError('PORTALGOO_SECRET_KEY isn\'t set. Create one with "portalgoo generate-key".')
  const key = Buffer.from(base64.trim(), 'base64')
  if (key.length !== 32)
    throw new SecretKeyError(
      `PORTALGOO_SECRET_KEY must be 32 bytes, base64-encoded (it decodes to ${key.length}). Create one with "portalgoo generate-key".`,
    )
  return key
}

/** A separate key for another purpose (session signing), so the secrets key is never used twice. */
// "hangar" is the project's first name. It stays: changing it would invalidate everything signed with a derived key.
export function deriveKey(key: Buffer, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', key, Buffer.alloc(0), `hangar:${purpose}`, 32))
}

export interface Sealed {
  ciphertext: string // base64: encrypted data + 16-byte tag
  nonce: string // base64, 12 bytes
}

export function seal(name: string, plaintext: string, key: Buffer): Sealed {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(name, 'utf8'))
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final(), cipher.getAuthTag()])
  return { ciphertext: body.toString('base64'), nonce: nonce.toString('base64') }
}

export function open(name: string, sealed: Sealed, key: Buffer): string {
  const body = Buffer.from(sealed.ciphertext, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.nonce, 'base64'))
  decipher.setAAD(Buffer.from(name, 'utf8'))
  decipher.setAuthTag(body.subarray(body.length - 16))
  return Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]).toString('utf8')
}

/** PORTALGOO_SECRET_SONARR_API_KEY for "sonarr_api_key". */
export function envNameFor(secret: string): string {
  return `PORTALGOO_SECRET_${secret.toUpperCase()}`
}

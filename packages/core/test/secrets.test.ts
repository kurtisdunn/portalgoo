import { describe, expect, it } from 'vitest'
import { deriveKey, envNameFor, generateKey, open, parseKey, seal } from '../src/secrets'

describe('secrets', () => {
  const key = parseKey(generateKey())
  it('round-trips', () => {
    const s = seal('sonarr_api_key', 'abc123', key)
    expect(open('sonarr_api_key', s, key)).toBe('abc123')
  })
  it('binds the name', () => {
    const s = seal('a', 'x', key)
    expect(() => open('b', s, key)).toThrow()
  })
  it('refuses the wrong key and tampering', () => {
    const s = seal('a', 'x', key)
    expect(() => open('a', s, parseKey(generateKey()))).toThrow()
    const bad = Buffer.from(s.ciphertext, 'base64')
    bad[0] = bad[0]! ^ 1
    expect(() => open('a', { ...s, ciphertext: bad.toString('base64') }, key)).toThrow()
  })
  it('checks key length', () => {
    expect(() => parseKey(undefined)).toThrow(/generate-key/)
    expect(() => parseKey(Buffer.alloc(16).toString('base64'))).toThrow(/32 bytes/)
  })
  it('derives distinct keys', () => {
    expect(deriveKey(key, 'session').equals(deriveKey(key, 'other'))).toBe(false)
    expect(deriveKey(key, 'session')).toHaveLength(32)
  })
  it('names env vars', () => expect(envNameFor('plex_token')).toBe('PORTALGOO_SECRET_PLEX_TOKEN'))
})

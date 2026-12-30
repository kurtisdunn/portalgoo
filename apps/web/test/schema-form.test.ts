import { describe, expect, it } from 'vitest'
import { createRegistry } from '@portalgoo/core/integration'
import { fakeIntegration } from '@portalgoo/core/testing'
import { describeForm, fromFormValues, labelFor, secretNameFor, toFormValues } from '../src/lib/schema-form'
import { splitDisplay } from '../src/lib/tiles'

const reg = createRegistry([fakeIntegration])
const fields = describeForm(reg.optionsJsonSchema('fake'), fakeIntegration.secrets)

describe('describeForm', () => {
  it('maps the fake integration options to fields', () => {
    expect(fields.map((f) => [f.key, f.kind, f.required])).toEqual([
      ['url', 'url', false],
      ['apiKey', 'secret', true],
      ['mode', 'enum', false],
      ['slowMs', 'integer', false],
    ])
    expect(fields.find((f) => f.key === 'mode')!.options).toContain('degraded')
    expect(fields.find((f) => f.key === 'slowMs')!.min).toBe(0)
    expect(fields.find((f) => f.key === 'slowMs')!.max).toBeUndefined()
  })
  it('handles booleans and structured options', () => {
    const f = describeForm(
      {
        type: 'object',
        properties: { verifyTls: { type: 'boolean', default: true }, headers: { type: 'object' } },
        required: ['headers'],
      },
      [],
    )
    expect(f.map((x) => [x.key, x.kind, x.label])).toEqual([
      ['verifyTls', 'boolean', 'Verify TLS'],
      ['headers', 'structured', 'Headers'],
    ])
  })
})

describe('form values', () => {
  it('round-trips and leaves empty values out', () => {
    const values = toFormValues(fields, { url: 'http://192.168.1.5', mode: 'down', apiKey: { secret: 'x' } })
    expect(values).toEqual({ url: 'http://192.168.1.5', mode: 'down', slowMs: '' })
    expect(fromFormValues(fields, values)).toEqual({ options: { url: 'http://192.168.1.5', mode: 'down' }, errors: {} })
  })
  it('reports plain errors', () => {
    const r = fromFormValues(fields, { url: 'not a url', mode: 'sideways', slowMs: '-3' })
    expect(Object.keys(r.errors).sort()).toEqual(['mode', 'slowMs', 'url'])
    expect(r.errors.slowMs).toBe('Use 0 or more.')
  })
  it('parses YAML for structured fields', () => {
    const f = describeForm({ type: 'object', properties: { headers: { type: 'object' } } }, [])
    expect(fromFormValues(f, { headers: 'X-Key: abc' }).options).toEqual({ headers: { 'X-Key': 'abc' } })
    expect(fromFormValues(f, { headers: 'a: [' }).errors.headers).toMatch(/isn't valid YAML/)
  })
})

describe('helpers', () => {
  it('labels and names', () => {
    expect(labelFor('apiKey')).toBe('API key')
    expect(labelFor('base_url')).toBe('Base URL')
    expect(secretNameFor('my-sonarr', 'apiKey')).toBe('my_sonarr__api_key')
    expect(secretNameFor('unifi', 'apiKey')).not.toBe(secretNameFor('unifi-api', 'key'))
  })
  it('splits a display value into number and unit', () => {
    expect(splitDisplay('212 GB')).toEqual(['212', 'GB'])
    expect(splitDisplay('14%')).toEqual(['14', '%'])
    expect(splitDisplay('1,834')).toEqual(['1,834', ''])
    expect(splitDisplay('5 min ago')).toEqual(['5', 'min ago'])
    expect(splitDisplay('–')).toEqual(['–', ''])
    expect(splitDisplay('just now')).toEqual(['just now', ''])
  })
})

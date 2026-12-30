import { z } from 'zod'
import { FILES, type FileName } from './schema'

export * from './schema'
export * from './load'
export * from './store'
export * from './write'

/** JSON Schema for one config file, for editors (yaml-language-server) and the /schema route. */
export function jsonSchemaFor(name: FileName): Record<string, unknown> {
  return {
    ...z.toJSONSchema(FILES[name], { io: 'input', unrepresentable: 'any' }),
    $id: `portalgoo/${name}.json`,
    title: `Portalgoo ${name}.yaml`,
  }
}

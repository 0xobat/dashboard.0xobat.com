import { test, expect } from '@playwright/test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'

const sources = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => `${dir}/${f}`)

test('every finance API route is one the gateway or the smoke check calls', () => {
  const callers = [...sources('services/mcp/src'), ...sources('scripts/mcp')]
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n')
  const routes = readdirSync('app/api/finance').filter((r) => existsSync(`app/api/finance/${r}`))
  const unused = routes.filter(
    (r) => !callers.includes(`apiPath('${r}'`) && !callers.includes(`/api/finance/${r}`)
  )
  expect(unused).toEqual([])
})

test('every server action has a caller', () => {
  // An exported action is an endpoint a browser can post to, so an unused one
  // is not just clutter: it can run an old calculation or an old write.
  const actions = sources('actions').filter((f) => !f.endsWith('/index.ts'))
  const callers = ['app', 'components', 'hooks'].flatMap(sources)
  const read = new Map([...actions, ...callers].map((f) => [f, readFileSync(f, 'utf8')]))
  const unused = actions.flatMap((file) =>
    [...read.get(file)!.matchAll(/^export async function (\w+)/gm)]
      .map((m) => m[1]!)
      .filter((name) => {
        const called = new RegExp(`\\b${name}\\b`)
        return ![...read].some(([f, src]) => {
          if (f === file) return false
          // A mention in a comment is not a caller.
          return called.test(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))
        })
      })
      .map((name) => `${file}: ${name}`)
  )
  expect(unused).toEqual([])
})

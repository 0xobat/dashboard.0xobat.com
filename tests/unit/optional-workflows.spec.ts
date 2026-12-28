import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'

const read = (name: string) => readFileSync(`.github/workflows/${name}`, 'utf8')
/** A job's `if:`, up to the next key at the same depth. */
const condition = (yml: string) => yml.match(/^ {4}if:([\s\S]+?)^ {4}[a-z-]+:/m)?.[1] ?? ''

test('the Claude workflows stay off until a repository variable turns them on', () => {
  // They need a secret a fresh copy of the repo does not have.
  for (const name of ['claude.yml', 'claude-code-review.yml']) {
    const yml = read(name)
    expect(yml).toContain('secrets.CLAUDE_CODE_OAUTH_TOKEN')
    expect(condition(yml), name).toMatch(/vars\.CLAUDE_REVIEW == 'true' &&/)
    // One job each, so one condition covers the file.
    expect(yml.match(/^ {4}runs-on:/gm)).toHaveLength(1)
  }
})

test('only the owner or an organisation member can start Claude from a comment', () => {
  const yml = read('claude.yml')
  const lists = [...condition(yml).matchAll(/fromJSON\('(\[[^']+\])'\)/g)].map(
    (m) => JSON.parse(m[1]!) as string[]
  )
  expect(lists).toHaveLength(4)
  // COLLABORATOR includes people invited with read access only.
  for (const list of lists) expect(list).toEqual(['OWNER', 'MEMBER'])
  expect(condition(yml).match(/author_association/g)).toHaveLength(4)
})

test('the gateway deploy is off without its variable and tests on the checks’ bun', () => {
  const yml = read('deploy-mcp.yml')
  expect(condition(yml)).toContain("vars.FLY_APP != ''")
  const version = (text: string) => text.match(/bun-version: (\S+)/)?.[1]
  expect(version(yml)).toBeDefined()
  expect(version(yml)).toBe(version(read('checks.yml')))
})

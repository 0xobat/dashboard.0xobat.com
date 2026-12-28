import { test, expect } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { resolveOutputPath } from '../../scripts/output-path'

let base: string
let repo: string
let outside: string

test.beforeEach(() => {
  base = mkdtempSync(path.join(tmpdir(), 'output-path-'))
  repo = path.join(base, 'repo')
  outside = path.join(base, 'exports')
  mkdirSync(repo)
  mkdirSync(outside)
  writeFileSync(path.join(repo, 'tracked.csv'), 'x')
})

test.afterEach(() => rmSync(base, { recursive: true, force: true }))

test('a path outside the repository is accepted', () => {
  const out = resolveOutputPath(path.join(outside, 'nw.csv'), repo)
  expect(out.endsWith(path.join('exports', 'nw.csv'))).toBe(true)
})

test('a path inside the repository is refused', () => {
  expect(() => resolveOutputPath(path.join(repo, 'nw.csv'), repo)).toThrow(/inside the repository/)
})

test('an output file that links to a file in the repository is refused', () => {
  const link = path.join(outside, 'nw.csv')
  symlinkSync(path.join(repo, 'tracked.csv'), link)
  expect(() => resolveOutputPath(link, repo)).toThrow(/symbolic link/)
})

test('a dangling link pointing into the repository is refused too', () => {
  const link = path.join(outside, 'nw.csv')
  symlinkSync(path.join(repo, 'new.csv'), link)
  expect(() => resolveOutputPath(link, repo)).toThrow(/symbolic link/)
})

test('a linked directory into the repository is refused', () => {
  const dir = path.join(outside, 'linked')
  symlinkSync(repo, dir)
  expect(() => resolveOutputPath(path.join(dir, 'nw.csv'), repo)).toThrow(/inside the repository/)
})

test('a dangling linked directory into the repository is refused', () => {
  // mkdir -p and writeFileSync would follow the link and create the folder in the repo.
  const dir = path.join(outside, 'later')
  symlinkSync(path.join(repo, 'exports'), dir)
  expect(() => resolveOutputPath(path.join(dir, 'nw.csv'), repo)).toThrow(/symbolic link/)
})

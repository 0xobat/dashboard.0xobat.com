import { test, expect } from '@playwright/test'
import { healthProblem, healthUrl, smokeTargetProblem } from '../../scripts/mcp/smoke-guard'

const LOCAL_DB = 'postgresql://postgres:local@localhost:54330/dashboard'

test('the smoke script refuses a gateway or database off this machine', () => {
  expect(smokeTargetProblem({ mcpUrl: 'http://127.0.0.1:8787/mcp', dbUrl: LOCAL_DB })).toBeNull()
  expect(smokeTargetProblem({ mcpUrl: 'http://localhost:8787/mcp', dbUrl: LOCAL_DB })).toBeNull()
  expect(
    smokeTargetProblem({ mcpUrl: 'https://gateway.example.test/mcp', dbUrl: LOCAL_DB })
  ).toContain('MCP_URL')
  expect(
    smokeTargetProblem({ mcpUrl: 'http://localhost.example.test/mcp', dbUrl: LOCAL_DB })
  ).toContain('MCP_URL')
  expect(
    smokeTargetProblem({
      mcpUrl: 'http://127.0.0.1:8787/mcp',
      dbUrl: 'postgresql://u:p@db.example.test:5432/postgres',
    })
  ).toContain('SMOKE_DATABASE_URL')
  expect(smokeTargetProblem({ mcpUrl: 'not a url', dbUrl: LOCAL_DB })).not.toBeNull()
})

test('the gateway must report a localhost finance API', () => {
  expect(
    healthProblem(200, { status: 'ok', service: 'finance-mcp', financeApi: 'local' })
  ).toBeNull()
  expect(
    healthProblem(200, { status: 'ok', service: 'finance-mcp', financeApi: 'remote' })
  ).not.toBeNull()
  // An older gateway that does not say is refused too.
  expect(healthProblem(200, { status: 'ok', service: 'finance-mcp' })).not.toBeNull()
  expect(healthProblem(200, { status: 'ok', service: 'other' })).not.toBeNull()
  expect(healthProblem(503, null)).not.toBeNull()
  expect(healthProblem(200, null)).not.toBeNull()
})

test('health sits next to the MCP endpoint', () => {
  expect(healthUrl('http://127.0.0.1:8787/mcp')).toBe('http://127.0.0.1:8787/health')
})

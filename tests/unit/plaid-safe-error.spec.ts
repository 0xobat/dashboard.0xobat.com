import { test, expect } from '@playwright/test'
import { plaidErrorForLog } from '../../lib/plaid/safe-error'

/** Made-up token; the shape of an AxiosError the Plaid SDK throws. */
const TOKEN = 'access-production-00000000-0000-0000-0000-000000000000'

function plaidAxiosError() {
  return Object.assign(new Error('Request failed with status code 400'), {
    isAxiosError: true,
    config: {
      url: 'https://production.plaid.com/accounts/balance/get',
      data: JSON.stringify({ access_token: TOKEN }),
      headers: { 'PLAID-SECRET': 'secret-value' },
    },
    response: {
      status: 400,
      data: {
        error_type: 'ITEM_ERROR',
        error_code: 'ITEM_LOGIN_REQUIRED',
        error_message: 'the login details of this item have changed',
        request_id: 'req123',
      },
    },
  })
}

test("a Plaid error logs Plaid's fields and the endpoint, never the request body", () => {
  const line = plaidErrorForLog(plaidAxiosError())
  expect(line).toBe(
    'HTTP 400 /accounts/balance/get error_type=ITEM_ERROR error_code=ITEM_LOGIN_REQUIRED ' +
      'error_message=the login details of this item have changed request_id=req123'
  )
  expect(line).not.toContain(TOKEN)
  expect(line).not.toContain('secret-value')
})

test('an AxiosError with no response logs its endpoint and message', () => {
  const err = Object.assign(new Error('socket hang up'), {
    isAxiosError: true,
    config: { url: 'https://production.plaid.com/transactions/sync', data: TOKEN },
  })
  const line = plaidErrorForLog(err)
  expect(line).toBe('/transactions/sync socket hang up')
  expect(line).not.toContain(TOKEN)
})

test('other errors log their message', () => {
  expect(plaidErrorForLog(new Error('boom'))).toBe('boom')
  expect(plaidErrorForLog('plain')).toBe('plain')
  expect(plaidErrorForLog(null)).toBe('null')
})

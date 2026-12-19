import { afterEach, describe, expect, it, vi } from 'vitest'

import { request, setApiBaseUrl } from '@/api/client'

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('request', () => {
  afterEach(() => {
    setApiBaseUrl('/api')
    vi.restoreAllMocks()
  })

  it('targets the same-origin API root by default', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse([]))

    await request('/plans')

    expect(fetchMock.mock.calls[0][0]).toBe('/api/plans')
  })

  it('targets the configured root once one is set, whatever its trailing slash', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse([]))

    setApiBaseUrl('http://127.0.0.1:47825/api/')
    await request('/plans')

    expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:47825/api/plans')
  })
})

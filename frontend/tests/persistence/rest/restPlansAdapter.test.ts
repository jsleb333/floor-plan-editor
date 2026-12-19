import { afterEach, describe, expect, it, vi } from 'vitest'

import { getPlanRevision } from '@/persistence/rest/restPlansAdapter'

describe('getPlanRevision', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('reads the revision alone, without fetching the document', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ revision: 7 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    const revision = await getPlanRevision('plan-1')

    expect(revision).toBe(7)
    expect(fetchMock.mock.calls[0][0]).toBe('/api/plans/plan-1/revision')
  })
})

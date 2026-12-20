// @vitest-environment node
import { writeFile } from 'node:fs/promises'
import path from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { PlanSummary } from '@/types/plan'

import { resolvePlanRef } from '../../cli/planStore'
import { DEFAULT_API_URL } from '../../cli/run'
import { makeDocument, makePlan, makeWall } from '../helpers/planFactory'
import { runCli, temporaryDirectory } from './helpers'

function summary(id: string, name: string): PlanSummary {
  return { id, name, description: '', updated_at: '2026-12-19T00:00:00Z', archived_at: null }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('resolvePlanRef', () => {
  const plans = [
    summary('a1b2c3d4-0000', 'Basement'),
    summary('a1ffffff-0000', 'Garage'),
    summary('b7000000-0000', 'Attic'),
  ]

  it('finds a plan by exact id, unique id prefix or exact name', () => {
    expect(resolvePlanRef('a1b2c3d4-0000', plans).name).toBe('Basement')
    expect(resolvePlanRef('b7', plans).name).toBe('Attic')
    expect(resolvePlanRef('garage', plans).id).toBe('a1ffffff-0000')
  })

  it('refuses a prefix several plans share, listing them', () => {
    expect(() => resolvePlanRef('a1', plans)).toThrow(/several plans[\s\S]*Basement[\s\S]*Garage/)
  })

  it('refuses a reference nothing matches', () => {
    expect(() => resolvePlanRef('cellar', plans)).toThrow(/No plan matches "cellar"/)
  })
})

describe('plan CLI on the backend', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('saves with the loaded revision against the configured API', async () => {
    const plan = makePlan({ id: 'plan-1', name: 'Basement', revision: 7 })
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse([summary('plan-1', 'Basement')]))
      .mockResolvedValueOnce(jsonResponse(plan))
      .mockResolvedValueOnce(jsonResponse({ revision: 8 }))
    const wall = makeWall({ id: 'new-wall' })

    const outcome = await runCli(
      ['apply', 'Basement', '-', '--force', '--api', 'http://localhost:9000/api'],
      JSON.stringify([{ type: 'addWall', wall }]),
    )

    expect(outcome.status).toBe(0)
    expect(outcome.stdout).toContain('Saved "Basement" (revision 8).')
    const [url, init] = fetchMock.mock.calls[2]
    expect(url).toBe('http://localhost:9000/api/plans/plan-1')
    expect(JSON.parse(String(init?.body))).toEqual({
      revision: 7,
      document: makeDocument({ walls: [wall] }),
    })
  })

  it('reports a plan changed elsewhere instead of overwriting it', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse([summary('plan-1', 'Basement')]))
      .mockResolvedValueOnce(jsonResponse(makePlan({ id: 'plan-1', name: 'Basement' })))
      .mockResolvedValueOnce(jsonResponse({ detail: 'Stale revision' }, 409))

    const outcome = await runCli(
      ['apply', 'plan-1', '-', '--force'],
      JSON.stringify([{ type: 'addWall', wall: makeWall() }]),
    )

    expect(outcome.status).toBe(1)
    expect(outcome.stderr).toContain('changed since it was loaded')
    expect(outcome.stderr).toContain('Nothing was saved')
  })

  it('refuses a batch whose base is out of date in what it edits, before saving', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(jsonResponse([summary('plan-1', 'Basement')]))
      .mockResolvedValueOnce(
        jsonResponse(
          makePlan({
            id: 'plan-1',
            document: makeDocument({ walls: [makeWall({ thickness_in: 6 })] }),
          }),
        ),
      )
    const directory = await temporaryDirectory()
    const base = path.join(directory, 'base.json')
    await writeFile(base, JSON.stringify(makeDocument({ walls: [makeWall()] })), 'utf-8')
    const recolour = { type: 'updateWall', wallId: 'wall-1', wall: makeWall({ color: '#000000' }) }

    const outcome = await runCli(
      ['apply', 'plan-1', '-', '--base', base],
      JSON.stringify([recolour]),
    )

    expect(outcome.status).toBe(1)
    expect(outcome.stderr).toContain('walls wall-1: edited since the base')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('explains an unreachable backend', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'))

    const outcome = await runCli(['list'])

    expect(outcome.status).toBe(1)
    expect(outcome.stderr).toBe(
      `Cannot reach the API at ${DEFAULT_API_URL}. Is the backend running (\`poe api\`)?`,
    )
  })

  it('does not load the plan when the batch is invalid', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
    const directory = await temporaryDirectory()
    const batch = path.join(directory, 'bad.json')
    await writeFile(batch, '{"not": "a batch"}', 'utf-8')

    const outcome = await runCli(['apply', 'plan-1', batch])

    expect(outcome.status).toBe(1)
    expect(outcome.stderr).toContain('must hold an array of commands')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

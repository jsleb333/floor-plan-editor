// @vitest-environment node
import { stat } from 'node:fs/promises'
import path from 'node:path'

import { expect, it } from 'vitest'

import { healJoints } from '@/schema/jointHealing'
import { deviceWorldPlacement, pointInPolygon } from '@/utils/geometry'

import { readPlanFileDocument, runCli, temporaryDirectory } from './helpers'

/** The room's corners, as the `wall add` step below draws them. */
const ROOM = [
  { x: 0, y: 0 },
  { x: 144, y: 0 },
  { x: 144, y: 120 },
  { x: 0, y: 120 },
]

/**
 * The success scenario of docs/PLAN_ENGINE_CLI.md, through the CLI alone: a
 * room with a partition, a door, a panel and outlets at given distances, one
 * circuit wiring them, then validation and a render.
 */
it('builds, wires, validates and renders a room through the CLI alone', async () => {
  const directory = await temporaryDirectory()
  const plan = path.join(directory, 'room.json')
  // Each step is a command line after `plan`; PLAN stands for the plan file.
  const steps = [
    'create Scenario --out PLAN',
    'wall add PLAN --points 0,0;144,0;144,120;0,120 --closed --id room',
    // Starts on the inner face of the 12" room wall, so it becomes a T.
    'wall add PLAN --points 72,6;72,60 --id partition',
    'opening add PLAN --kind door --wall room --segment 2 --at 40 --id door',
    'device add PLAN --type panel --wall room --segment 3 --at 60 --id panel',
    'device add PLAN --type outlet --wall room --at 24 --id o1',
    'device add PLAN --type outlet --wall room --segment 1 --at 60 --id o2',
    'device add PLAN --type outlet --wall room --at 110 --id o3',
    'circuit add PLAN --name Outlets --id c1',
    'wire add PLAN --chain panel,o1,o3,o2',
  ].map((line) => line.split(' ').map((word) => (word === 'PLAN' ? plan : word)))
  for (const step of steps) {
    const outcome = await runCli(step)
    expect(outcome.stderr, step.join(' ')).toBe('')
    expect(outcome.status, step.join(' ')).toBe(0)
  }

  const document = await readPlanFileDocument(plan)
  expect(document.walls.map((wall) => [wall.id, wall.thickness_in])).toEqual([
    ['room', 12],
    ['partition', 3.5],
  ])
  expect(document.joints.map((joint) => joint.kind)).toEqual(['tee'])
  for (const id of ['panel', 'o1', 'o2', 'o3']) {
    const device = document.devices.find((candidate) => candidate.id === id)
    const placed = device ? deviceWorldPlacement(device, document.walls) : null
    expect(placed && pointInPolygon(placed.position, ROOM), `${id} is inside`).toBe(true)
  }
  expect(document.wires).toHaveLength(3)
  // Reopening the plan changes nothing: the document is already what the editor makes of it.
  expect(healJoints(document)).toEqual(document)

  const validation = await runCli(['validate', plan])
  expect(validation.stdout).toBe('No findings.')

  const png = path.join(directory, 'room.png')
  const render = await runCli(['render', plan, '--out', png, '--width', '400'])
  expect(render.status).toBe(0)
  expect((await stat(png)).size).toBeGreaterThan(0)
})

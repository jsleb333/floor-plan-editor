// @vitest-environment node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { beforeEach, describe, expect, it } from 'vitest'

import type { EditorCommand } from '@/engine/commands'
import type { Joint, PlanDocument, Wall } from '@/types/plan'
import { cornerJointId } from '@/utils/geometry'

import { writePlanFile } from '../../cli/planStore'
import {
  makeCircuit,
  makeDevice,
  makeDimension,
  makeDocument,
  makeOpening,
  makeWall,
  makeWire,
} from '../helpers/planFactory'
import { readPlanFileDocument, runCli, temporaryDirectory } from './helpers'

/** A wall carrying a door and an outlet, the outlet wired to a panel on circuit-1. */
function wiredRoom(): PlanDocument {
  return makeDocument({
    walls: [makeWall()],
    openings: [makeOpening({ id: 'door', t: 30 })],
    devices: [
      makeDevice({ id: 'panel', type: 'panel', attachment: null, position: { x: 0, y: 40 } }),
      makeDevice({ id: 'outlet' }),
    ],
    circuits: [makeCircuit()],
    wires: [makeWire({ id: 'feed', from_device_id: 'panel', to_device_id: 'outlet' })],
  })
}

describe('plan CLI on a plan file', () => {
  let directory: string
  let planFile: string

  beforeEach(async () => {
    directory = await temporaryDirectory()
    planFile = path.join(directory, 'room.json')
    await writePlanFile(planFile, 'Room', wiredRoom())
  })

  async function writeBatch(name: string, commands: unknown): Promise<string> {
    const batchFile = path.join(directory, name)
    await writeFile(batchFile, JSON.stringify(commands), 'utf-8')
    return batchFile
  }

  it('applies a batch under the editor rules and saves it', async () => {
    const batch = await writeBatch('remove.json', [{ type: 'removeWall', wallId: 'wall-1' }])

    const outcome = await runCli(['apply', planFile, batch, '--force'])

    expect(outcome.status).toBe(0)
    // The wall took its door and its outlet with it, and the outlet its wire.
    expect(outcome.stdout).toContain('removeOpening door')
    expect(outcome.stdout).toContain('removeWire feed')
    expect(outcome.stdout).toContain('removeDevice outlet')
    const saved = await readPlanFileDocument(planFile)
    expect(saved.walls).toEqual([])
    expect(saved.devices.map((device) => device.id)).toEqual(['panel'])
    expect(saved.wires).toEqual([])
  })

  it('reports a dry run without touching the file', async () => {
    const before = await readFile(planFile, 'utf-8')
    const batch = await writeBatch('remove.json', [{ type: 'removeWall', wallId: 'wall-1' }])

    const outcome = await runCli(['apply', planFile, batch, '--force', '--dry-run'])

    expect(outcome.status).toBe(0)
    expect(outcome.stdout).toContain('removeWall wall-1')
    expect(outcome.stdout).toContain('Dry run: nothing was saved.')
    expect(await readFile(planFile, 'utf-8')).toBe(before)
  })

  it('writes an inverse batch that restores the plan exactly', async () => {
    const original = await readPlanFileDocument(planFile)
    const moved = makeWall({
      vertices: [
        { x: 0, y: 0 },
        { x: 96, y: 0 },
      ],
    })
    // The circuit's removal takes two wires from one list: restoring them by
    // index only reproduces the original order when the inverses run reversed.
    const commands: EditorCommand[] = [
      { type: 'addWire', wire: makeWire({ id: 'second', from_device_id: 'panel' }) },
      { type: 'updateWall', wallId: 'wall-1', wall: moved },
      { type: 'removeCircuit', circuitId: 'circuit-1' },
    ]
    const batch = await writeBatch('edit.json', commands)
    const inverse = path.join(directory, 'undo.json')

    const applied = await runCli(['apply', planFile, batch, '--force', '--inverse-out', inverse])
    const undone = await runCli(['apply', planFile, inverse])

    expect(applied.status).toBe(0)
    expect(applied.stdout).toContain(`Undo with: plan apply ${planFile} ${inverse}`)
    expect(undone.status).toBe(0)
    expect(await readPlanFileDocument(planFile)).toEqual(original)
  })

  it('prints an undo command that survives a path with a space', async () => {
    const spaced = path.join(directory, 'my plans')
    await mkdir(spaced)
    const spacedPlan = path.join(spaced, 'room.json')
    await writePlanFile(spacedPlan, 'Room', wiredRoom())
    const batch = await writeBatch('unwire.json', [{ type: 'removeWire', wireId: 'feed' }])
    const inverse = path.join(spaced, 'undo.json')

    const outcome = await runCli(['apply', spacedPlan, batch, '--force', '--inverse-out', inverse])

    expect(outcome.stdout).toContain(`Undo with: plan apply "${spacedPlan}" "${inverse}"`)
    expect(outcome.stdout).toContain('Applied 1 command as 1 step:')
  })

  it('says which face is left on a closed wall, since sides and swings are relative to it', async () => {
    const square = makeWall({
      id: 'square',
      closed: true,
      vertices: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ],
    })
    const reversed = { ...square, id: 'reversed', vertices: [...square.vertices].reverse() }
    await writePlanFile(planFile, 'Squares', makeDocument({ walls: [square, reversed] }))

    const outcome = await runCli(['show', planFile])

    expect(outcome.stdout).toContain('square  3.5" center closed clockwise (left = outside)')
    expect(outcome.stdout).toContain(
      'reversed  3.5" center closed counter-clockwise (left = inside)',
    )
  })

  it('moves joined walls together exactly, and undoes it', async () => {
    const wallFrom = (id: string, x1: number, y1: number, x2: number, y2: number): Wall =>
      makeWall({
        id,
        vertices: [
          { x: x1, y: y1 },
          { x: x2, y: y2 },
        ],
      })
    const place = (d: number): Wall[] => [
      wallFrom('partition', 1.75 + d, 100 + d, 120 + d, 100 + d),
      wallFrom('top', d, d, 150 + d, d),
      wallFrom('host', d, d, d, 200 + d),
    ]
    const joints: Joint[] = [
      {
        id: 'corner:host:start|top:start',
        kind: 'corner',
        ends: [
          { wall_id: 'host', end: 'start' },
          { wall_id: 'top', end: 'start' },
        ],
        rule: 'miter',
      },
      {
        id: 'tee:partition:start>host#0',
        kind: 'tee',
        end: { wall_id: 'partition', end: 'start' },
        host: { wall_id: 'host', segment_index: 0 },
      },
    ]
    await writePlanFile(planFile, 'Joined', makeDocument({ walls: place(0), joints }))
    const original = await readPlanFileDocument(planFile)
    const batch = await writeBatch('move.json', [{ type: 'updateWalls', walls: place(60) }])
    const inverse = path.join(directory, 'undo.json')

    const applied = await runCli(['apply', planFile, batch, '--force', '--inverse-out', inverse])

    expect(applied.status).toBe(0)
    const moved = await readPlanFileDocument(planFile)
    expect(moved.walls).toEqual(place(60))
    expect(moved.joints).toEqual(joints)
    expect((await runCli(['apply', planFile, inverse])).status).toBe(0)
    expect(await readPlanFileDocument(planFile)).toEqual(original)
  })

  it('restores the relations of a deleted wall exactly from its inverse', async () => {
    const ids = ['north', 'east', 'south']
    const far = [
      { x: 0, y: -100 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
    ]
    const corner = (...names: string[]): Joint => {
      const ends = names.map((id) => ({ wall_id: id, end: 'start' as const }))
      return { id: cornerJointId(ends), kind: 'corner', ends, rule: 'miter' }
    }
    const tee: Joint = {
      id: 'tee:post:start>north#0',
      kind: 'tee',
      end: { wall_id: 'post', end: 'start' },
      host: { wall_id: 'north', segment_index: 0 },
    }
    const walls = [
      ...ids.map((id, i) => makeWall({ id, vertices: [{ x: 0, y: 0 }, far[i]] })),
      makeWall({
        id: 'post',
        vertices: [
          { x: -1.75, y: -50 },
          { x: -80, y: -50 },
        ],
      }),
    ]
    await writePlanFile(planFile, 'Star', makeDocument({ walls, joints: [corner(...ids), tee] }))
    const original = await readPlanFileDocument(planFile)
    const batch = await writeBatch('delete.json', [{ type: 'removeWall', wallId: 'east' }])
    const inverse = path.join(directory, 'undo.json')

    const removed = await runCli(['apply', planFile, batch, '--force', '--inverse-out', inverse])

    expect(removed.status).toBe(0)
    expect((await readPlanFileDocument(planFile)).joints).toEqual([corner('north', 'south'), tee])
    expect((await runCli(['apply', planFile, inverse])).status).toBe(0)
    expect(await readPlanFileDocument(planFile)).toEqual(original)
  })

  it('splits and joins walls, and says why a split is refused', async () => {
    const refusedBatch = await writeBatch('cut-door.json', [
      { type: 'splitWall', wallId: 'wall-1', at: { segment_index: 0, t: 30 }, newWallId: 'w2' },
    ])
    const refused = await runCli(['apply', planFile, refusedBatch, '--force'])

    expect(refused.status).toBe(0)
    expect(refused.stdout).toContain('Refused:\n  The cut goes through a door.')
    expect(refused.stdout).toContain('Nothing applied.')

    const splitBatch = await writeBatch('split.json', [
      { type: 'splitWall', wallId: 'wall-1', at: { segment_index: 0, t: 90 }, newWallId: 'w2' },
    ])
    expect((await runCli(['apply', planFile, splitBatch, '--force'])).status).toBe(0)
    const split = await readPlanFileDocument(planFile)
    expect(split.walls.map((wall) => wall.id)).toEqual(['wall-1', 'w2'])
    expect(split.devices.find((device) => device.id === 'outlet')?.attachment).toMatchObject({
      wall_id: 'wall-1',
      t: 60,
    })

    const joinBatch = await writeBatch('join.json', [
      { type: 'joinWalls', wallId: 'wall-1', otherWallId: 'w2' },
    ])
    expect((await runCli(['apply', planFile, joinBatch, '--force'])).status).toBe(0)
    expect((await readPlanFileDocument(planFile)).walls.map((wall) => wall.id)).toEqual(['wall-1'])
  })

  it('refuses a wire that would put a device on a second circuit', async () => {
    await writePlanFile(
      planFile,
      'Two circuits',
      makeDocument({
        devices: [
          makeDevice({ id: 'panel', type: 'panel', attachment: null }),
          makeDevice({ id: 'outlet', attachment: null }),
          makeDevice({ id: 'other', attachment: null }),
        ],
        circuits: [makeCircuit({ id: 'one', name: 'Kitchen' }), makeCircuit({ id: 'two' })],
        wires: [
          makeWire({
            id: 'feed',
            circuit_id: 'one',
            from_device_id: 'panel',
            to_device_id: 'outlet',
          }),
        ],
      }),
    )
    const batch = await writeBatch('second-circuit.json', [
      {
        type: 'addWire',
        wire: {
          id: 'extra',
          circuit_id: 'two',
          from_device_id: 'outlet',
          to_device_id: 'other',
          control_points: [],
        },
      },
    ])

    const outcome = await runCli(['apply', planFile, batch, '--force'])

    expect(outcome.status).toBe(0)
    expect(outcome.stdout).toContain('Refused:\n  A device belongs to at most one circuit')
    expect(outcome.stdout).toContain('Nothing applied.')
    expect((await readPlanFileDocument(planFile)).wires.map((wire) => wire.id)).toEqual(['feed'])
  })

  it('passes a device removal its wire option, reconnecting what the device joined', async () => {
    await writePlanFile(
      planFile,
      'Chain',
      makeDocument({
        walls: [makeWall()],
        devices: [
          makeDevice({ id: 'panel', type: 'panel', attachment: null, position: { x: 0, y: 40 } }),
          makeDevice({ id: 'middle' }),
          makeDevice({
            id: 'end',
            attachment: { wall_id: 'wall-1', segment_index: 0, t: 100, side: 'left' },
          }),
        ],
        circuits: [makeCircuit()],
        wires: [
          makeWire({ id: 'first', from_device_id: 'panel', to_device_id: 'middle' }),
          makeWire({ id: 'second', from_device_id: 'middle', to_device_id: 'end' }),
        ],
      }),
    )
    const batch = await writeBatch('bridge.json', [
      { type: 'removeDevice', deviceId: 'middle', wires: 'reconnect', bridgeWireIds: ['bridge'] },
    ])

    const outcome = await runCli(['apply', planFile, batch, '--force'])

    expect(outcome.status).toBe(0)
    const wires = (await readPlanFileDocument(planFile)).wires
    expect(wires.map((wire) => [wire.id, wire.from_device_id, wire.to_device_id])).toEqual([
      ['bridge', 'panel', 'end'],
    ])
  })

  it.each([
    [{}, []],
    [
      { wires: 'reconnect', bridgeWireIds: ['bridge'] },
      [{ id: 'bridge', from: 'panel', to: 'end' }],
    ],
  ])('removes a wall, treating the wires of its devices as asked (%j)', async (option, left) => {
    await writePlanFile(
      planFile,
      'Wired wall',
      makeDocument({
        walls: [makeWall()],
        devices: [
          makeDevice({ id: 'panel', type: 'panel', attachment: null, position: { x: 0, y: 40 } }),
          makeDevice({ id: 'middle' }),
          makeDevice({ id: 'end', attachment: null, position: { x: 90, y: 40 } }),
        ],
        circuits: [makeCircuit()],
        wires: [
          makeWire({ id: 'first', from_device_id: 'panel', to_device_id: 'middle' }),
          makeWire({ id: 'second', from_device_id: 'middle', to_device_id: 'end' }),
        ],
      }),
    )
    const batch = await writeBatch('remove-wall.json', [
      { type: 'removeWall', wallId: 'wall-1', ...option },
    ])

    const outcome = await runCli(['apply', planFile, batch, '--force'])

    expect(outcome.status).toBe(0)
    const document = await readPlanFileDocument(planFile)
    expect(document.devices.map((device) => device.id)).toEqual(['panel', 'end'])
    expect(
      document.wires.map((wire) => ({
        id: wire.id,
        from: wire.from_device_id,
        to: wire.to_device_id,
      })),
    ).toEqual(left)
  })

  it('reads the batch from standard input', async () => {
    const stdin = JSON.stringify({ commands: [{ type: 'removeWire', wireId: 'feed' }] })

    const outcome = await runCli(['apply', planFile, '-', '--force'], stdin)

    expect(outcome.status).toBe(0)
    expect((await readPlanFileDocument(planFile)).wires).toEqual([])
  })

  it('rejects an invalid command, naming where it is wrong, and applies nothing', async () => {
    const before = await readFile(planFile, 'utf-8')
    const batch = await writeBatch('bad.json', [
      { type: 'removeWire', wireId: 'feed' },
      { type: 'addWall', wall: { id: 'w2', vertices: 'nope' } },
    ])

    const outcome = await runCli(['apply', planFile, batch, '--force'])

    expect(outcome.status).toBe(1)
    expect(outcome.stderr).toContain('commands.1.wall.vertices')
    expect(await readFile(planFile, 'utf-8')).toBe(before)
  })

  it('rejects a value the schema would quietly repair, and a field it would drop', async () => {
    const before = await readFile(planFile, 'utf-8')
    const batch = await writeBatch('typos.json', [
      {
        type: 'updateCircuit',
        circuitId: 'circuit-1',
        circuit: { ...makeCircuit(), voltage_v: 999 },
      },
      { type: 'addWall', wall: { ...makeWall({ id: 'w2' }), thickness: 6 } },
    ])

    const outcome = await runCli(['apply', planFile, batch, '--force'])

    expect(outcome.status).toBe(1)
    expect(outcome.stderr).toContain('commands.0.circuit.voltage_v: 999 is not allowed')
    expect(outcome.stderr).toContain('commands.1.wall.thickness: is not a field of this command')
    expect(await readFile(planFile, 'utf-8')).toBe(before)
  })

  it('refuses a batch that would leave an element on a wall that does not exist', async () => {
    const before = await readFile(planFile, 'utf-8')
    const stray = makeDevice({
      id: 'stray',
      attachment: { wall_id: 'missing', segment_index: 0, t: 10, side: 'left' },
    })
    const batch = await writeBatch('stray.json', [{ type: 'addDevice', device: stray }])

    const outcome = await runCli(['apply', planFile, batch, '--force'])

    expect(outcome.status).toBe(1)
    expect(outcome.stderr).toContain('nothing was saved')
    expect(await readFile(planFile, 'utf-8')).toBe(before)
  })

  it('shows every element with its id', async () => {
    const outcome = await runCli(['show', planFile])

    expect(outcome.status).toBe(0)
    expect(outcome.stdout).toContain('Plan "Room"')
    expect(outcome.stdout).toContain('wall-1  3.5" center open  (0, 0) -> (120, 0)')
    expect(outcome.stdout).toContain('outlet  Outlet on wall-1 segment 0 at 60" left')
    expect(outcome.stdout).toContain('feed  panel -> outlet on circuit-1')
  })

  it('accepts an anchored dimension end, and shows it where its wall now puts it (spec S8)', async () => {
    const batch = await writeBatch('dimension.json', [
      {
        type: 'addDimension',
        dimension: {
          id: 'span',
          p1: { x: 0, y: 40 },
          p2: { x: 0, y: 0 },
          anchor2: { kind: 'vertex', wall_id: 'wall-1', vertex_index: 1 },
        },
      },
      {
        type: 'updateWall',
        wallId: 'wall-1',
        wall: makeWall({
          vertices: [
            { x: 0, y: 0 },
            { x: 150, y: 0 },
          ],
        }),
      },
    ])

    expect((await runCli(['apply', planFile, batch, '--force'])).status).toBe(0)
    const outcome = await runCli(['show', planFile])

    expect(outcome.stdout).toContain('span  (0, 40) free -> (150, 0) on wall-1 vertex 1')
  })

  it('accepts dimension ends on the face corners of a bend, and names them (spec S8)', async () => {
    const corner = { kind: 'face_corner', wall_id: 'wall-1', vertex_index: 1, side: 'left' }
    const batch = await writeBatch('corner.json', [
      {
        type: 'updateWall',
        wallId: 'wall-1',
        wall: makeWall({
          thickness_in: 4,
          vertices: [
            { x: 0, y: 0 },
            { x: 150, y: 0 },
            { x: 150, y: 80 },
          ],
        }),
      },
      {
        type: 'addDimension',
        dimension: {
          id: 'span',
          p1: { x: 0, y: 0 },
          p2: { x: 1, y: 0 },
          anchor1: corner,
          anchor2: { ...corner, side: 'right', bevel_end: 'departing' },
        },
      },
    ])

    expect((await runCli(['apply', planFile, batch, '--force'])).status).toBe(0)
    const outcome = await runCli(['show', planFile])

    expect(outcome.stdout).toContain(
      'span  (152, -2) on wall-1 bend 1 left corner -> (148, 2) on wall-1 bend 1 right corner (departing)',
    )
  })

  it('adds and rotates a label, a bare one staying horizontal, and shows the rotation (spec S7)', async () => {
    const add = await writeBatch('label.json', [
      { type: 'addLabel', label: { id: 'hall', position: { x: 10, y: 20 }, text: 'Hall' } },
      {
        type: 'addLabel',
        label: { id: 'bed', position: { x: 50, y: 20 }, text: 'Bed', rotation_deg: 90 },
      },
    ])
    const turn = await writeBatch('turn.json', [
      {
        type: 'updateLabel',
        labelId: 'hall',
        label: { id: 'hall', position: { x: 10, y: 20 }, text: 'Hall', rotation_deg: -30 },
      },
    ])

    expect((await runCli(['apply', planFile, add, '--force'])).status).toBe(0)
    const afterAdd = await readPlanFileDocument(planFile)
    expect(afterAdd.labels.map((label) => label.rotation_deg)).toEqual([0, 90])

    expect((await runCli(['apply', planFile, turn, '--force'])).status).toBe(0)
    const shown = await runCli(['show', planFile])
    expect(shown.stdout).toContain('hall  "Hall" at (10, 20) rotated -30 deg')
    expect(shown.stdout).toContain('bed  "Bed" at (50, 20) rotated 90 deg')
  })

  it('shows the plan as JSON for scripts', async () => {
    const outcome = await runCli(['show', planFile, '--json'])

    const shown: unknown = JSON.parse(outcome.stdout)
    expect(shown).toMatchObject({ name: 'Room', revision: null, document: { walls: [makeWall()] } })
  })

  it('validates the circuits and lists what it finds', async () => {
    const batch = await writeBatch('unwire.json', [{ type: 'removeWire', wireId: 'feed' }])
    await runCli(['apply', planFile, batch, '--force'])

    const outcome = await runCli(['validate', planFile])

    expect(outcome.status).toBe(0)
    expect(outcome.stdout).toContain('Devices on no circuit: outlet.')
  })

  it('reports what a shortened wall can no longer hold, without failing (spec §4.2)', async () => {
    const shortFile = path.join(directory, 'short.json')
    await writePlanFile(
      shortFile,
      'Short',
      makeDocument({
        walls: [
          makeWall({
            vertices: [
              { x: 0, y: 0 },
              { x: 40, y: 0 },
            ],
          }),
        ],
        openings: [
          makeOpening({ id: 'door', t: 60 }),
          makeOpening({ id: 'bay', kind: 'window', t: 20, width_in: 72 }),
        ],
        devices: [makeDevice({ id: 'outlet' })],
        dimensions: [
          makeDimension({
            id: 'dim',
            anchor1: { kind: 'segment', wall_id: 'wall-1', segment_index: 0, t: 50, side: null },
          }),
        ],
      }),
    )

    const outcome = await runCli(['validate', shortFile])
    const json = await runCli(['validate', shortFile, '--json'])

    expect(outcome.status).toBe(0)
    expect(outcome.stdout).toContain(
      'Door door is drawn at 24" on wall-1 segment 0, not at its stored 60": the segment is 40" long.',
    )
    expect(outcome.stdout).toContain(
      'Window bay is 72" wide and does not fit wall-1 segment 0, which is 40" long.',
    )
    expect(outcome.stdout).toContain('Outlet outlet is drawn at 40" on wall-1 segment 0')
    expect(outcome.stdout).toContain('Dimension dim (end 1) is drawn at 40" on wall-1 segment 0')
    expect(json.status).toBe(0)
    expect(JSON.parse(json.stdout)).toMatchObject({
      clampedAttachments: [
        { target: { kind: 'opening', id: 'door' }, problem: 'clamped' },
        { target: { kind: 'opening', id: 'bay' }, problem: 'does_not_fit' },
        { target: { kind: 'device', id: 'outlet' }, problem: 'clamped' },
        { target: { kind: 'dimension', id: 'dim', end: 1 }, problem: 'clamped' },
      ],
    })
  })

  it('creates an empty plan file the editor can import, and never overwrites one', async () => {
    const newFile = path.join(directory, 'new.json')

    const created = await runCli(['create', 'Basement', '--out', newFile])
    const again = await runCli(['create', 'Basement', '--out', newFile])

    expect(created.status).toBe(0)
    expect(created.stdout).toBe(newFile)
    expect(await readPlanFileDocument(newFile)).toEqual(
      makeDocument({ thickness_presets_in: expect.any(Array) }),
    )
    expect(again.status).toBe(1)
    expect(again.stderr).toContain('already exists')
  })

  describe('checking a batch against its base', () => {
    /** Saves what `show --json` prints, as a batch's author would before writing it. */
    async function saveBase(name = 'base.json'): Promise<string> {
      const baseFile = path.join(directory, name)
      await writeFile(baseFile, (await runCli(['show', planFile, '--json'])).stdout, 'utf-8')
      return baseFile
    }

    /** Edits the plan the way the editor would while the batch is being written. */
    async function editMeanwhile(change: Partial<PlanDocument>): Promise<void> {
      await writePlanFile(planFile, 'Room', {
        ...(await readPlanFileDocument(planFile)),
        ...change,
      })
    }

    const relabel = [
      {
        type: 'updateDevice',
        deviceId: 'outlet',
        device: makeDevice({ id: 'outlet', label: 'Counter' }),
      },
    ]

    it('refuses a batch given neither a base nor --force, and leaves the plan alone', async () => {
      const before = await readFile(planFile, 'utf-8')
      const batch = await writeBatch('relabel.json', relabel)

      const outcome = await runCli(['apply', planFile, batch])

      expect(outcome.status).toBe(1)
      expect(outcome.stderr).toContain('--base <file>')
      expect(outcome.stderr).toContain('--force')
      expect(await readFile(planFile, 'utf-8')).toBe(before)
    })

    it('applies over edits made elsewhere since the base, and keeps them', async () => {
      const base = await saveBase()
      const batch = await writeBatch('relabel.json', relabel)
      await editMeanwhile({ openings: [makeOpening({ id: 'door', t: 30, width_in: 36 })] })

      const outcome = await runCli(['apply', planFile, batch, '--base', base])

      expect(outcome.status).toBe(0)
      expect(outcome.stdout).toContain(
        'Base: 1 element changed since, none that this batch edits or builds on.',
      )
      const saved = await readPlanFileDocument(planFile)
      expect(saved.devices.find((device) => device.id === 'outlet')?.label).toBe('Counter')
      expect(saved.openings[0].width_in).toBe(36)
    })

    it('refuses a batch that would overwrite an edit made since its base, saving nothing', async () => {
      const base = await saveBase()
      const batch = await writeBatch('relabel.json', relabel)
      await editMeanwhile({
        devices: [
          makeDevice({ id: 'panel', type: 'panel', attachment: null, position: { x: 0, y: 40 } }),
          makeDevice({ id: 'outlet', notes: 'GFCI' }),
        ],
      })
      const before = await readFile(planFile, 'utf-8')

      const outcome = await runCli(['apply', planFile, batch, '--base', base])

      expect(outcome.status).toBe(1)
      expect(outcome.stderr).toContain('devices outlet: edited since the base')
      expect(outcome.stderr).toContain('nothing was saved')
      expect(await readFile(planFile, 'utf-8')).toBe(before)
    })

    it('refuses an undo once what it reverts was edited again', async () => {
      const base = await saveBase()
      const batch = await writeBatch('relabel.json', relabel)
      const inverse = path.join(directory, 'undo.json')
      await runCli(['apply', planFile, batch, '--base', base, '--inverse-out', inverse])
      await editMeanwhile({
        devices: [
          makeDevice({ id: 'panel', type: 'panel', attachment: null, position: { x: 0, y: 40 } }),
          makeDevice({ id: 'outlet', label: 'Island' }),
        ],
      })

      const undone = await runCli(['apply', planFile, inverse])
      const doubled = await runCli(['apply', planFile, inverse, '--base', base])

      expect(undone.status).toBe(1)
      expect(undone.stderr).toContain('devices outlet: edited since the base')
      expect(doubled.stderr).toContain('carries its own base; leave out --base')
    })

    it('changes a default load without changing the circuit, and undoes it exactly', async () => {
      const before = await readPlanFileDocument(planFile)
      const base = await saveBase()
      const batch = await writeBatch('default.json', [
        { type: 'setDeviceDefaultLoad', deviceType: 'outlet', loadW: 100 },
      ])
      const inverse = path.join(directory, 'undo.json')

      const outcome = await runCli([
        ...['apply', planFile, batch, '--base', base],
        ...['--inverse-out', inverse],
      ])

      expect(outcome.stdout).toContain('setDeviceDefaultLoad outlet 100 W')
      expect((await readPlanFileDocument(planFile)).catalog_defaults).toEqual({ outlet: 100 })
      expect((await runCli(['show', planFile])).stdout).toContain('load 180 W')

      expect((await runCli(['apply', planFile, inverse])).status).toBe(0)
      expect(await readPlanFileDocument(planFile)).toEqual(before)
    })

    it('applies a default load to the existing devices when asked', async () => {
      const batch = await writeBatch('default.json', [
        { type: 'setDeviceDefaultLoad', deviceType: 'outlet', loadW: 100 },
        { type: 'applyDeviceDefaultLoad', deviceType: 'outlet', fromLoadW: 180 },
      ])

      await runCli(['apply', planFile, batch, '--base', await saveBase()])

      expect((await runCli(['show', planFile])).stdout).toContain('load 100 W')
    })

    it.each([-5, '100', undefined])(
      'rejects %j as a default load, and an unknown type',
      async (loadW) => {
        const batch = await writeBatch('bad.json', [
          { type: 'setDeviceDefaultLoad', deviceType: 'outlet', loadW },
          { type: 'setDeviceDefaultLoad', deviceType: 'toaster', loadW: 100 },
        ])

        const outcome = await runCli(['apply', planFile, batch, '--force'])

        expect(outcome.status).toBe(1)
        expect(outcome.stderr).toContain('commands.0.loadW')
        expect(outcome.stderr).toContain('commands.1.deviceType')
      },
    )
  })

  it('explains an unreadable plan file', async () => {
    const outcome = await runCli(['show', path.join(directory, 'missing.json')])

    expect(outcome.status).toBe(1)
    expect(outcome.stderr).toContain('Cannot read the plan file')
  })
})

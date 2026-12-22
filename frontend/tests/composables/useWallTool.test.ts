import { describe, expect, it } from 'vitest'
import { ref } from 'vue'
import type { Ref } from 'vue'

import { applyBatch, executeCommand } from '@/engine/planEngine'
import { useSnapping } from '@/composables/useSnapping'
import { useWallTool } from '@/composables/useWallTool'
import type { UseWallToolReturn } from '@/composables/useWallTool'
import type { Joint, Point, Wall } from '@/types/plan'
import { resolveWallNetwork, violations } from '@/utils/geometry'
import type { GuideLine } from '@/utils/geometry'
import { makeDocument, makeWall } from '../helpers/planFactory'

interface Harness {
  tool: UseWallToolReturn
  committed: Wall[]
  /** Joints emitted alongside each committed wall, in commit order. */
  committedJoints: Joint[][]
  hasClosedLoop: Ref<boolean>
}

interface HarnessOverrides {
  walls?: Wall[]
  /** Relations between those walls, which decide the corners their surfaces make. */
  joints?: Joint[]
  /** Supplies the resolved network, making the walls' surfaces snappable. */
  surfaces?: boolean
  grid?: boolean
  angle?: boolean
  wallSnaps?: boolean
  /** Custom S9 guides, already resolved to world lines. */
  guides?: GuideLine[]
  presetsIn?: readonly number[]
  hasClosedLoop?: boolean
  onAutoPreset?: (thicknessIn: number) => void
}

/** Wall tool over an in-memory snap engine (pixelsPerInch 1 → threshold 10"). */
function makeTool(overrides: HarnessOverrides = {}): Harness {
  const walls: Ref<readonly Wall[]> = ref(overrides.walls ?? [])
  const network = ref(resolveWallNetwork(walls.value, overrides.joints ?? []))
  const snapping = useSnapping({
    walls,
    network: overrides.surfaces === true ? network : undefined,
    guideLines: ref<readonly GuideLine[]>(overrides.guides ?? []),
    pixelsPerInch: ref(1),
    settings: {
      grid: ref(overrides.grid ?? true),
      angle: ref(overrides.angle ?? true),
      walls: ref(overrides.wallSnaps ?? true),
    },
  })
  const committed: Wall[] = []
  const committedJoints: Joint[][] = []
  const hasClosedLoop = ref(overrides.hasClosedLoop ?? false)
  const tool = useWallTool({
    snapping,
    walls,
    network,
    presetsIn: ref<readonly number[]>(overrides.presetsIn ?? []),
    hasClosedLoop,
    onAutoPreset: overrides.onAutoPreset,
    commit: (wall, joints) => {
      committed.push(wall)
      committedJoints.push(joints)
    },
  })
  return { tool, committed, committedJoints, hasClosedLoop }
}

/** Draws and closes a rectangle-ish loop via the close-loop affordance. */
function drawClosedLoop(tool: UseWallToolReturn): void {
  tool.onClick({ x: 0, y: 0 })
  tool.onClick({ x: 240, y: 0 })
  tool.onClick({ x: 240, y: 120 })
  tool.onClick({ x: 1, y: 1 })
}

function type(tool: UseWallToolReturn, text: string): void {
  for (const key of text) tool.handleKey(key)
}

describe('useWallTool drawing', () => {
  it('click, click, Enter commits an open two-vertex wall with the active options', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 100, y: 5 })
    expect(tool.handleKey('Enter')).toBe(true)

    expect(committed).toHaveLength(1)
    const wall = committed[0]
    expect(wall.vertices).toEqual([
      { x: 0, y: 0 },
      { x: 99, y: 0 },
    ])
    expect(wall.closed).toBe(false)
    expect(wall.thickness_in).toBe(3.5)
    expect(wall.reference).toBe('center')
    expect(wall.locked_segments).toEqual([])
    expect(wall.id).toMatch(/[0-9a-f-]{36}/)
    expect(tool.isDrawing.value).toBe(false)
  })

  it('Enter with a single vertex cancels instead of committing', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.handleKey('Enter')
    expect(committed).toHaveLength(0)
    expect(tool.isDrawing.value).toBe(false)
  })

  it('Escape finishes the in-progress chain, committing only the placed vertices', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 120, y: 0 })
    tool.setCursor({ x: 200, y: 0 })
    expect(tool.handleKey('Escape')).toBe(true)
    expect(committed).toHaveLength(1)
    expect(committed[0].vertices).toEqual([
      { x: 0, y: 0 },
      { x: 120, y: 0 },
    ])
    expect(tool.isDrawing.value).toBe(false)
  })

  it('Escape with a single vertex commits nothing and ends drawing', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    expect(tool.handleKey('Escape')).toBe(true)
    expect(committed).toHaveLength(0)
    expect(tool.isDrawing.value).toBe(false)
  })

  it('Escape with no chain in progress is left to the page', () => {
    const { tool } = makeTool()
    expect(tool.handleKey('Escape')).toBe(false)
  })

  it('double-click finishes the chain, dropping the stray duplicate vertex', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 120, y: 2 })
    tool.onClick({ x: 120, y: 2 })
    tool.onDoubleClick()
    expect(committed).toHaveLength(1)
    expect(committed[0].vertices).toEqual([
      { x: 0, y: 0 },
      { x: 120, y: 0 },
    ])
  })

  it('typed exact length places the next vertex at that distance along the snapped direction', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.setCursor({ x: 50, y: 2 })
    type(tool, "10'")
    expect(tool.inputBuffer.value).toBe("10'")
    tool.handleKey('Enter')
    expect(tool.inputBuffer.value).toBe('')
    tool.handleKey('Enter')

    expect(committed).toHaveLength(1)
    expect(committed[0].vertices[1].x).toBeCloseTo(120)
    expect(committed[0].vertices[1].y).toBeCloseTo(0)
  })

  it('Backspace edits the buffer; Escape clears it before finishing the chain', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.setCursor({ x: 50, y: 0 })
    type(tool, '125')
    tool.handleKey('Backspace')
    expect(tool.inputBuffer.value).toBe('12')

    tool.handleKey('Escape')
    expect(tool.inputBuffer.value).toBe('')
    expect(tool.isDrawing.value).toBe(true)

    tool.handleKey('Escape')
    expect(tool.isDrawing.value).toBe(false)
    expect(committed).toHaveLength(0)
  })

  it('an invalid typed length keeps the buffer and places nothing', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.setCursor({ x: 50, y: 0 })
    type(tool, '1/0')
    tool.handleKey('Enter')
    expect(tool.inputBuffer.value).toBe('1/0')
    tool.handleKey('Escape')
    tool.handleKey('Enter')
    expect(committed).toHaveLength(0)
  })

  it('digits are not buffered before the first vertex is placed', () => {
    const { tool } = makeTool()
    expect(tool.handleKey('1')).toBe(false)
    expect(tool.inputBuffer.value).toBe('')
  })

  it('Tab cycles the reference side and the committed wall carries it', () => {
    const { tool, committed } = makeTool()
    expect(tool.handleKey('Tab')).toBe(true)
    expect(tool.reference.value).toBe('left')
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 120, y: 0 })
    tool.handleKey('Enter')
    expect(committed[0].reference).toBe('left')

    tool.handleKey('Tab')
    expect(tool.reference.value).toBe('right')
    tool.handleKey('Tab')
    expect(tool.reference.value).toBe('center')
  })

  it('clicking the chain start closes the loop with an auto-square corner', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 240, y: 0 })
    tool.onClick({ x: 240, y: 120 })
    tool.onClick({ x: 1, y: 1 })

    // Heading from (240,120) to the start snaps to the 225° diagonal; the
    // auto-square corner is its intersection with the x-axis arrival line.
    expect(committed).toHaveLength(1)
    const wall = committed[0]
    expect(wall.closed).toBe(true)
    expect(wall.vertices).toHaveLength(4)
    expect(wall.vertices[3].x).toBeCloseTo(120)
    expect(wall.vertices[3].y).toBeCloseTo(0)
    expect(tool.isDrawing.value).toBe(false)
  })

  it('placing the penultimate vertex snaps it in line with the chain start', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 240, y: 0 })
    tool.onClick({ x: 240, y: 120 })
    // 3" short of lining up with the start: alignment pulls it to x=0, so the
    // close needs no correction at all.
    tool.onClick({ x: 3, y: 121 })
    tool.onClick({ x: 1, y: 1 })

    expect(committed).toHaveLength(1)
    const wall = committed[0]
    expect(wall.closed).toBe(true)
    expect(wall.vertices).toHaveLength(4)
    expect(wall.vertices[3].x).toBeCloseTo(0)
    expect(wall.vertices[3].y).toBeCloseTo(120)
  })

  it('closing nudges a slightly misaligned chain end onto the start alignment line', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 240, y: 0 })
    tool.onClick({ x: 240, y: 120 })
    tool.setAlt(true)
    tool.onClick({ x: 2, y: 120 })
    tool.setAlt(false)
    tool.onClick({ x: 1, y: 1 })

    // The 2" misalignment slides away along the final segment instead of
    // spawning an auto-square micro-stub.
    expect(committed).toHaveLength(1)
    const wall = committed[0]
    expect(wall.closed).toBe(true)
    expect(wall.vertices).toHaveLength(4)
    expect(wall.vertices[3].x).toBeCloseTo(0)
    expect(wall.vertices[3].y).toBeCloseTo(120)
  })

  it('the aligned close nudge applies even with angle snapping off', () => {
    const { tool, committed } = makeTool({ angle: false, grid: false })
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 240, y: 0 })
    tool.onClick({ x: 240, y: 120 })
    tool.setAlt(true)
    tool.onClick({ x: 2, y: 120 })
    tool.setAlt(false)
    tool.onClick({ x: 1, y: 1 })

    expect(committed).toHaveLength(1)
    expect(committed[0].vertices).toHaveLength(4)
    expect(committed[0].vertices[3].x).toBeCloseTo(0)
    expect(committed[0].vertices[3].y).toBeCloseTo(120)
  })

  it('Alt-clicking the chain start closes with a direct segment instead', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 240, y: 0 })
    tool.onClick({ x: 240, y: 200 })
    tool.setAlt(true)
    tool.onClick({ x: 1, y: 1 })

    expect(committed).toHaveLength(1)
    expect(committed[0].closed).toBe(true)
    expect(committed[0].vertices).toHaveLength(3)
  })

  it('starting on a projection snap records a start T-junction on the new wall', () => {
    const host = makeWall({
      id: 'host',
      vertices: [
        { x: 0, y: 0 },
        { x: 0, y: 240 },
      ],
    })
    const { tool, committed, committedJoints } = makeTool({ walls: [host] })
    tool.onClick({ x: 2, y: 100 })
    tool.onClick({ x: 150, y: 100 })
    tool.handleKey('Enter')

    expect(committed[0].vertices[0]).toEqual({ x: 0, y: 100 })
    // Only the host segment is recorded: where along it is the endpoint's own
    // position, and storing that twice invites the two to disagree.
    expect(committedJoints[0]).toEqual([
      {
        id: expect.any(String),
        kind: 'tee',
        end: { wall_id: committed[0].id, end: 'start' },
        host: { wall_id: 'host', segment_index: 0 },
      },
    ])
  })

  it('ending on a projection snap terminates the chain and records an end T-junction', () => {
    const host = makeWall({
      id: 'host',
      vertices: [
        { x: 0, y: 0 },
        { x: 0, y: 240 },
      ],
    })
    const { tool, committed, committedJoints } = makeTool({ walls: [host] })
    tool.onClick({ x: 60, y: 60 })
    tool.onClick({ x: 2, y: 60 })

    // Landing on the host wall commits the chain right away — no Enter.
    expect(committed).toHaveLength(1)
    expect(committed[0].closed).toBe(false)
    expect(committed[0].vertices[1]).toEqual({ x: 0, y: 60 })
    expect(committedJoints[0]).toEqual([
      {
        id: expect.any(String),
        kind: 'tee',
        end: { wall_id: committed[0].id, end: 'end' },
        host: { wall_id: 'host', segment_index: 0 },
      },
    ])
    expect(tool.isDrawing.value).toBe(false)
  })

  it('clicking an existing wall endpoint terminates the chain', () => {
    const host = makeWall({
      vertices: [
        { x: 0, y: 0 },
        { x: 0, y: 240 },
      ],
    })
    const { tool, committed } = makeTool({ walls: [host] })
    tool.onClick({ x: 60, y: 0 })
    tool.onClick({ x: 2, y: 3 })

    expect(committed).toHaveLength(1)
    expect(committed[0].vertices).toEqual([
      { x: 60, y: 0 },
      { x: 0, y: 0 },
    ])
    expect(tool.isDrawing.value).toBe(false)
  })

  it('clicking on a custom guide places a vertex without terminating the chain', () => {
    const guide: GuideLine = { guideId: 'g1', point: { x: 100, y: 0 }, dir: { x: 0, y: 1 } }
    const { tool, committed } = makeTool({ guides: [guide], grid: false, angle: false })
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 103, y: 40 })

    expect(committed).toHaveLength(0)
    expect(tool.isDrawing.value).toBe(true)
  })

  it('starting on a wall does not terminate the chain', () => {
    const host = makeWall({
      vertices: [
        { x: 0, y: 0 },
        { x: 0, y: 240 },
      ],
    })
    const { tool, committed } = makeTool({ walls: [host] })
    tool.onClick({ x: 2, y: 100 })

    expect(committed).toHaveLength(0)
    expect(tool.isDrawing.value).toBe(true)
  })

  it('ending on a wall keeps the snapped angle, landing the junction on the ray crossing', () => {
    const host = makeWall({
      id: 'host',
      vertices: [
        { x: 0, y: 0 },
        { x: 0, y: 240 },
      ],
    })
    const { tool, committed, committedJoints } = makeTool({ walls: [host] })
    tool.onClick({ x: 60, y: 60 })
    // Cursor drifts 3" off the horizontal while reaching for the host wall:
    // the segment must stay horizontal instead of following the cursor.
    tool.onClick({ x: 2, y: 63 })

    expect(committed[0].vertices[1].x).toBeCloseTo(0)
    expect(committed[0].vertices[1].y).toBeCloseTo(60)
    expect(committedJoints[0]).toEqual([
      {
        id: expect.any(String),
        kind: 'tee',
        end: { wall_id: committed[0].id, end: 'end' },
        host: { wall_id: 'host', segment_index: 0 },
      },
    ])
  })

  it('setThickness rejects non-positive values', () => {
    const { tool } = makeTool()
    tool.setThickness(-2)
    tool.setThickness(0)
    expect(tool.thicknessIn.value).toBe(3.5)
    tool.setThickness(12)
    expect(tool.thicknessIn.value).toBe(12)
  })
})

describe('useWallTool preview', () => {
  it('shows the pending silhouette, live length label and angle guide', () => {
    const { tool } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.setCursor({ x: 100, y: 5 })

    const preview = tool.preview.value
    expect(preview).not.toBeNull()
    expect(preview?.point).toEqual({ x: 99, y: 0 })
    expect(preview?.segment).toEqual({ a: { x: 0, y: 0 }, b: { x: 99, y: 0 } })
    expect(preview?.lengthLabel).toBe(`8'3"`)
    expect(preview?.guide?.dir).toEqual({ x: 1, y: 0 })
    expect(preview?.rings.length).toBeGreaterThan(0)
  })

  it('reference "left" grows the preview body to the right of travel (y-down)', () => {
    const { tool } = makeTool()
    tool.setReference('left')
    tool.onClick({ x: 0, y: 0 })
    tool.setCursor({ x: 120, y: 0 })

    const ys = tool.preview.value?.rings.flat().map((p) => p.y) ?? []
    expect(Math.min(...ys)).toBeCloseTo(0)
    expect(Math.max(...ys)).toBeCloseTo(3.5)
  })

  it('keeps the left face tint on the walker-left side for every reference mode (spec S1a)', () => {
    for (const reference of ['center', 'left', 'right'] as const) {
      const { tool } = makeTool()
      tool.setReference(reference)
      tool.onClick({ x: 0, y: 0 })
      tool.setCursor({ x: 120, y: 0 })

      const faces = tool.preview.value?.faces
      expect(faces).not.toBeNull()
      // Drawing east in y-down space: the walker's left face is above (smaller
      // or equal y), the right face below — whatever side the body grows on.
      const leftYs = faces?.left.map((p) => p.y) ?? []
      const rightYs = faces?.right.map((p) => p.y) ?? []
      expect(Math.max(...leftYs)).toBeLessThan(Math.min(...rightYs))
    }
  })

  it('exposes the effective chain, including the auto-squared closing corner', () => {
    const { tool } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 240, y: 0 })
    tool.onClick({ x: 240, y: 120 })
    tool.setCursor({ x: 2, y: 2 })

    const preview = tool.preview.value
    expect(preview?.closePoint).toEqual({ x: 0, y: 0 })
    // Chain = 3 placed vertices + the solved corner + back to the start vertex.
    const chain = preview?.chain ?? []
    expect(chain).toHaveLength(5)
    expect(chain[3].x).toBeCloseTo(120)
    expect(chain[3].y).toBeCloseTo(0)
    expect(chain[4]).toEqual({ x: 0, y: 0 })
  })

  it('shows the endpoint marker before any vertex is placed', () => {
    const host = makeWall({
      vertices: [
        { x: 0, y: 0 },
        { x: 0, y: 240 },
      ],
    })
    const { tool } = makeTool({ walls: [host] })
    tool.setCursor({ x: 3, y: 2 })

    const preview = tool.preview.value
    expect(preview?.marker?.kind).toBe('endpoint')
    expect(preview?.marker?.point).toEqual({ x: 0, y: 0 })
  })

  it('engages the close affordance and previews the auto-squared loop', () => {
    const { tool } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 240, y: 0 })
    tool.onClick({ x: 240, y: 200 })
    tool.setCursor({ x: 1, y: 1 })

    const preview = tool.preview.value
    expect(preview?.closePoint).toEqual({ x: 0, y: 0 })
    // Closed-loop preview renders two rings (outer + inner face).
    expect(preview?.rings).toHaveLength(2)
  })

  it('previews the nudged close silhouette before the click', () => {
    const { tool } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 240, y: 0 })
    tool.onClick({ x: 240, y: 120 })
    tool.setAlt(true)
    tool.onClick({ x: 2, y: 120 })
    tool.setAlt(false)
    tool.setCursor({ x: 1, y: 1 })

    const preview = tool.preview.value
    expect(preview?.closePoint).toEqual({ x: 0, y: 0 })
    expect(preview?.rings).toHaveLength(2)
    // The outer mitre corner at the nudged vertex proves the closing face is
    // exactly vertical — the uncorrected chain end (x=2) cannot produce it.
    const corner = preview?.rings
      .flat()
      .find((p) => Math.abs(p.x + 1.75) < 0.01 && Math.abs(p.y - 121.75) < 0.01)
    expect(corner).toBeDefined()
  })

  it('exposes the alignment guide while drawing toward the start line', () => {
    const { tool } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 240, y: 0 })
    tool.onClick({ x: 240, y: 120 })
    tool.setCursor({ x: 3, y: 121 })

    const preview = tool.preview.value
    expect(preview?.point?.x).toBeCloseTo(0)
    expect(preview?.point?.y).toBeCloseTo(120)
    expect(preview?.alignGuide?.origin).toEqual({ x: 0, y: 0 })
    expect(preview?.alignGuide?.dir.x).toBeCloseTo(0)
    expect(preview?.alignGuide?.dir.y).toBeCloseTo(1)
  })

  it('deactivate clears the chain and cursor without committing', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 120, y: 0 })
    tool.deactivate()
    expect(committed).toHaveLength(0)
    expect(tool.isDrawing.value).toBe(false)
    expect(tool.preview.value).toBeNull()
  })
})

describe('useWallTool smart thickness (spec S1d)', () => {
  const PRESETS = [12, 4.5, 3.5] as const

  it('arming on a plan without a closed loop selects the exterior preset', () => {
    const { tool } = makeTool({ presetsIn: PRESETS })
    tool.arm()
    expect(tool.thicknessIn.value).toBe(12)
  })

  it('arming on a plan with a closed loop selects the interior default (last preset)', () => {
    const { tool } = makeTool({ presetsIn: PRESETS, hasClosedLoop: true })
    tool.arm()
    expect(tool.thicknessIn.value).toBe(3.5)
  })

  it('arming without presets keeps the current thickness', () => {
    const { tool } = makeTool()
    tool.arm()
    expect(tool.thicknessIn.value).toBe(3.5)
  })

  it('closing a loop switches to the interior default for the next wall and announces it', () => {
    const notices: number[] = []
    const { tool, committed } = makeTool({
      presetsIn: PRESETS,
      onAutoPreset: (thicknessIn) => notices.push(thicknessIn),
    })
    tool.arm()
    drawClosedLoop(tool)

    expect(committed).toHaveLength(1)
    expect(committed[0].closed).toBe(true)
    // The wall just drawn keeps the exterior thickness; only the NEXT one changes.
    expect(committed[0].thickness_in).toBe(12)
    expect(tool.thicknessIn.value).toBe(3.5)
    expect(notices).toEqual([3.5])
  })

  it('finishing an open wall never auto-switches the preset', () => {
    const notices: number[] = []
    const { tool } = makeTool({
      presetsIn: PRESETS,
      onAutoPreset: (thicknessIn) => notices.push(thicknessIn),
    })
    tool.arm()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 120, y: 0 })
    tool.handleKey('Enter')

    expect(tool.thicknessIn.value).toBe(12)
    expect(notices).toEqual([])
  })

  it('an explicit pick suppresses the loop-close switch until the tool is re-armed', () => {
    const notices: number[] = []
    const { tool, committed, hasClosedLoop } = makeTool({
      presetsIn: PRESETS,
      onAutoPreset: (thicknessIn) => notices.push(thicknessIn),
    })
    tool.arm()
    tool.setThickness(12)
    drawClosedLoop(tool)

    expect(committed[0].closed).toBe(true)
    expect(tool.thicknessIn.value).toBe(12)
    expect(notices).toEqual([])

    hasClosedLoop.value = true
    tool.arm()
    expect(tool.thicknessIn.value).toBe(3.5)
  })

  it('closing a loop leaves a non-exterior active thickness alone', () => {
    const notices: number[] = []
    const { tool } = makeTool({
      presetsIn: PRESETS,
      hasClosedLoop: true,
      onAutoPreset: (thicknessIn) => notices.push(thicknessIn),
    })
    tool.arm()
    drawClosedLoop(tool)

    expect(tool.thicknessIn.value).toBe(3.5)
    expect(notices).toEqual([])
  })
})

describe('useWallTool ids', () => {
  it('each committed wall gets a distinct uuid', () => {
    const { tool, committed } = makeTool()
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 120, y: 0 })
    tool.handleKey('Enter')
    tool.onClick({ x: 0, y: 60 })
    tool.onClick({ x: 120, y: 60 })
    tool.handleKey('Enter')
    expect(committed).toHaveLength(2)
    expect(committed[0].id).not.toBe(committed[1].id)
  })
})

describe('useWallTool relations', () => {
  const SHELL = makeWall({
    id: 'shell',
    thickness_in: 12,
    vertices: [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
    ],
  })

  it('starting on a wall surface lands the endpoint on the surface and records a T', () => {
    const { tool, committed, committedJoints } = makeTool({ walls: [SHELL], surfaces: true })
    // Aim just outside the shell's lower surface (y = 6), 6" from its spine, and
    // clear of the spine midpoint at x = 100, which is still a point target.
    tool.onClick({ x: 60, y: 8 })
    tool.onClick({ x: 60, y: 120 })
    tool.handleKey('Enter')

    // The stored endpoint is where the wall really ends: on the surface, not 6"
    // inside the shell on its spine.
    expect(committed[0].vertices[0]).toEqual({ x: 60, y: 6 })
    expect(committedJoints[0]).toEqual([
      {
        id: expect.any(String),
        kind: 'tee',
        end: { wall_id: committed[0].id, end: 'start' },
        host: { wall_id: 'shell', segment_index: 0 },
      },
    ])
  })

  it('continues a thicker wall as one wall, its surface flush with the shell', () => {
    // The reported case: a 3.5" partition continuing a 12" shell. Aim at the
    // shell's lower surface terminus (200, 6) and run east.
    const { tool, committed, committedJoints } = makeTool({ walls: [SHELL], surfaces: true })
    tool.onClick({ x: 201, y: 7 })
    tool.onClick({ x: 320, y: 6 })
    tool.handleKey('Enter')

    // A 3.5" wall centred on its spine sits 1.75" from its own surface, so its
    // spine lands there and its lower surface continues the shell's at y = 6.
    expect(committed[0].vertices[0].x).toBeCloseTo(200)
    expect(committed[0].vertices[0].y).toBeCloseTo(6 - 1.75)
    expect(committedJoints[0]).toEqual([
      {
        id: expect.any(String),
        kind: 'flush',
        a: { ref: { wall_id: 'shell', end: 'end' }, side: 'right' },
        b: { ref: { wall_id: committed[0].id, end: 'start' }, side: 'right' },
      },
    ])
  })

  it('shares the other surface when the continuation runs the other way', () => {
    const { tool, committed, committedJoints } = makeTool({ walls: [SHELL], surfaces: true })
    // The same surface, captured at the shell's other end and drawn WEST: the
    // shared surface is now the new wall's left, and the spine still offsets
    // toward the shell's body.
    tool.onClick({ x: -1, y: 7 })
    tool.onClick({ x: -100, y: 6 })
    tool.handleKey('Enter')

    expect(committed[0].vertices[0].y).toBeCloseTo(6 - 1.75)
    const joint = committedJoints[0][0]
    expect(joint.kind).toBe('flush')
    if (joint.kind === 'flush') {
      expect(joint.a.side).toBe('right')
      expect(joint.b.side).toBe('left')
    }
  })

  it('starting at a wall end records a corner naming both ends', () => {
    const { tool, committed, committedJoints } = makeTool({ walls: [SHELL], surfaces: true })
    tool.onClick({ x: 199, y: 1 })
    tool.onClick({ x: 200, y: 120 })
    tool.handleKey('Enter')

    expect(committed[0].vertices[0]).toEqual({ x: 200, y: 0 })
    expect(committedJoints[0]).toEqual([
      {
        id: expect.any(String),
        kind: 'corner',
        ends: [
          { wall_id: 'shell', end: 'end' },
          { wall_id: committed[0].id, end: 'start' },
        ],
        rule: 'miter',
      },
    ])
  })
})

describe('useWallTool colour (spec S1f)', () => {
  it('commits walls without a colour by default, so each takes its role default', () => {
    const { tool, committed } = makeTool()

    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 120, y: 0 })
    tool.handleKey('Enter')

    expect(committed[0].color).toBeNull()
  })

  it('gives every wall drawn after a pick that colour, until it is cleared', () => {
    const { tool, committed } = makeTool()

    tool.setColor('#b91c1c')
    tool.onClick({ x: 0, y: 0 })
    tool.onClick({ x: 120, y: 0 })
    tool.handleKey('Enter')
    tool.onClick({ x: 0, y: 60 })
    tool.onClick({ x: 120, y: 60 })
    tool.handleKey('Enter')
    tool.setColor(null)
    tool.onClick({ x: 0, y: 120 })
    tool.onClick({ x: 120, y: 120 })
    tool.handleKey('Enter')

    expect(committed.map((wall) => wall.color)).toEqual(['#b91c1c', '#b91c1c', null])
  })
})

describe('useWallTool placement by offset (spec S2a)', () => {
  /** A 20' host on the x axis, 6" centred (faces y = ±3), crossed by a 4" partition at x = 48. */
  const HOST = makeWall({
    id: 'host',
    thickness_in: 6,
    vertices: [
      { x: 0, y: 0 },
      { x: 240, y: 0 },
    ],
  })
  const PARTITION = makeWall({
    id: 'partition',
    thickness_in: 4,
    vertices: [
      { x: 48, y: -60 },
      { x: 48, y: 60 },
    ],
  })

  /** Hovers the host's lower surface at x = 150, clear of its midpoint. */
  function hoverHost(): Harness {
    const harness = makeTool({ walls: [HOST, PARTITION], surfaces: true })
    harness.tool.setCursor({ x: 150, y: 4 })
    return harness
  }

  it('shows the live offsets along the host before the first click, from the near face of the wall to draw', () => {
    const { tool } = hoverHost()

    const chips = tool.preview.value?.chips ?? []
    // Partition face x=50 to the new wall's near face 150 - 1.75; host end x=240 to 151.75.
    expect(chips.map((chip) => [chip.side, chip.distanceIn, chip.active])).toEqual([
      ['left', expect.closeTo(98.25), true],
      ['right', expect.closeTo(88.25), false],
    ])
  })

  it('places the first vertex at a typed offset on Enter and records the T', () => {
    const { tool, committed, committedJoints } = hoverHost()

    type(tool, "5'")
    expect(tool.handleKey('Enter')).toBe(true)
    tool.onClick({ x: 111.75, y: 100 })
    tool.handleKey('Enter')

    // Near face 60" from the partition face: reference line at 50 + 60 + 1.75.
    expect(committed[0].vertices[0]).toEqual({ x: 111.75, y: 3 })
    expect(committedJoints[0]).toEqual([
      expect.objectContaining({ kind: 'tee', host: { wall_id: 'host', segment_index: 0 } }),
    ])
  })

  it('switches the typed side with Tab while the offsets show, leaving the reference side alone', () => {
    const { tool } = hoverHost()

    expect(tool.handleKey('Tab')).toBe(true)
    expect(tool.reference.value).toBe('center')
    type(tool, '24')
    tool.handleKey('Enter')

    expect(tool.preview.value?.vertices).toEqual([{ x: 214.25, y: 3 }])
  })

  it('freezes the pending point while an offset is typed; Escape clears it and lets go', () => {
    const { tool } = hoverHost()

    tool.handleKey('6')
    tool.setCursor({ x: 200, y: 4 })
    expect(tool.preview.value?.point).toEqual({ x: 150, y: 3 })
    expect(tool.preview.value?.chipsLocked).toBe(true)

    expect(tool.handleKey('Escape')).toBe(true)
    expect(tool.inputBuffer.value).toBe('')
    expect(tool.preview.value?.point).toEqual({ x: 200, y: 3 })
  })

  it('cycles a chip between near face, reference line and far face, and types against that anchor', () => {
    const { tool } = hoverHost()

    tool.cycleChipAnchor('left')
    const chip = tool.preview.value?.chips.find((candidate) => candidate.side === 'left')
    expect(chip?.anchor).toBe('reference')
    expect(chip?.distanceIn).toBeCloseTo(100)
    expect(chip?.label).toContain('ref')

    type(tool, '60')
    tool.handleKey('Enter')
    expect(tool.preview.value?.vertices).toEqual([{ x: 110, y: 3 }])
  })

  it('cycles the active chip anchor from the keyboard with A', () => {
    const { tool } = hoverHost()

    expect(tool.handleKey('a')).toBe(true)
    expect(tool.handleKey('a')).toBe(true)

    const chip = tool.preview.value?.chips.find((candidate) => candidate.side === 'left')
    expect(chip?.anchor).toBe('far')
    expect(chip?.distanceIn).toBeCloseTo(101.75)
  })

  it('refuses an offset that would land past the host segment, keeping the buffer', () => {
    const { tool } = hoverHost()

    type(tool, '300')
    tool.handleKey('Enter')

    expect(tool.isDrawing.value).toBe(false)
    expect(tool.inputBuffer.value).toBe('300')
  })

  it('once the chain has started, digits drive the length and Tab the reference side again', () => {
    const { tool } = hoverHost()
    tool.onClick({ x: 150, y: 4 })
    tool.setCursor({ x: 150, y: 80 })

    expect(tool.preview.value?.chips).toEqual([])
    tool.handleKey('Tab')
    expect(tool.reference.value).toBe('left')
    type(tool, '24')
    tool.handleKey('Enter')
    expect(tool.preview.value?.vertices).toEqual([
      { x: 150, y: 3 },
      { x: 150, y: 27 },
    ])
  })

  it('shows no offsets away from a host', () => {
    const { tool } = makeTool({ walls: [HOST, PARTITION], surfaces: true })
    tool.setCursor({ x: 150, y: 80 })

    expect(tool.preview.value?.chips).toEqual([])
    expect(tool.handleKey('1')).toBe(false)
  })
})

describe('useWallTool at a face corner of a bend (spec S3a)', () => {
  /** East then south, 12" thick: outer corner at (206, -6), inner at (194, 6). */
  const bend = (thicknessIn: number, dx = 0, dy = 0): Wall =>
    makeWall({
      id: 'bend',
      thickness_in: thicknessIn,
      vertices: [
        { x: dx, y: dy },
        { x: 200 + dx, y: dy },
        { x: 200 + dx, y: 150 + dy },
      ],
    })

  /** Starts at `from`, runs to `to`, and returns what was committed. */
  function draw(from: Point, to: Point): { wall: Wall; joints: Joint[] } {
    const { tool, committed, committedJoints } = makeTool({
      walls: [bend(12)],
      surfaces: true,
      grid: false,
    })
    tool.onClick(from)
    tool.onClick(to)
    tool.handleKey('Enter')
    return { wall: committed[0], joints: committedJoints[0] }
  }

  /** The drawn wall's start after the host wall is replaced by `host`. */
  function startAfter(drawn: { wall: Wall; joints: Joint[] }, host: Wall): Point | undefined {
    const document = makeDocument({ walls: [bend(12), drawn.wall], joints: drawn.joints })
    const result = executeCommand(document, { type: 'updateWall', wallId: 'bend', wall: host })
    return result.document.walls.find((wall) => wall.id === drawn.wall.id)?.vertices[0]
  }

  it.each([
    ['outer corner, drawn north', { x: 208, y: -8 }, { x: 206, y: -100 }, { x: 206, y: -6 }, 0],
    ['outer corner, drawn east', { x: 208, y: -8 }, { x: 320, y: -6 }, { x: 206, y: -6 }, 1],
    ['inner corner, drawn south', { x: 191, y: 8 }, { x: 194, y: 100 }, { x: 194, y: 6 }, 0],
    ['inner corner, drawn west', { x: 191, y: 8 }, { x: 50, y: 6 }, { x: 194, y: 6 }, 1],
  ] as const)('records a T on the segment it butts against: %s', (_name, from, to, at, segment) => {
    const { wall, joints } = draw(from, to)

    expect(wall.vertices[0].x).toBeCloseTo(at.x)
    expect(wall.vertices[0].y).toBeCloseTo(at.y)
    expect(joints).toEqual([
      {
        id: expect.any(String),
        kind: 'tee',
        end: { wall_id: wall.id, end: 'start' },
        host: { wall_id: 'bend', segment_index: segment },
      },
    ])
    expect(violations([bend(12), wall], joints)).toEqual([])
  })

  it('ends the chain on the corner and records the T at that end', () => {
    const { tool, committed, committedJoints } = makeTool({
      walls: [bend(12)],
      surfaces: true,
      grid: false,
    })
    tool.onClick({ x: 194, y: 100 })
    tool.onClick({ x: 192, y: 8 })

    expect(committed).toHaveLength(1)
    expect(committed[0].vertices[1].x).toBeCloseTo(194)
    expect(committed[0].vertices[1].y).toBeCloseTo(6)
    expect(committedJoints[0].at(-1)).toMatchObject({
      kind: 'tee',
      end: { end: 'end' },
      host: { wall_id: 'bend', segment_index: 0 },
    })
  })

  it('stays a free point when the wall runs back through the body', () => {
    const { wall, joints } = draw({ x: 191, y: 8 }, { x: 294, y: -94 })

    expect(wall.vertices[0].x).toBeCloseTo(194)
    expect(wall.vertices[0].y).toBeCloseTo(6)
    expect(joints).toEqual([])
  })

  it('follows the surface it stands on when the host moves across it or thickens', () => {
    const drawn = draw({ x: 191, y: 8 }, { x: 194, y: 100 })

    const moved = startAfter(drawn, bend(12, 0, 10))
    expect(moved?.x).toBeCloseTo(194)
    expect(moved?.y).toBeCloseTo(16)

    const thicker = startAfter(drawn, bend(16))
    expect(thicker?.x).toBeCloseTo(194)
    expect(thicker?.y).toBeCloseTo(8)
  })

  it('keeps its place along that surface when the host slides lengthwise', () => {
    const slid = startAfter(draw({ x: 191, y: 8 }, { x: 194, y: 100 }), bend(12, 10, 0))

    expect(slid?.x).toBeCloseTo(194)
    expect(slid?.y).toBeCloseTo(6)
  })
})

describe('useWallTool at the corner between two separate walls (spec S3a)', () => {
  /** 'a' runs east and 'b' south from its end: outer corner at (206, -6), inner at (194, 6). */
  const a = (thicknessIn = 12, dy = 0): Wall =>
    makeWall({
      id: 'a',
      thickness_in: thicknessIn,
      vertices: [
        { x: 0, y: dy },
        { x: 200, y: dy },
      ],
    })
  const b = (thicknessIn = 12, dx = 0): Wall =>
    makeWall({
      id: 'b',
      thickness_in: thicknessIn,
      vertices: [
        { x: 200 + dx, y: 0 },
        { x: 200 + dx, y: 150 },
      ],
    })
  const CORNER: Joint = {
    id: 'corner:a:end|b:start',
    kind: 'corner',
    ends: [
      { wall_id: 'a', end: 'end' },
      { wall_id: 'b', end: 'start' },
    ],
    rule: 'miter',
  }

  function draw(
    from: Point,
    to: Point,
    walls = [a(), b()],
    joints: Joint[] = [CORNER],
    freeAngle = false,
  ): { wall: Wall; joints: Joint[] } {
    const { tool, committed, committedJoints } = makeTool({
      walls,
      joints,
      surfaces: true,
      grid: false,
      angle: !freeAngle,
    })
    tool.onClick(from)
    tool.onClick(to)
    tool.handleKey('Enter')
    return { wall: committed[0], joints: committedJoints[0] }
  }

  /** Each host edit as its own gesture, after the drawn wall was added to the plan. */
  function verticesAfter(drawn: { wall: Wall; joints: Joint[] }, ...hosts: Wall[]): Point[] {
    const before = makeDocument({
      walls: [b(), a(), drawn.wall],
      joints: [CORNER, ...drawn.joints],
    })
    const after = hosts.reduce(
      (document, wall) =>
        applyBatch(document, [{ type: 'updateWall', wallId: wall.id, wall }]).document,
      before,
    )
    return after.walls.find((wall) => wall.id === drawn.wall.id)?.vertices ?? []
  }

  it.each([
    ['outer corner, drawn north', { x: 208, y: -8 }, { x: 206, y: -100 }, { x: 206, y: -6 }, 'a'],
    ['outer corner, drawn east', { x: 208, y: -8 }, { x: 320, y: -6 }, { x: 206, y: -6 }, 'b'],
    [
      'outer corner, drawn north-west',
      { x: 208, y: -8 },
      { x: 106, y: -106 },
      { x: 206, y: -6 },
      'a',
    ],
    [
      'outer corner, drawn south-east',
      { x: 208, y: -8 },
      { x: 306, y: 94 },
      { x: 206, y: -6 },
      'b',
    ],
    ['inner corner, drawn south', { x: 191, y: 8 }, { x: 194, y: 100 }, { x: 194, y: 6 }, 'a'],
    ['inner corner, drawn west', { x: 191, y: 8 }, { x: 50, y: 6 }, { x: 194, y: 6 }, 'b'],
  ] as const)('records a T on the wall it faces most squarely: %s', (_name, from, to, at, host) => {
    const { wall, joints } = draw(from, to)

    expect(wall.vertices[0].x).toBeCloseTo(at.x)
    expect(wall.vertices[0].y).toBeCloseTo(at.y)
    expect(joints).toEqual([
      {
        id: expect.any(String),
        kind: 'tee',
        end: { wall_id: wall.id, end: 'start' },
        host: { wall_id: host, segment_index: 0 },
      },
    ])
    expect(violations([a(), b(), wall], joints)).toEqual([])
  })

  it('names the segment that ends at the corner, whichever way the walls were drawn', () => {
    const longA = makeWall({
      ...a(),
      vertices: [
        { x: 0, y: -90 },
        { x: 0, y: 0 },
        { x: 200, y: 0 },
      ],
    })
    const reversedB = makeWall({ ...b(), vertices: [...b().vertices].reverse() })
    const corner: Joint = {
      ...CORNER,
      ends: [
        { wall_id: 'a', end: 'end' },
        { wall_id: 'b', end: 'end' },
      ],
    }

    const north = draw({ x: 208, y: -8 }, { x: 206, y: -100 }, [longA, reversedB], [corner])
    const east = draw({ x: 208, y: -8 }, { x: 320, y: -6 }, [longA, reversedB], [corner])

    expect(north.joints[0]).toMatchObject({ host: { wall_id: 'a', segment_index: 1 } })
    expect(east.joints[0]).toMatchObject({ host: { wall_id: 'b', segment_index: 0 } })
  })

  it('records the T at the end of a chain that finishes there', () => {
    const { tool, committed, committedJoints } = makeTool({
      walls: [a(), b()],
      joints: [CORNER],
      surfaces: true,
      grid: false,
    })
    tool.onClick({ x: 194, y: 100 })
    tool.onClick({ x: 192, y: 8 })

    expect(committed).toHaveLength(1)
    expect(committedJoints[0].at(-1)).toMatchObject({
      kind: 'tee',
      end: { end: 'end' },
      host: { wall_id: 'a', segment_index: 0 },
    })
  })

  it('records nothing when the wall runs back through the bodies', () => {
    expect(draw({ x: 208, y: -8 }, { x: 106, y: 94 }).joints).toEqual([])
  })

  it('follows the wall it stands on, and stays straight when the other one changes', () => {
    const drawn = draw({ x: 191, y: 8 }, { x: 164, y: 100 }, [a(), b()], [CORNER], true)
    const far = drawn.wall.vertices[1]
    expect(drawn.joints).toMatchObject([{ kind: 'tee', host: { wall_id: 'a' } }])

    const thickened = verticesAfter(drawn, a(16))
    expect(thickened[0].x).toBeCloseTo(194)
    expect(thickened[0].y).toBeCloseTo(8)

    // Two edits: the first could adopt a second T on 'b', which the next would pull on.
    const straight = verticesAfter(drawn, b(16), b(24))
    expect(straight[0].x).toBeCloseTo(194)
    expect(straight[0].y).toBeCloseTo(6)
    expect(straight[1]).toEqual(far)
  })

  it('still leaves a wall off the corner of a free end unattached, unless it continues it', () => {
    const across = draw({ x: 202, y: -8 }, { x: 200, y: -100 }, [a()], [])
    expect(across.wall.vertices[0]).toEqual({ x: 200, y: -6 })
    expect(across.joints).toEqual([])

    const along = draw({ x: 202, y: -8 }, { x: 320, y: -6 }, [a()], [])
    expect(along.joints).toMatchObject([{ kind: 'flush' }])
  })
})

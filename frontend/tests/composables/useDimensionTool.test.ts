import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { useDimensionTool } from '@/composables/useDimensionTool'
import { useSnapping } from '@/composables/useSnapping'
import type { Dimension, Wall } from '@/types/plan'
import { deriveJoints, resolveDimension, resolveWallNetwork } from '@/utils/geometry'
import { makeWall } from '../helpers/planFactory'

describe('useDimensionTool', () => {
  function setup(walls: Wall[] = [], settings?: { grid?: boolean; walls?: boolean }) {
    const network = ref(resolveWallNetwork(walls, deriveJoints(walls)))
    const snapping = useSnapping({
      walls: ref(walls),
      network,
      pixelsPerInch: ref(2),
      settings: {
        grid: ref(settings?.grid ?? false),
        angle: ref(false),
        walls: ref(settings?.walls ?? false),
      },
    })
    const commit = vi.fn<(dimension: Dimension) => void>()
    const tool = useDimensionTool({ snapping, walls: ref(walls), network, commit })
    return { tool, commit }
  }

  it('commits a dimension between two clicked points with the default offset', () => {
    const { tool, commit } = setup()

    tool.onClick({ x: 0, y: 0 })
    expect(tool.isDrawing.value).toBe(true)
    expect(commit).not.toHaveBeenCalled()

    tool.onClick({ x: 120, y: 0 })
    expect(commit).toHaveBeenCalledTimes(1)
    expect(commit.mock.calls[0][0]).toMatchObject({
      p1: { x: 0, y: 0 },
      p2: { x: 120, y: 0 },
      offset_in: 12,
    })
    expect(tool.isDrawing.value).toBe(false)
  })

  it('snaps each click to wall endpoints when wall snapping is on', () => {
    const { tool, commit } = setup([makeWall()], { walls: true })

    tool.onClick({ x: 1, y: 0.5 })
    tool.onClick({ x: 119, y: 0.5 })

    expect(commit.mock.calls[0][0]).toMatchObject({
      p1: { x: 0, y: 0 },
      p2: { x: 120, y: 0 },
    })
  })

  it('anchors each end to the wall geometry it snapped to (spec S8)', () => {
    const { tool, commit } = setup([makeWall({ thickness_in: 4 })], { walls: true })

    tool.onClick({ x: 1, y: 0.5 })
    tool.onClick({ x: 119, y: -3 })

    expect(commit.mock.calls[0][0]).toMatchObject({
      p1: { x: 0, y: 0 },
      p2: { x: 120, y: -2 },
      anchor1: { kind: 'vertex', wall_id: 'wall-1', vertex_index: 0 },
      anchor2: { kind: 'face_end', wall_id: 'wall-1', end: 'end', side: 'left' },
    })
  })

  it('anchors a point snapped along a wall face, and leaves an end off every wall free', () => {
    const { tool, commit } = setup([makeWall({ thickness_in: 4 })], { walls: true })

    tool.onClick({ x: 40, y: 2.5 })
    tool.onClick({ x: 40, y: 60 })

    expect(commit.mock.calls[0][0]).toMatchObject({
      p1: { x: 40, y: 2 },
      anchor1: { kind: 'segment', wall_id: 'wall-1', segment_index: 0, t: 40, side: 'right' },
      anchor2: null,
    })
  })

  it('anchors to both face corners of a bend, which it then follows (spec S8)', () => {
    // East then south, 12" thick: inner corner at (194, 6), outer at (206, -6).
    const bend = makeWall({
      id: 'bend',
      thickness_in: 12,
      vertices: [
        { x: 0, y: 0 },
        { x: 200, y: 0 },
        { x: 200, y: 150 },
      ],
    })
    const { tool, commit } = setup([bend], { walls: true })

    tool.onClick({ x: 192, y: 8 })
    tool.onClick({ x: 208, y: -8 })

    const dimension = commit.mock.calls[0][0]
    expect(dimension).toMatchObject({
      p1: { x: 194, y: 6 },
      p2: { x: 206, y: -6 },
      anchor1: { kind: 'face_corner', wall_id: 'bend', vertex_index: 1, side: 'right' },
      anchor2: { kind: 'face_corner', wall_id: 'bend', vertex_index: 1, side: 'left' },
    })
    const moved = {
      ...bend,
      thickness_in: 4,
      vertices: bend.vertices.map((vertex) => ({ x: vertex.x + 10, y: vertex.y + 20 })),
    }
    expect(resolveDimension(dimension, [moved])).toMatchObject({
      p1: { x: 208, y: 22 },
      p2: { x: 212, y: 18 },
    })
  })

  it('snaps clicks to the grid when grid snapping is on', () => {
    const { tool, commit } = setup([], { grid: true })

    tool.onClick({ x: 1, y: 1 })
    tool.onClick({ x: 119, y: 2 })

    expect(commit.mock.calls[0][0]).toMatchObject({
      p1: { x: 0, y: 0 },
      p2: { x: 120, y: 3 },
    })
  })

  it('previews the pending line between the first point and the snapped cursor', () => {
    const { tool } = setup()

    tool.onClick({ x: 0, y: 0 })
    tool.setCursor({ x: 60, y: 30 })

    expect(tool.preview.value?.start).toEqual({ x: 0, y: 0 })
    expect(tool.preview.value?.dimension).toMatchObject({
      p1: { x: 0, y: 0 },
      p2: { x: 60, y: 30 },
      offset_in: 12,
    })
  })

  it('cancels the pending first point on Escape and ignores zero-length dimensions', () => {
    const { tool, commit } = setup()

    tool.onClick({ x: 0, y: 0 })
    expect(tool.handleKey('Escape')).toBe(true)
    expect(tool.isDrawing.value).toBe(false)
    expect(tool.handleKey('Escape')).toBe(false)

    tool.onClick({ x: 5, y: 5 })
    tool.onClick({ x: 5, y: 5 })
    expect(commit).not.toHaveBeenCalled()
    expect(tool.isDrawing.value).toBe(true)
  })
})

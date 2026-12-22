import { describe, expect, it } from 'vitest'

import {
  areAllSegmentsLocked,
  editSegmentLength,
  setAllSegmentLocks,
  setSegmentLock,
} from '@/engine/wallSegments'
import type { SegmentLengthEdit } from '@/engine/wallSegments'
import type { Wall } from '@/types/plan'
import { makeWall } from '../helpers/planFactory'

const PRECISION_IN = 1 / 8

const U_VERTICES = [
  { x: 0, y: 0 },
  { x: 120, y: 0 },
  { x: 120, y: 96 },
  { x: 0, y: 96 },
]

function edit(wall: Wall, segment: number, text: string): SegmentLengthEdit {
  return editSegmentLength(wall, segment, text, PRECISION_IN)
}

function refusalOf(result: SegmentLengthEdit) {
  if (result.ok) throw new Error('expected a refusal')
  return result.refusal
}

describe('editSegmentLength (specs S3b/S3c)', () => {
  it('sets the segment to the typed feet and inches, leaving the rest of the wall alone', () => {
    const wall = makeWall({ thickness_in: 6, reference: 'left' })

    expect(edit(wall, 0, "12'6")).toEqual({
      ok: true,
      wall: {
        ...wall,
        vertices: [
          { x: 0, y: 0 },
          { x: 150, y: 0 },
        ],
      },
    })
  })

  it('returns the very same wall when the segment already has that length', () => {
    const wall = makeWall()
    const result = edit(wall, 0, "10'")
    expect(result.ok && result.wall).toBe(wall)
  })

  it.each(['abc', '0', "'", '1/0'])('refuses %s as a length', (text) => {
    expect(refusalOf(edit(makeWall(), 0, text))).toMatchObject({
      severity: 'error',
      blockingSegments: [],
    })
  })

  it('names the locked segment itself when it is the one edited', () => {
    const refusal = refusalOf(
      edit(makeWall({ vertices: U_VERTICES, locked_segments: [1] }), 1, '50'),
    )
    expect(refusal.message).toContain('Segment 2 is locked')
    expect(refusal.blockingSegments).toEqual([1])
  })

  it('lists the locks blocking every route', () => {
    const refusal = refusalOf(
      edit(makeWall({ vertices: U_VERTICES, locked_segments: [0, 2] }), 1, '50'),
    )
    expect(refusal).toEqual({
      severity: 'error',
      message: 'Blocked by locked segments 1, 3.',
      blockingSegments: [0, 2],
    })
  })

  it('reports the misclosure of a loop whose other segments are locked', () => {
    const refusal = refusalOf(
      edit(
        makeWall({ vertices: U_VERTICES, closed: true, locked_segments: [1, 2, 3] }),
        0,
        "10'1 1/2",
      ),
    )
    expect(refusal.severity).toBe('info')
    expect(refusal.message).toContain('1 1/2" left over')
    expect(refusal.blockingSegments).toEqual([1, 3])
  })
})

describe('editSegmentLength on a closed wall opened by a split (spec S3)', () => {
  /** The same ring twice: closed, and as splitting it at its first vertex leaves it. */
  const closed = (locks: number[] = []): Wall =>
    makeWall({ vertices: U_VERTICES, closed: true, locked_segments: locks })
  const opened = (locks: number[] = []): Wall =>
    makeWall({ vertices: [...U_VERTICES, U_VERTICES[0]], locked_segments: locks })

  it.each([
    [0, []],
    [1, []],
    [2, []],
    [3, []],
    [0, [1]],
    [0, [3]],
    [3, [0]],
    [3, [2]],
  ])('moves what the closed wall would, setting segment %i with locks %j', (segment, locks) => {
    const expected = edit(closed(locks), segment, "8'4")
    const result = edit(opened(locks), segment, "8'4")

    if (!expected.ok || !result.ok) throw new Error('expected both edits to apply')
    const { vertices } = result.wall
    expect(vertices).toEqual([...expected.wall.vertices, expected.wall.vertices[0]])
    expect(result.wall.closed).toBe(false)
  })

  it.each([0, 3])('reports the misclosure when only segment %i is free', (segment) => {
    const locks = [0, 1, 2, 3].filter((index) => index !== segment)

    const refusal = refusalOf(edit(opened(locks), segment, "8'4"))

    expect(refusal.severity).toBe('info')
    expect(refusal).toEqual(refusalOf(edit(closed(locks), segment, "8'4")))
  })

  it('returns the very same wall when the segment already has that length', () => {
    const wall = opened()
    const result = edit(wall, 0, "10'")
    expect(result.ok && result.wall).toBe(wall)
  })
})

describe('segment locks (spec S3b)', () => {
  it('locks and unlocks one segment, keeping the list sorted', () => {
    const wall = makeWall({ vertices: U_VERTICES, locked_segments: [2] })
    const locked = setSegmentLock(wall, 0, true)
    expect(locked.locked_segments).toEqual([0, 2])
    expect(setSegmentLock(locked, 2, false).locked_segments).toEqual([0])
  })

  it('locks and unlocks the whole chain, the closing segment included', () => {
    const wall = makeWall({ vertices: U_VERTICES, closed: true })
    const locked = setAllSegmentLocks(wall, true)
    expect(locked.locked_segments).toEqual([0, 1, 2, 3])
    expect(areAllSegmentsLocked(locked)).toBe(true)
    expect(setAllSegmentLocks(locked, false).locked_segments).toEqual([])
  })

  it('returns the very same wall when a lock already stands as asked', () => {
    const wall = makeWall({ locked_segments: [0] })
    expect(setSegmentLock(wall, 0, true)).toBe(wall)
    expect(setAllSegmentLocks(wall, true)).toBe(wall)
    const free = makeWall()
    expect(setAllSegmentLocks(free, false)).toBe(free)
  })
})

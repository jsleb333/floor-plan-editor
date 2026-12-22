/**
 * Shared 2D geometry module for the floor-plan editor (spec §10.1).
 *
 * The single source of derived wall geometry: the editor renderer and the SVG
 * export both call it, so what is drawn is exactly what exports (spec §4.1).
 * Pure functions only — no Vue, no DOM, no side effects.
 *
 * Coordinate convention: x grows RIGHT, y grows DOWN (SVG screen space),
 * units are inches, angles in radians from the +x axis toward +y. "Left of
 * travel" `a -> b` is the side where `cross(sub(b, a), sub(p, a))` is
 * NEGATIVE; `perpendicular` rotates toward that left side. See `vec.ts`.
 */

export {
  EPSILON,
  add,
  angleOf,
  cross,
  dirFromAngle,
  distance,
  dot,
  length,
  lerp,
  normalize,
  perpendicular,
  scale,
  sideOf,
  sub,
  type Side,
} from './vec'
export {
  lineIntersection,
  projectPointOnPolyline,
  projectPointOnSegment,
  segmentIntersection,
  type PolylineProjection,
  type SegmentProjection,
} from './lines'
export {
  ALIGNMENT_LINE_DIRECTIONS,
  ALLOWED_DIRECTIONS,
  snapAngleDeg,
  snapDirection,
} from './angles'
export { alignFree, alignOnRay, type StartAlignment } from './startAlignment'
export {
  anchorAlignFree,
  anchorAlignOnRay,
  collectAlignmentAnchors,
  type AlignmentAnchor,
  type AlignmentAnchorKind,
  type AlignmentGuide,
  type AnchorAlignment,
} from './anchorAlignment'
export {
  isFoldedRing,
  refoldVertices,
  unfoldRing,
  offsetPolyline,
  wallFaceOffsets,
  wallFacePolylines,
  wallOutline,
  wallSpine,
  type WallFacePolylines,
  type WallGeometryInput,
  type WallReference,
  type WallSpine,
} from './wallOutline'
export {
  COINCIDENCE_TOLERANCE_IN,
  buildWallGraph,
  capOf,
  cornerHostSegment,
  faceJoinAt,
  wallEndAt,
  cornerJointId,
  deriveJoints,
  endCornerHost,
  endFrame,
  endKey,
  flushJointId,
  flushSpinePoint,
  geometryInputOf,
  guideCrossings,
  isEndRef,
  resolveGuideLine,
  resolveGuideLines,
  resolveWallNetwork,
  sharedSide,
  solveConstraints,
  spineToSurface,
  standingParts,
  surfaceAnchor,
  teeJointId,
  teeOverhangIn,
  violations,
  wallGeometry,
  wallIdsOf,
  wallsTurningAt,
  type ConstraintSolution,
  type EndFrame,
  type FaceCorner,
  type FaceSegment,
  type FlushPlacement,
  type GuideCrossing,
  type GuideLine,
  type JointGap,
  type NetworkAnchor,
  type NetworkAnchorKind,
  type ResolvedEnd,
  type ResolvedNetwork,
  type ResolvedWall,
  type SurfaceAnchor,
  type WallGeometry,
  type WallGraph,
} from './network'
export { alignedClose, autoSquareClose, type SquareClose } from './closeLoop'
export {
  boundsIntersect,
  boundsOfPoints,
  boundsOfRings,
  pointInPolygon,
  pointInRings,
  signedArea,
  type Bounds,
} from './polygons'
export {
  segmentCountOf,
  setSegmentLength,
  type ChainEditInput,
  type ChainEditResult,
} from './chainEdit'
export { constrainedVertexOnLine, constrainedVertexPosition } from './vertexDrag'
export {
  DEFAULT_DOOR_WIDTH_IN,
  DEFAULT_WINDOW_WIDTH_IN,
  DOOR_DASH_IN,
  clampOpeningT,
  clampSegmentT,
  doorFigure,
  doorSymbol,
  openingJambs,
  openingWorldRect,
  projectOntoWalls,
  wallSegmentCount,
  wallSegmentSpan,
  windowSymbol,
  type DoorArc,
  type DoorFigure,
  type DoorStroke,
  type DoorSymbol,
  type OpeningJambs,
  type WallPlacement,
  type WallSegmentSpan,
} from './openings'
export {
  arrowHeadStrokes,
  stairsArrow,
  stairsCenter,
  stairsCorners,
  stairsFrame,
  stairsTreads,
  type StairsFrame,
} from './stairs'
export {
  dimensionHitTest,
  dimensionLayout,
  dimensionOffsetFor,
  labelBounds,
  labelCorners,
  labelFontSizeIn,
  labelUnrotatedBounds,
  type DimensionLayout,
} from './annotations'
export {
  dimensionAnchorAt,
  resolveDimension,
  resolveDimensionAnchor,
  resolveDimensions,
} from './dimensionAnchors'
export {
  NEAR_FACE_ANCHORS,
  anchoredChips,
  hostContactAt,
  hostContactLine,
  hostOffsetGaps,
  hostOffsetT,
  nextDimensionAnchor,
  parallelFaceGaps,
  type ChipAnchors,
  type DimensionAnchor,
  type DimensionChip,
  type FaceGap,
  type GapSubject,
  type HostContact,
  type HostOffsetGap,
  type HostOffsetGaps,
  type HostOffsetSubject,
  type ParallelFaceGaps,
  type SegmentRef,
} from './tempDimensions'
export {
  DEVICE_MIN_SCREEN_PX,
  DEVICE_NOMINAL_IN,
  DEVICE_REFERENCE_PIXELS_PER_INCH,
  DEVICE_ZOOM_RESPONSE,
  deviceGlyphBox,
  deviceScreenScale,
  deviceWallGaps,
  deviceWorldPlacement,
  projectDeviceOntoWalls,
  type DeviceGap,
  type DeviceGaps,
  type DevicePlacement,
} from './devices'
export {
  AUTO_CURVE_FACTOR,
  WIRE_HIT_SAMPLES,
  autoCurveControlPoints,
  followEndpoints,
  sampleWirePoints,
  wireEndpoint,
  wireEnds,
  wireHitDistance,
  wirePathData,
} from './wires'
export type { WireEnds } from './wires'

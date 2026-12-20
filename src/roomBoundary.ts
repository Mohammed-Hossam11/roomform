import { closestOnSegment, isSimplePolygon, pointInPolygon, polygonArea, polygonPerimeter, segIntersect } from './draft/geom'
import type { Point } from './draft/model'

export type Boundary = {
  vertices: (Point & { id: string })[]
  wallIds: string[]
  thickness: number
  holes?: Point[][]
}
export type WallFrame = { ox: number; oy: number; ax: number; ay: number; nx: number; ny: number; length: number }
const EPS = .001
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const minus = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
export const atWall = (f: WallFrame, t: number, n = 0): Point => ({ x: f.ox + t*f.ax + n*f.nx, y: f.oy + t*f.ay + n*f.ny })
export function winding(p: readonly Point[]) {
  return Math.sign(p.reduce((s, a, i) => s + cross(a, p[(i + 1) % p.length]), 0)) || 1
}
export function boundaryIssue(pts: readonly Point[]): string | null {
  if (pts.length < 3) return 'Add at least three corners and close the boundary.'
  if (pts.some(p => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y))) return 'One or more corners have invalid coordinates.'
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      if (Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) < EPS) {
        return j === i + 1 || (i === 0 && j === pts.length - 1)
          ? 'Remove the zero-length wall between coincident corners.'
          : 'Remove the repeated corner or duplicate wall.'
      }
    }
  }
  if (!isSimplePolygon(pts)) return 'Walls intersect or overlap. Move or remove the crossing edges and close the boundary again.'
  if (polygonArea(pts) < 1) return 'The outline encloses no usable floor area.'
  return null
}
export function frames(boundary: Boundary): WallFrame[] {
  const pts = boundary.vertices, sign = winding(pts)
  return pts.map((a, i) => {
    const d = minus(pts[(i + 1) % pts.length], a), length = Math.hypot(d.x, d.y)
    const ax = d.x / length, ay = d.y / length
    return { ox: a.x, oy: a.y, ax, ay, nx: -ay * sign, ny: ax * sign, length }
  })
}
/** Exterior offset with a shared miter vertex at every join. The interior is the measured outline. */
export function outerBoundary(boundary: Boundary, fs = frames(boundary)): Point[] {
  return fs.map((f, i) => {
    const prev = fs[(i + fs.length - 1) % fs.length], t = boundary.thickness
    const a = atWall(f, 0, -t), b = atWall(prev, prev.length, -t)
    const v = { x: f.ax, y: f.ay }, u = { x: prev.ax, y: prev.ay }, det = cross(v, u)
    return Math.abs(det) < 1e-8 ? a : atWall(f, cross(minus(b, a), u) / det, -t)
  })
}
export function shellOutline(b: Boundary, i: number, start: number, end: number, fs = frames(b), outer = outerBoundary(b, fs)): Point[] {
  const f = fs[i]
  return [atWall(f, start), atWall(f, end), end >= f.length - EPS ? outer[(i + 1) % fs.length] : atWall(f, end, -b.thickness), start <= EPS ? outer[i] : atWall(f, start, -b.thickness)]
}
export function containsFootprint(room: readonly Point[], footprint: readonly Point[]): boolean {
  if (!footprint.every(p => pointInPolygon(p, room) || room.some((a, i) => closestOnSegment(p, a, room[(i + 1) % room.length]).d < EPS))) return false
  // Split each footprint segment at all boundary crossings. Endpoints alone miss concave notches.
  return footprint.every((a, i) => {
    const b = footprint[(i + 1) % footprint.length], cuts = [0, 1]
    room.forEach((p, j) => {
      const hit = segIntersect(a, b, p, room[(j + 1) % room.length])
      if (hit) cuts.push(closestOnSegment(hit, a, b).t)
      const near = closestOnSegment(p, a, b)
      if (near.d < EPS) cuts.push(near.t)
    })
    cuts.sort((x, y) => x - y)
    return cuts.slice(1).every((t, j) => {const mid={x:a.x+(b.x-a.x)*(t+cuts[j])/2,y:a.y+(b.y-a.y)*(t+cuts[j])/2};return pointInPolygon(mid,room)||room.some((p,k)=>closestOnSegment(mid,p,room[(k+1)%room.length]).d<EPS)})
  })
}
export function boundaryStats(b: Boundary) {
  return { area: polygonArea(b.vertices) - (b.holes ?? []).reduce((s, hole) => s + polygonArea(hole), 0), perimeter: polygonPerimeter(b.vertices) }
}
export function readBoundary(raw: unknown): Boundary {
  const b = raw as Boundary
  if (!b || !Array.isArray(b.vertices) || boundaryIssue(b.vertices) ||
      !b.vertices.every(p => typeof p.id === 'string' && p.id) || new Set(b.vertices.map(p => p.id)).size !== b.vertices.length ||
      !Array.isArray(b.wallIds) || b.wallIds.length !== b.vertices.length || !b.wallIds.every(id => typeof id === 'string' && id) ||
      new Set(b.wallIds).size !== b.wallIds.length || !Number.isFinite(b.thickness) || b.thickness < 2 || b.thickness > 60 ||
      boundaryIssue(outerBoundary(b))) throw new Error('Invalid polygon boundary or wall thickness')
  const fs=frames(b), outer=outerBoundary(b,fs)
  if (fs.some((f,i) => boundaryIssue(shellOutline(b,i,0,f.length,fs,outer)))) throw new Error('Wall thickness causes a corner join to cross. Reduce thickness or revise the corner.')
  if (b.holes !== undefined && (!Array.isArray(b.holes) || b.holes.some((hole, i) => !Array.isArray(hole) || boundaryIssue(hole) ||
      !containsFootprint(b.vertices, hole) || polygonsOverlap(b.vertices, hole, true) || b.holes!.slice(0, i).some(other => polygonsOverlap(hole, other))))) {
    throw new Error('Floor cutouts must be separate and strictly inside the room')
  }
  return b
}
export function polygonsOverlap(a: readonly Point[], b: readonly Point[], edgesOnly = false) {
  const crossing = a.some((p, i) => b.some((q, j) => {
    const nextA = a[(i + 1) % a.length], nextB = b[(j + 1) % b.length]
    return segIntersect(p, nextA, q, nextB) || closestOnSegment(q, p, nextA).d < EPS || closestOnSegment(p, q, nextB).d < EPS
  }))
  return crossing || (!edgesOnly && (pointInPolygon(a[0], b) || pointInPolygon(b[0], a)))
}

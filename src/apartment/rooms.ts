/** Small apartment helpers on top of the contract: edges, rooms under a point, wall slabs. Pure functions, cm. */
import type { Appearance, Project } from '../model'
import { pointInPolygon, polygonArea } from '../draft/geom'
import type { Point } from '../draft/model'
import { frames, type Boundary, type WallFrame } from '../roomBoundary'
import { DEFAULT_WALL, holesOn, interiorPoint as insidePoint, planWalls } from './walls'
import type { PlanWall, Space } from './types'

export const thicknessOf = (project: Pick<Project, 'room'>) => project.room.wallThickness ?? DEFAULT_WALL

/** One room seen as a polygon boundary, so the boundary helpers (frames, stats) can be reused. */
export const spaceBoundary = (s: Space, thickness = DEFAULT_WALL): Boundary =>
  ({ vertices: s.pts.map((p, i) => ({ ...p, id: `${s.id}:v${i}` })), wallIds: s.wallIds, thickness, holes: s.holes })
export const spaceFrames = (s: Space): WallFrame[] => frames(spaceBoundary(s))

export function findEdge(spaces: Space[] | undefined, edge: string | undefined): { space: Space; index: number; frame: WallFrame } | null {
  for (const space of spaces ?? []) {
    const index = space.wallIds.indexOf(edge ?? '')
    if (index >= 0) return { space, index, frame: spaceFrames(space)[index] }
  }
  return null
}
/** The room whose outline contains the point. */
export const roomAt = (spaces: Space[], p: Point): Space | null => spaces.find(s => pointInPolygon(p, s.pts)) ?? null
export const spaceBox = (s: Space) => {
  const xs = s.pts.map(p => p.x), ys = s.pts.map(p => p.y)
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
}
export const spaceArea = (s: Space) => polygonArea(s.pts) - (s.holes ?? []).reduce((sum, h) => sum + polygonArea(h), 0)
/** The finishes of one room; a missing value falls back to the apartment-wide one. */
export function spaceLook(appearance: Appearance, id: string) {
  const own = appearance.spaces?.[id]
  return { walls: own?.walls ?? appearance.walls.all, floor: own?.floor ?? appearance.floor, surface: own?.surface ?? appearance.surface ?? 'finished' as const }
}
/** A point inside the room (label and insertion spot). */
export const interiorPoint = (s: Space): Point => insidePoint(s.pts)

const cache = new WeakMap<Space[], Map<number, PlanWall[]>>()
/** `planWalls`, memoised on the spaces array. Never mutate a spaces array after it has been used here. */
export function wallsOf(project: Pick<Project, 'room'>): PlanWall[] {
  const spaces = project.room.spaces ?? [], t = thicknessOf(project)
  let byThickness = cache.get(spaces)
  if (!byThickness) cache.set(spaces, byThickness = new Map())
  let walls = byThickness.get(t)
  if (!walls) byThickness.set(t, walls = planWalls(spaces, t))
  return walls
}
/** Pairs of openings hosted from opposite sides of one wall that cut into each other (`idA|idB`). */
export function openingClashes(project: Pick<Project, 'room' | 'doors' | 'windows'>): string[] {
  const openings = [...project.doors.map(o => ({ ...o, sill: 0 })), ...project.windows]
  const out = new Set<string>()
  for (const w of wallsOf(project)) {
    const cuts = w.refs.flatMap(r => openings.filter(o => o.edge === r.wallId).flatMap(o => {
      const lo = Math.max(o.start, Math.min(r.t0, r.t1)), hi = Math.min(o.start + o.width, Math.max(r.t0, r.t1))
      return hi - lo > .5 ? [{ o, from: r.t1 >= r.t0 ? lo - r.t0 : r.t0 - hi, to: r.t1 >= r.t0 ? hi - r.t0 : r.t0 - lo }] : []
    }))
    cuts.forEach((a, i) => cuts.slice(i + 1).forEach(b => {
      // The same doorway drawn from both sides is one opening, not a clash.
      const same = Math.abs(a.from - b.from) < 1 && Math.abs(a.to - b.to) < 1
      if (a.o.edge !== b.o.edge && !same && a.from < b.to - .5 && b.from < a.to - .5 && a.o.sill < b.o.sill + b.o.height && b.o.sill < a.o.sill + a.o.height) out.add([a.o.id, b.o.id].sort().join('|'))
    }))
  }
  return [...out]
}
/** The longest stretch of a room edge that has one wall piece and no opening on it yet, in cm from its first corner. */
export function freeStretch(project: Pick<Project, 'room' | 'doors' | 'windows'>, edge: string): { from: number; to: number } {
  let best = { from: 0, to: 0 }
  for (const w of wallsOf(project)) for (const r of w.refs) {
    if (r.wallId !== edge) continue
    const end = Math.max(r.t0, r.t1)
    let from = Math.min(r.t0, r.t1)
    const taken = holesOn(w, project).map(h => r.t1 >= r.t0 ? [r.t0 + h.start, r.t0 + h.start + h.width] : [r.t0 - h.start - h.width, r.t0 - h.start]).sort((a, b) => a[0] - b[0])
    for (const [a, b] of [...taken, [end, end]]) {
      if (Math.min(a, end) - from > best.to - best.from) best = { from, to: Math.min(a, end) }
      from = Math.max(from, b)
    }
  }
  return best
}
/** The slab rectangle of a wall piece, shrunk a hair so that flush furniture does not count as inside it. */
export function slabPolygon(w: PlanWall, shrink = .05): Point[] {
  const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1, ax = (w.b.x - w.a.x) / len, ay = (w.b.y - w.a.y) / len
  const at = (t: number, s: number) => ({ x: w.a.x + ax * t + w.n.x * s, y: w.a.y + ay * t + w.n.y * s })
  return [at(shrink, w.lo + shrink), at(len - shrink, w.lo + shrink), at(len - shrink, w.hi - shrink), at(shrink, w.hi - shrink)]
}
/** Where the wall behind a room edge lies between `from` and `to` (cm along the edge), as distances measured
 *  into the room from the drawn line. `hi` > 0 means the wall protrudes into the room. Null without a wall there. */
export function slabAt(project: Pick<Project, 'room'>, edge: string, from: number, to: number): { lo: number; hi: number } | null {
  const hit = findEdge(project.room.spaces, edge)
  if (!hit) return null
  const f = hit.frame
  let lo = Infinity, hi = -Infinity
  for (const w of wallsOf(project)) for (const r of w.refs) {
    if (r.space !== hit.space.id || r.wallId !== edge || Math.max(r.t0, r.t1) <= from + .01 || Math.min(r.t0, r.t1) >= to - .01) continue
    const [u, v] = [w.lo, w.hi].map(s => (w.a.x + w.n.x * s - f.ox) * f.nx + (w.a.y + w.n.y * s - f.oy) * f.ny)
    lo = Math.min(lo, u, v); hi = Math.max(hi, u, v)
  }
  return hi < lo ? null : { lo, hi }
}

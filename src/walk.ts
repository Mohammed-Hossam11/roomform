/** Eye-level walking: walls and major furniture block the way, open doorways are gaps. Pure, centimetres. */
import type { Furniture, Project, WallName } from './model'
import type { Point } from './draft/model'
import { footprintParts, footprintPolygon, wallFrame, wallThickness } from './geometry'
import { atWall, frames } from './roomBoundary'
import { closestOnSegment, pointInPolygon, segIntersect } from './draft/geom'
import { holesOn, interiorPoint, isApartment, wallOutline } from './apartment/walls'
import { wallsOf } from './apartment/rooms'
import { isArtKind, isCeilingKind } from './fixtures'
import { isStructural } from './apartment/structure'

/** A thick segment, or a solid polygon (apartment walls and furniture). */
export type Solid = { ax: number; ay: number; bx: number; by: number; r: number } | { pts: Point[]; furniture?: boolean }
export const BODY = 21
/** Clearance kept from furniture: smaller than from walls, so bedside aisles stay passable. */
export const FURNITURE_BODY = 14
/** Anything that starts this high is walked under (cm). */
const HEAD = 170
const WALLS: WallName[] = ['top', 'right', 'bottom', 'left']

/** The stretches of a wall that are still solid once open doorways are removed. */
function spans(from: number, to: number, gaps: [number, number][]) {
  const out: [number, number][] = []
  let at = from
  for (const [a, b] of gaps.sort((x, y) => x[0] - y[0])) { if (a > at) out.push([at, a]); at = Math.max(at, b) }
  if (to > at) out.push([at, to])
  return out
}
/** A hinged door clears its whole width; a sliding door clears the half its panel leaves. */
const gapOf = (d: Project['doors'][number]): [number, number] => d.kind !== 'sliding' ? [d.start, d.start + d.width]
  : d.hinge === 'start' ? [d.start + d.width / 2 - 3, d.start + d.width] : [d.start, d.start + d.width / 2 + 3]

/** Chairs, stools, lamps and other small things are walked through so they can never trap anyone. */
function blocks(f: Furniture): boolean {
  if (f.mount === 'wall' || f.supportId || isCeilingKind(f.kind) || isArtKind(f.kind) || f.kind === 'rug') return false
  const bottom = f.lift ?? 0
  if (bottom >= HEAD) return false
  // Includes columns saved before the structural flag existed (recognised by name and height).
  if (isStructural(f, HEAD)) return true
  if (['chair', 'gaming', 'garden-chair', 'lugo-chair', 'monitor', 'vase', 'decor'].includes(f.kind)) return false
  if (/^(pouf|lamp|chair|stool)/.test(f.model ?? '')) return false
  return bottom + f.height >= 30 && Math.max(f.width, f.depth) >= 45
}
/** Footprints of the major furniture (rotated rectangles, L arms or drawn outlines). */
export function furnitureSolids(furniture: Furniture[]): Solid[] {
  return furniture.filter(blocks).flatMap(f => footprintParts(f).map(part => ({ pts: footprintPolygon(part), furniture: true })))
}

function wallSolids(project: Project, open: Record<string, boolean>): Solid[] {
  const out: Solid[] = []
  const doors = project.doors.filter(d => open[d.id])
  const ring = (hole: Point[]) => hole.forEach((p, i) => { const q = hole[(i + 1) % hole.length]; out.push({ ax: p.x, ay: p.y, bx: q.x, by: q.y, r: 0 }) })
  if (isApartment(project)) {
    const all = wallsOf(project)
    // Each physical wall once. Doors are narrowed to their clear part before they are cut in.
    const clear = doors.map(d => { const [a, b] = gapOf(d); return { ...d, start: a, width: b - a } })
    for (const wall of all) {
      const gaps = holesOn(wall, { doors: clear, windows: [] }).map(h => [h.start, h.start + h.width] as [number, number])
      // Polygons, not thick segments: round ends on a 40 cm gap wall would close its doorways.
      for (const [s, e] of spans(0, Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y), gaps)) out.push({ pts: wallOutline(wall, all, s, e) })
    }
    for (const space of project.room.spaces!) for (const hole of space.holes ?? []) ring(hole)
    return out
  }
  const b = project.room.boundary
  if (b) {
    const half = b.thickness / 2
    frames(b).forEach((f, i) => {
      const gaps = doors.filter(d => d.edge === b.wallIds[i]).map(gapOf)
      for (const [s, e] of spans(-half, f.length + half, gaps)) {
        const p = atWall(f, s, -half), q = atWall(f, e, -half)
        out.push({ ax: p.x, ay: p.y, bx: q.x, by: q.y, r: half })
      }
    })
    for (const hole of b.holes ?? []) ring(hole)
    return out
  }
  for (const wall of WALLS) {
    if (project.walls[wall].type === 'open') continue
    const f = wallFrame(wall, project), half = wallThickness(project, wall) / 2
    const gaps = doors.filter(d => d.wall === wall).map(gapOf)
    for (const [s, e] of spans(0, f.length, gaps)) out.push({ ax: f.ox + f.ax * s, ay: f.oy + f.ay * s, bx: f.ox + f.ax * e, by: f.oy + f.ay * e, r: half })
  }
  return out
}
/** Everything the walker collides with. Furniture and walls are resolved together by `walk`. */
export function solids(project: Project, open: Record<string, boolean>, furniture: Furniture[] = []): Solid[] {
  return [...wallSolids(project, open), ...furnitureSolids(furniture)]
}

const isFurniture = (s: Solid) => 'pts' in s && !!s.furniture
/** The nearest point of a solid's surface, the distance to keep from it, and whether the eye is inside it. */
function probe(s: Solid, x: number, y: number, radius: number) {
  if (!('pts' in s)) {
    const c = closestOnSegment({ x, y }, { x: s.ax, y: s.ay }, { x: s.bx, y: s.by })
    return { point: c.point, d: c.d, min: radius + s.r, within: false }
  }
  let best = closestOnSegment({ x, y }, s.pts[0], s.pts[1 % s.pts.length])
  for (let i = 1; i < s.pts.length; i++) { const c = closestOnSegment({ x, y }, s.pts[i], s.pts[(i + 1) % s.pts.length]); if (c.d < best.d) best = c }
  return { point: best.point, d: best.d, min: s.furniture ? Math.min(radius, FURNITURE_BODY) : radius, within: pointInPolygon({ x, y }, s.pts) }
}
const hits = (p: ReturnType<typeof probe>) => p.within || p.d < p.min - 1
const clear = (x: number, y: number, list: Solid[], radius: number) => !list.some(s => hits(probe(s, x, y, radius)))
/** True when the straight move from a to b goes through a wall. */
const crosses = (a: Point, b: Point, walls: Solid[]) => walls.some(s => 'pts' in s
  ? s.pts.some((p, i) => segIntersect(a, b, p, s.pts[(i + 1) % s.pts.length]))
  : !!segIntersect(a, b, { x: s.ax, y: s.ay }, { x: s.bx, y: s.by }))

/** Move from one point towards another in short steps, sliding along whatever is hit. */
export function walk(from: Point, to: Point, obstacles: Solid[], radius = BODY) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y)
  // Longer than any single movement: treat as a placement and only push out of walls.
  const steps = Math.min(400, Math.max(1, Math.ceil(distance / 8)))
  const dx = (to.x - from.x) / steps, dy = (to.y - from.y) / steps
  // Furniture the walker already stands in (moved there, or teleported) never traps them.
  const furniture = obstacles.filter(s => isFurniture(s) && !hits(probe(s, from.x, from.y, radius)))
  const walls = obstacles.filter(s => !isFurniture(s))
  const list = [...furniture, ...walls] // walls last: they have the final word
  let x = from.x, y = from.y
  for (let i = 0; i < steps; i++) {
    const px = x, py = y, wasClear = clear(px, py, list, radius)
    x += dx; y += dy
    for (let pass = 0; pass < 3; pass++) for (const s of list) {
      const hit = probe(s, x, y, radius), { point, min, within } = hit
      let { d } = hit
      if (!within && d >= min - 1e-6) continue
      let nx = x - point.x, ny = y - point.y
      if (within) { nx = -nx; ny = -ny }
      if (d < 1e-6) { nx = px - point.x; ny = py - point.y; d = Math.hypot(nx, ny) || 1 }
      x = point.x + nx / d * min; y = point.y + ny / d * min
    }
    // A squeeze (furniture close to a wall) that cannot be satisfied: stay where the step began.
    if (wasClear && (!clear(x, y, list, radius) || crosses({ x: px, y: py }, { x, y }, walls))) { x = px; y = py }
  }
  return { x, y }
}

export type Outline = { pts: Point[]; holes?: Point[][] }
/** The free standing point of a room nearest to `preferred` (its middle by default). */
export function freePoint(room: Outline, obstacles: Solid[], preferred: Point = interiorPoint(room.pts), radius = BODY): Point {
  const inRoom = (p: Point) => pointInPolygon(p, room.pts) && !room.holes?.some(h => pointInPolygon(p, h))
  const xs = room.pts.map(p => p.x), ys = room.pts.map(p => p.y)
  // With no clear spot at all, give up on the furniture before giving up on the walls.
  for (const list of [obstacles, obstacles.filter(s => !isFurniture(s))]) {
    if (inRoom(preferred) && clear(preferred.x, preferred.y, list, radius)) return preferred
    let best: Point | null = null, near = Infinity
    for (let x = Math.min(...xs) + 5; x < Math.max(...xs); x += 10) for (let y = Math.min(...ys) + 5; y < Math.max(...ys); y += 10) {
      const d = Math.hypot(x - preferred.x, y - preferred.y)
      if (d < near && inRoom({ x, y }) && clear(x, y, list, radius)) { best = { x, y }; near = d }
    }
    if (best) return best
  }
  return interiorPoint(room.pts)
}

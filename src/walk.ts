/** Eye-level walking: walls are thick segments, open doorways are gaps in them. Pure, centimetres. */
import type { Project, WallName } from './model'
import { wallFrame, wallThickness } from './geometry'
import { atWall, frames } from './roomBoundary'

export type Solid = { ax: number; ay: number; bx: number; by: number; r: number }
export const BODY = 21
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

export function solids(project: Project, open: Record<string, boolean>): Solid[] {
  const out: Solid[] = []
  const doors = project.doors.filter(d => open[d.id])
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
    for (const hole of b.holes ?? []) hole.forEach((p, i) => { const q = hole[(i + 1) % hole.length]; out.push({ ax: p.x, ay: p.y, bx: q.x, by: q.y, r: 0 }) })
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

/** Move from one point towards another in short steps, sliding along whatever is hit. */
export function walk(from: { x: number; y: number }, to: { x: number; y: number }, walls: Solid[], radius = BODY) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y)
  // Longer than any single movement: treat as a placement and only push out of walls.
  const steps = Math.min(400, Math.max(1, Math.ceil(distance / 8)))
  const dx = (to.x - from.x) / steps, dy = (to.y - from.y) / steps
  let x = from.x, y = from.y
  for (let i = 0; i < steps; i++) {
    const px = x, py = y
    x += dx; y += dy
    for (let pass = 0; pass < 3; pass++) for (const s of walls) {
      const vx = s.bx - s.ax, vy = s.by - s.ay, l = vx * vx + vy * vy
      const t = l ? Math.max(0, Math.min(1, ((x - s.ax) * vx + (y - s.ay) * vy) / l)) : 0
      const cx = s.ax + vx * t, cy = s.ay + vy * t
      let nx = x - cx, ny = y - cy, d = Math.hypot(nx, ny)
      const min = radius + s.r
      if (d >= min - 1e-6) continue
      if (d < 1e-6) { nx = px - cx; ny = py - cy; d = Math.hypot(nx, ny) || 1 }
      x = cx + nx / d * min; y = cy + ny / d * min
    }
  }
  return { x, y }
}

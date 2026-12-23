/** Pure functions; no DOM, no THREE.
 *  2D plan, 3D, collision and export all derive walls from here so they can never disagree. */
import type { Project } from '../model'
import { outlineOf, type Entity, type Point } from '../draft/model'
import { closestOnSegment, pointInPolygon, segIntersect } from '../draft/geom'
import type { PlanWall, Space, WallHole } from './types'

export const DEFAULT_WALL = 9
/** Parallel outlines up to this far apart are two faces of one wall. */
export const MAX_GAP = 40
/** Below this gap the outlines count as the same line: the wall is centred on it. */
const COINCIDENT = 4
/** Rooms may graze each other by this much before they count as overlapping. */
export const OVERLAP_TOL = 1
/** How far a drawn wall may differ from its confirmed reading, in cm. */
export const DEFAULT_TOLERANCE = .5

/** True when the project holds more than one room in `room.spaces`. */
export const isApartment = (project: Pick<Project, 'room'>): boolean => (project.room.spaces?.length ?? 0) > 1

/* ================================ polygon helpers ================================ */
const sub = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const at = (a: Point, u: Point, s: number, n?: Point, k = 0): Point => ({ x: a.x + u.x * s + (n ? n.x * k : 0), y: a.y + u.y * s + (n ? n.y * k : 0) })
const gapTo = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y)
const signed = (p: readonly Point[]) => p.reduce((s, a, i) => s + cross(a, p[(i + 1) % p.length]), 0) / 2
export const boundaryDistance = (p: Point, poly: readonly Point[]) => poly.reduce((d, a, i) => Math.min(d, closestOnSegment(p, a, poly[(i + 1) % poly.length]).d), Infinity)
/** Every confirmed or pending reading is within `tolerance` cm of its drawn length. Shared by Quick Measure and Generate 3D. */
export function readingsWithin(pts: readonly Point[], cm: readonly (number | null | undefined)[], tolerance = DEFAULT_TOLERANCE): boolean {
  return pts.every((p, i) => cm[i] === null || cm[i] === undefined || Math.abs(gapTo(p, pts[(i + 1) % pts.length]) - cm[i]!) <= tolerance + 1e-6)
}
export type Edge = { a: Point; b: Point; u: Point; length: number; out: Point }
/** Edges with their unit direction and outward normal. */
export function edgesOf(pts: readonly Point[]): Edge[] {
  const sign = Math.sign(signed(pts)) || 1
  return pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length], length = gapTo(a, b) || 1e-9
    const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
    return { a, b, u, length, out: { x: u.y * sign, y: -u.x * sign } }
  })
}
/** A point strictly inside a simple polygon (a vertex average is not, for L shapes). */
export function interiorPoint(pts: readonly Point[]): Point {
  const ys = [...new Set(pts.map(p => p.y))].sort((a, b) => a - b)
  let best: Point = pts[0], width = -1
  for (let k = 1; k < ys.length; k++) {
    const y = (ys[k - 1] + ys[k]) / 2
    const xs = pts.flatMap((a, i) => { const b = pts[(i + 1) % pts.length]; return (a.y > y) !== (b.y > y) ? [a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)] : [] }).sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > width) { width = xs[i + 1] - xs[i]; best = { x: (xs[i] + xs[i + 1]) / 2, y } }
  }
  return best
}
/** Midpoints of every stretch of `a`'s edges between crossings with `b`. */
function probes(a: readonly Point[], b: readonly Point[]): Point[] {
  return a.flatMap((p, i) => {
    const q = a[(i + 1) % a.length], cuts = [0, 1]
    b.forEach((c, j) => {
      const hit = segIntersect(p, q, c, b[(j + 1) % b.length])
      if (hit) cuts.push(closestOnSegment(hit, p, q).t)
      const near = closestOnSegment(c, p, q)
      if (near.d <= OVERLAP_TOL) cuts.push(near.t)
    })
    cuts.sort((x, y) => x - y)
    return cuts.slice(1).map((t, k) => { const m = (t + cuts[k]) / 2; return { x: p.x + (q.x - p.x) * m, y: p.y + (q.y - p.y) * m } })
  })
}
const deepInside = (p: Point, poly: readonly Point[], tol: number) => pointInPolygon(p, poly) && boundaryDistance(p, poly) > tol
/** True when the two interiors share area. Touching walls and corners are not an overlap. */
export function interiorOverlap(a: readonly Point[], b: readonly Point[], tol = OVERLAP_TOL): boolean {
  return [interiorPoint(a), ...probes(a, b)].some(p => deepInside(p, b, tol)) || [interiorPoint(b), ...probes(b, a)].some(p => deepInside(p, a, tol))
}
/** `inner` lies inside `outer`, allowing it to stick out by `tol`. */
export function containsShape(outer: readonly Point[], inner: readonly Point[], tol = OVERLAP_TOL): boolean {
  return [...inner, ...probes(inner, outer), interiorPoint(inner)].every(p => pointInPolygon(p, outer) || boundaryDistance(p, outer) <= tol)
}
export type Contact = { i: number; j: number; gap: number; s0: number; s1: number }
/** Facing wall pairs: edge i of `a` and edge j of `b`, `gap` apart, overlapping from s0 to s1 along edge i. */
export function contacts(a: readonly Point[], b: readonly Point[], maxGap = MAX_GAP): Contact[] {
  const eb = edgesOf(b)
  return edgesOf(a).flatMap((e, i) => eb.flatMap((f, j) => {
    if (Math.abs(cross(e.u, f.u)) > .02 || dot(e.out, f.out) > -.99) return []
    const t0 = dot(sub(f.a, e.a), e.u), t1 = dot(sub(f.b, e.a), e.u)
    const s0 = Math.max(0, Math.min(t0, t1)), s1 = Math.min(e.length, Math.max(t0, t1))
    if (s1 - s0 <= .5) return []
    const mid = at(e.a, e.u, (s0 + s1) / 2)
    const gap = dot(sub(closestOnSegment(mid, f.a, f.b).point, mid), e.out)
    return gap >= -OVERLAP_TOL && gap <= maxGap ? [{ i, j, gap: Math.max(0, gap), s0, s1 }] : []
  }))
}

/** Snap a point onto a room corner, else a wall. `from` keeps the drawn heading: the stroke's own line meets the wall. */
export function snapToOutlines(p: Point, outlines: readonly (readonly Point[])[], tol: number, from?: Point): Point {
  let best: Point | null = null, near = tol
  for (const pts of outlines) for (const v of pts) if (gapTo(p, v) <= near) { best = v; near = gapTo(p, v) }
  if (best) return { x: best.x, y: best.y }
  for (const pts of outlines) for (const e of edgesOf(pts)) {
    const hit = closestOnSegment(p, e.a, e.b)
    if (hit.d > near) continue
    near = hit.d; best = hit.point
    if (from) {
      const d = sub(p, from), den = cross(d, e.u)
      if (Math.abs(den) > .3 * Math.hypot(d.x, d.y)) {
        const met = at(from, d, cross(sub(e.a, from), e.u) / den)
        if (gapTo(met, p) <= tol * 1.5 && closestOnSegment(met, e.a, e.b).d < .01) best = met
      }
    }
  }
  return best ?? p
}

/** The point that decides which room an object is in: inside its own shape, even when the shape is L-shaped. */
export function anchorOf(e: Entity): Point | null {
  const pts = outlineOf(e)
  if (pts) return interiorPoint(pts)
  if (e.kind === 'poly' || e.kind === 'free') {
    if (e.pts.length < 2) return e.pts[0] ?? null
    const k = Math.floor((e.pts.length - 1) / 2), a = e.pts[k], b = e.pts[k + 1]
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }
  return e.kind === 'text' ? e.at : e.kind === 'arc' ? e.c : null
}

/* ================================ planar faces ================================ */
export type Segment = { a: Point; b: Point; src: string }
export type Face = { pts: Point[]; /** sources of edge i */ srcs: string[][] }
/** All closed regions bounded by the segments, splitting at crossings and T-junctions. Dangling ends are ignored. */
export function planarFaces(segments: readonly Segment[], tol = OVERLAP_TOL): Face[] {
  const nodes: Point[] = []
  const node = (p: Point) => {
    const found = nodes.findIndex(q => gapTo(p, q) <= tol)
    return found >= 0 ? found : nodes.push({ x: p.x, y: p.y }) - 1
  }
  for (const s of segments) { node(s.a); node(s.b) }
  segments.forEach((s, i) => segments.slice(i + 1).forEach(o => { const hit = segIntersect(s.a, s.b, o.a, o.b); if (hit) node(hit) }))
  const edges = new Map<string, { a: number; b: number; srcs: Set<string> }>()
  for (const s of segments) {
    const on = nodes.map((p, n) => ({ n, ...closestOnSegment(p, s.a, s.b) })).filter(h => h.d <= tol).sort((x, y) => x.t - y.t)
    for (let k = 1; k < on.length; k++) {
      const a = on[k - 1].n, b = on[k].n
      if (a === b) continue
      const key = a < b ? `${a}-${b}` : `${b}-${a}`, edge = edges.get(key) ?? { a, b, srcs: new Set<string>() }
      edge.srcs.add(s.src); edges.set(key, edge)
    }
  }
  const angle = (from: number, to: number) => Math.atan2(nodes[to].y - nodes[from].y, nodes[to].x - nodes[from].x)
  const srcs = (a: number, b: number) => [...edges.get(a < b ? `${a}-${b}` : `${b}-${a}`)!.srcs]
  for (;;) {
    const next = new Map<number, number[]>()
    for (const e of edges.values()) { next.set(e.a, [...(next.get(e.a) ?? []), e.b]); next.set(e.b, [...(next.get(e.b) ?? []), e.a]) }
    for (const [n, list] of next) list.sort((x, y) => angle(n, x) - angle(n, y))
    const seen = new Set<string>(), loops: number[][] = [], bridges = new Set<string>()
    for (const e of edges.values()) for (const [a, b] of [[e.a, e.b], [e.b, e.a]]) {
      if (seen.has(`${a}>${b}`)) continue
      const loop: number[] = [], own = new Set<string>()
      for (let u = a, v = b; !seen.has(`${u}>${v}`);) {
        seen.add(`${u}>${v}`); own.add(`${u}>${v}`); loop.push(u)
        if (own.has(`${v}>${u}`)) bridges.add(u < v ? `${u}-${v}` : `${v}-${u}`)
        const list = next.get(v)!, w = list[(list.indexOf(u) + list.length - 1) % list.length]
        u = v; v = w
      }
      loops.push(loop)
    }
    if (bridges.size) { for (const key of bridges) edges.delete(key); continue }
    return loops.filter(l => l.length > 2 && signed(l.map(n => nodes[n])) > 1)
      .map(l => ({ pts: l.map(n => ({ ...nodes[n] })), srcs: l.map((n, i) => srcs(n, l[(i + 1) % l.length])) }))
  }
}

/* ================================ rooms of a project ================================ */
/** Every room of any project: apartment spaces, or one space for a single boundary / rectangular room. */
export function spacesOf(project: Project): Space[] {
  const room = project.room
  if (room.spaces?.length) return room.spaces
  const one = { id: project.id, name: project.name, type: 'other' as const, ceiling: room.ceiling }
  const b = room.boundary
  if (b) return [{ ...one, pts: b.vertices.map(({ x, y }) => ({ x, y })), wallIds: b.wallIds, holes: b.holes }]
  const w = room.width, d = room.depth
  return [{ ...one, pts: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }], wallIds: ['top', 'right', 'bottom', 'left'] }]
}
/** The space whose interior contains the point, if any. */
export function spaceAt(spaces: Space[], point: Point): Space | null {
  return spaces.find(s => pointInPolygon(point, s.pts) && !s.holes?.some(h => deepInside(point, h, .01))) ?? null
}

/* ================================ walls ================================ */
type Ref = PlanWall['refs'][number] & { length: number }
export function planWalls(spaces: Space[], thickness: number): PlanWall[] {
  const edges = spaces.map(s => edgesOf(s.pts))
  type Touch = { space: number; edge: number; gap: number; s0: number; s1: number }
  const touch: Touch[][][] = edges.map(list => list.map(() => []))
  spaces.forEach((a, i) => spaces.forEach((b, j) => {
    if (i !== j) for (const c of contacts(a.pts, b.pts)) touch[i][c.i].push({ space: j, edge: c.j, gap: c.gap, s0: c.s0, s1: c.s1 })
  }))
  // A room wrapping another one's corner across a wall gap: the two walls run into its own corner, leaving no stubs.
  touch.forEach((list, i) => list.forEach((after, e) => {
    const before = list[(e + list.length - 1) % list.length], length = edges[i][(e + list.length - 1) % list.length].length
    const last = [...before].sort((a, b) => b.s1 - a.s1)[0], first = [...after].sort((a, b) => a.s0 - b.s0)[0]
    if (!last || !first || last.gap < COINCIDENT || first.gap < COINCIDENT) return
    const r1 = length - last.s1, r2 = first.s0
    if (r1 > .5 && r2 > .5 && r1 <= first.gap + 1 && r2 <= last.gap + 1) { last.s1 = length; first.s0 = 0 }
  }))
  const out: PlanWall[] = []
  spaces.forEach((space, i) => edges[i].forEach((e, edge) => {
    const list = touch[i][edge], cuts = [0, e.length]
    for (const c of list) for (const s of [c.s0, c.s1]) if (cuts.every(v => Math.abs(v - s) > .5)) cuts.push(s)
    cuts.sort((a, b) => a - b)
    const pieces = cuts.slice(1).map((c1, k) => {
      const mid = (cuts[k] + c1) / 2
      return { c0: cuts[k], c1, partner: list.filter(c => c.s0 <= mid && c.s1 >= mid).sort((a, b) => a.gap - b.gap)[0] as Touch | undefined }
    })
    pieces.forEach(({ c0, c1, partner }, k) => {
      if (partner && partner.space < i) return
      const a = at(e.a, e.u, c0), b = at(e.a, e.u, c1)
      const refs: Ref[] = [{ space: space.id, wallId: space.wallIds[edge], t0: c0, t1: c1, length: e.length }]
      let lo = 0, hi = thickness
      const ids = [space.id]
      let height = space.ceiling
      if (partner) {
        const other = spaces[partner.space], f = edges[partner.space][partner.edge]
        if (partner.gap < COINCIDENT) { lo = -thickness / 2; hi = thickness / 2 } else hi = partner.gap
        refs.push({ space: other.id, wallId: other.wallIds[partner.edge], t0: dot(sub(a, f.a), f.u), t1: dot(sub(b, f.a), f.u), length: f.length })
        ids.push(other.id); height = Math.max(height, other.ceiling)
      } else {
        // The short stretch where the wall between two neighbours runs into this one is as deep as their walls.
        const prev = pieces[k - 1]?.partner, next = pieces[k + 1]?.partner
        if (prev && next && prev.gap >= COINCIDENT && next.gap >= COINCIDENT && c1 - c0 <= MAX_GAP) hi = Math.max(prev.gap, next.gap)
      }
      out.push({ id: `${space.id}|${space.wallIds[edge]}|${k}`, a, b, n: e.out, lo, hi, height, spaces: ids, refs })
    })
  }))
  return out
}
/** Openings that cut this wall, deduplicated, whichever of its spaces hosts them. */
export function holesOn(wall: PlanWall, project: Pick<Project, 'doors' | 'windows'>): WallHole[] {
  const out: WallHole[] = []
  const openings = [
    ...project.doors.map(o => ({ o, kind: 'door' as const, bottom: 0, top: o.height })),
    ...project.windows.map(o => ({ o, kind: 'window' as const, bottom: o.sill, top: o.sill + o.height })),
  ]
  for (const { o, kind, bottom, top } of openings) for (const ref of wall.refs) {
    if (ref.wallId !== (o.edge ?? o.wall)) continue
    // Rectangular rooms without edge ids measure bottom/left openings from the left/top corner, against the ring.
    const length = (ref as Ref).length
    const start = !o.edge && (o.wall === 'bottom' || o.wall === 'left') && length ? length - o.start - o.width : o.start
    const lo = Math.max(start, Math.min(ref.t0, ref.t1)), hi = Math.min(start + o.width, Math.max(ref.t0, ref.t1))
    if (hi - lo <= .5) continue
    const hole = { id: o.id, kind, start: ref.t1 >= ref.t0 ? lo - ref.t0 : ref.t0 - hi, width: hi - lo, bottom, top }
    if (!out.some(h => h.kind === kind && (h.id === o.id || Math.abs(h.start - hole.start) < 1 && Math.abs(h.width - hole.width) < 1))) out.push(hole)
    break
  }
  return out
}
const unitOf = (w: PlanWall) => { const l = gapTo(w.a, w.b) || 1e-9; return { u: { x: (w.b.x - w.a.x) / l, y: (w.b.y - w.a.y) / l }, length: l } }
const NODE = .6
/** A wall seen from one of its ends: direction into the wall and its two faces as left/right offsets. */
function leaving(w: PlanWall, node: Point) {
  const fromA = gapTo(w.a, node) <= NODE
  if (!fromA && gapTo(w.b, node) > NODE) return null
  const { u } = unitOf(w), d = fromA ? u : { x: -u.x, y: -u.y }, perp = { x: -d.y, y: d.x }
  const sigma = Math.sign(dot(w.n, perp)) || 1
  return { d, perp, sigma, right: Math.min(w.lo * sigma, w.hi * sigma), left: Math.max(w.lo * sigma, w.hi * sigma) }
}
/** Corner points of the lo and hi faces at one end, mitred against the neighbouring walls. */
function join(wall: PlanWall, all: PlanWall[], node: Point): { lo: Point; hi: Point } {
  const me = leaving(wall, node)!
  const others = all.flatMap(w => {
    // A wall handled by the cap rule below does not mitre with the gap wall it crosses.
    if (w.id === wall.id || wallCap(w, all, node)?.gap === wall.id) return []
    const v = leaving(w, node)
    if (!v) return []
    let angle = Math.atan2(dot(v.d, me.perp), dot(v.d, me.d))
    if (angle <= .001) angle += 2 * Math.PI
    return [{ ...v, angle, thick: w.hi - w.lo }]
  }).sort((a, b) => a.angle - b.angle)
  const reach = 6 * Math.max(wall.hi - wall.lo, ...others.map(o => o.thick))
  const cap = wallCap(wall, all, node)
  const corner = (k: number): Point => {
    const offset = k * me.sigma, p = at(node, me.perp, offset)
    const left = offset >= me.right + (me.left - me.right) / 2
    const v = left ? others[0] : others[others.length - 1]
    let s = cap ? -cap.extend : 0
    if (v && !cap) {
      const q = at(node, v.perp, left ? v.right : v.left), den = cross(me.d, v.d)
      if (Math.abs(den) > 1e-6) { s = cross(sub(q, p), v.d) / den; if (Math.abs(s) > reach) s = 0 }
    }
    return at(p, me.d, Math.min(s, unitOf(wall).length))
  }
  return { lo: corner(wall.lo), hi: corner(wall.hi) }
}
/**
 * The end of a gap wall where one room's outline carries on straight and the other's turns away: the turning wall
 * stops square and reaches just far enough to meet the one that carries on. Returns that reach for the turning wall.
 */
function wallCap(wall: PlanWall, all: PlanWall[], node: Point): { gap: string; extend: number } | null {
  if (wall.spaces.length > 1) return null
  const me = leaving(wall, node)
  if (!me) return null
  for (const g of all) {
    if (g.id === wall.id || g.lo !== 0 || g.spaces.length < 2) continue
    const facing = dot(me.d, g.n)
    if (Math.abs(facing) < .9) continue
    for (const end of [g.a, g.b]) {
      const near = facing > 0 ? at(end, g.n, g.hi) : end, far = facing > 0 ? end : at(end, g.n, g.hi)
      if (gapTo(near, node) > NODE) continue
      const along = unitOf(g).u
      const next = all.find(w => w.id !== g.id && w.spaces.length === 1 && (gapTo(w.a, far) <= NODE || gapTo(w.b, far) <= NODE) && Math.abs(cross(unitOf(w).u, along)) < .02)
      if (next) return { gap: g.id, extend: Math.max(0, g.hi - next.hi) }
    }
  }
  return null
}
/** Solid footprint of the stretch from..to (cm from `a`), corner joins included when from<=0 or to>=length. */
export function wallOutline(wall: PlanWall, all: PlanWall[], from: number, to: number): Point[] {
  const { u, length } = unitOf(wall)
  const square = (s: number) => ({ lo: at(wall.a, u, s, wall.n, wall.lo), hi: at(wall.a, u, s, wall.n, wall.hi) })
  const start = from <= .001 ? join(wall, all, wall.a) : square(from)
  const end = to >= length - .001 ? join(wall, all, wall.b) : square(to)
  const pts = [start.lo, end.lo, ...(to >= length - .001 ? [wall.b] : []), end.hi, start.hi, ...(from <= .001 ? [wall.a] : [])]
  return pts.filter((p, i) => gapTo(p, pts[(i + pts.length - 1) % pts.length]) > .001)
}

/**
 * RoomForm Draft geometry kernel: pure, DOM-free, centimetres everywhere (y grows downwards, angles are degrees and
 * positive = clockwise on screen, like the rest of the Draft model).
 *
 * Every editing function returns NEW arrays / objects and never mutates its input. Results are rounded with `tidy`
 * (1e-4 cm) so that 90-degree maths does not leak 1e-16 noise into documents.
 */
import { areaOf, bboxOf, corners, entityPoints, outlineOf, tidy, tidyPt } from './model'
import type { Doc, Entity, Point } from './model'

const EPS = 1e-9
type Seg = readonly [Point, Point]
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const len = (a: Point) => Math.hypot(a.x, a.y)
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const norm360 = (d: number) => ((d % 360) + 360) % 360
const edgesOfPts = (pts: readonly Point[], closed: boolean): Seg[] => {
  const out: Seg[] = [], n = pts.length
  for (let i = 0; i < (closed ? n : n - 1); i++) out.push([pts[i], pts[(i + 1) % n]])
  return out
}
const unit = (v: Point): Point => { const l = len(v); return l < EPS ? { x: 1, y: 0 } : { x: v.x / l, y: v.y / l } }

/* =============================== 1. basics =============================== */
export const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)
export const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

/** Rotate `p` about `center` by `deg` degrees (clockwise on screen, same sense as `rot` in the model). */
export function rotatePoint(p: Point, center: Point, deg: number): Point {
  const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), dx = p.x - center.x, dy = p.y - center.y
  return tidyPt({ x: center.x + dx * c - dy * s, y: center.y + dx * s + dy * c })
}

/** Mirror about an AXIS LINE: 'h' = the horizontal line y = about (y flips), 'v' = the vertical line x = about (x flips). */
export function mirrorPoints(pts: readonly Point[], axis: 'h' | 'v', about: number): Point[] {
  return pts.map(p => tidyPt(axis === 'h' ? { x: p.x, y: 2 * about - p.y } : { x: 2 * about - p.x, y: p.y }))
}

export function closestOnSegment(p: Point, a: Point, b: Point): { point: Point; t: number; d: number } {
  const ab = sub(b, a), l2 = dot(ab, ab)
  const t = l2 < EPS ? 0 : clamp(dot(sub(p, a), ab) / l2, 0, 1)
  const point = lerp(a, b, t)
  return { point, t, d: dist(p, point) }
}

/** Intersection point of segments ab and cd, proper or touching (T-junction / shared end). Collinear overlap returns the first
 *  endpoint that lies on the other segment. null when disjoint. */
export function segIntersect(a: Point, b: Point, c: Point, d: Point): Point | null {
  const r = sub(b, a), s = sub(d, c), den = cross(r, s), scale = len(r) * len(s)
  if (scale === 0 || Math.abs(den) <= 1e-9 * scale) {
    for (const q of [c, d]) if (closestOnSegment(q, a, b).d <= 1e-7) return tidyPt(q)
    for (const q of [a, b]) if (closestOnSegment(q, c, d).d <= 1e-7) return tidyPt(q)
    return null
  }
  const ca = sub(c, a), t = cross(ca, s) / den, u = cross(ca, r) / den, e = 1e-9
  if (t < -e || t > 1 + e || u < -e || u > 1 + e) return null
  return tidyPt(lerp(a, b, clamp(t, 0, 1)))
}
/** True only when the segments cross at a point interior to both. */
function properCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const r = sub(b, a), s = sub(d, c), den = cross(r, s)
  if (Math.abs(den) <= 1e-9 * len(r) * len(s) || den === 0) return false
  const ca = sub(c, a), t = cross(ca, s) / den, u = cross(ca, r) / den, e = 1e-9
  return t > e && t < 1 - e && u > e && u < 1 - e
}

/** Ray casting; points on the boundary count as inside. */
export function pointInPolygon(p: Point, pts: readonly Point[]): boolean {
  const n = pts.length
  if (n < 3) return false
  for (const [a, b] of edgesOfPts(pts, true)) if (closestOnSegment(p, a, b).d <= 1e-9) return true
  let inside = false
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = pts[i], b = pts[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}
/** Absolute shoelace area (works for concave polygons). */
export function polygonArea(pts: readonly Point[]): number {
  let s = 0
  for (const [a, b] of edgesOfPts(pts, true)) s += a.x * b.y - b.x * a.y
  return Math.abs(s) / 2
}
const signedArea = (pts: readonly Point[]) => edgesOfPts(pts, true).reduce((s, [a, b]) => s + a.x * b.y - b.x * a.y, 0) / 2
export const polygonPerimeter = (pts: readonly Point[]): number => edgesOfPts(pts, true).reduce((s, [a, b]) => s + dist(a, b), 0)

/** false for < 3 points, duplicate consecutive points, zero area, spikes that fold back on themselves, or any crossing edges. */
export function isSimplePolygon(pts: readonly Point[]): boolean {
  const n = pts.length
  if (n < 3) return false
  for (let i = 0; i < n; i++) if (dist(pts[i], pts[(i + 1) % n]) < 1e-9) return false
  if (Math.abs(signedArea(pts)) < 1e-9) return false
  for (let i = 0; i < n; i++) {                                   // a vertex where the path reverses onto itself
    const u = sub(pts[i], pts[(i + n - 1) % n]), v = sub(pts[(i + 1) % n], pts[i])
    if (Math.abs(cross(u, v)) <= 1e-9 * len(u) * len(v) && dot(u, v) < 0) return false
  }
  const e = edgesOfPts(pts, true)
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (j === i + 1 || (i === 0 && j === n - 1)) continue          // adjacent edges only meet at their shared vertex
    if (segIntersect(e[i][0], e[i][1], e[j][0], e[j][1])) return false
  }
  return true
}

/* ============================ shared entity helpers ============================ */
const isEntity = (x: Entity | Point): x is Entity => 'kind' in x

function centroid(pts: readonly Point[]): Point {
  if (!pts.length) return { x: 0, y: 0 }
  const a = signedArea(pts)
  if (pts.length >= 3 && Math.abs(a) > EPS) {
    let cx = 0, cy = 0
    for (const [p, q] of edgesOfPts(pts, true)) { const f = p.x * q.y - q.x * p.y; cx += (p.x + q.x) * f; cy += (p.y + q.y) * f }
    return { x: cx / (6 * a), y: cy / (6 * a) }
  }
  return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length }
}
function arcPoints(e: { c: Point; r: number; a0: number; a1: number }, steps = 32): Point[] {
  const span = norm360(e.a1 - e.a0)
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = (e.a0 + span * i / steps) * Math.PI / 180
    return { x: e.c.x + e.r * Math.cos(a), y: e.c.y + e.r * Math.sin(a) }
  })
}
/** Straight edges of an entity (rect/wardrobe/poly only). */
function entitySegs(e: Entity): Seg[] {
  if (e.kind === 'rect' || e.kind === 'wardrobe') return edgesOfPts(corners(e), true)
  if (e.kind === 'poly') return edgesOfPts(e.pts, e.closed)
  return []
}
/** Vertex handles: rect/wardrobe corners 0..3, poly points, arc ends. */
function vertsOf(e: Entity): Point[] {
  if (e.kind === 'rect' || e.kind === 'wardrobe') return corners(e)
  if (e.kind === 'poly') return e.pts
  if (e.kind === 'arc') { const p = arcPoints(e, 1); return [p[0], p[1]] }
  return []
}
/** A representative centre: centroid (area entities), centre (circle/arc), mean of points (open shapes), anchor (text). */
function refPoint(x: Entity | Point): Point {
  if (!isEntity(x)) return x
  if (x.kind === 'rect' || x.kind === 'wardrobe') return centroid(corners(x))
  if (x.kind === 'poly' || x.kind === 'free') return centroid(x.pts)
  if (x.kind === 'circle' || x.kind === 'arc') return x.c
  if (x.kind === 'text') return x.at
  return { x: 0, y: 0 }
}

/* ============================== 2. hit testing ============================== */
export type Hit = { id: string; part: 'vertex' | 'edge' | 'body'; index: number }

/**
 * Priority vertex > edge > body. Vertices/edges: nearest within `tol` wins (later entity wins ties). Bodies: the smallest area wins
 * (a wardrobe inside a room beats the room; text/freehand count as area 0), later entity wins ties.
 * Vertices: rect/wardrobe corners 0..3, poly points, arc ends 0/1. Edges: rect/wardrobe 0..3, poly edge index, circle/arc
 * circumference (index 0). Bodies: filled rect/wardrobe/closed poly/circle, text (bbox, `at` = baseline-left, width ~0.6*size per
 * char), freehand (within max(tol, width/2) of the stroke; index = segment). Open polys have no body; openings have no geometry
 * of their own and are never hit. Locked entities ARE hit; callers handle locking.
 */
export function hitTest(doc: Doc, p: Point, tol: number): Hit | null {
  let bv: { d: number; h: Hit } | null = null, be: { d: number; h: Hit } | null = null, bb: { a: number; h: Hit } | null = null
  const offerV = (d: number, h: Hit) => { if (!bv || d <= bv.d + EPS) bv = { d, h } }
  const offerE = (d: number, h: Hit) => { if (!be || d <= be.d + EPS) be = { d, h } }
  const offerB = (a: number, h: Hit) => { if (!bb || a <= bb.a + EPS) bb = { a, h } }
  for (const e of doc.entities) {
    if (e.kind === 'door' || e.kind === 'window') continue
    if (e.kind !== 'text') {
      const pts = entityPoints(e)
      if (!pts.length) continue
      const bx = bboxOf(pts), pad = tol + (e.kind === 'free' ? e.width / 2 : 0)
      if (p.x < bx.x - pad || p.x > bx.x + bx.w + pad || p.y < bx.y - pad || p.y > bx.y + bx.d + pad) continue
    }
    vertsOf(e).forEach((v, i) => { const d = dist(p, v); if (d <= tol) offerV(d, { id: e.id, part: 'vertex', index: i }) })
    entitySegs(e).forEach(([a, b], i) => { const d = closestOnSegment(p, a, b).d; if (d <= tol) offerE(d, { id: e.id, part: 'edge', index: i }) })
    if (e.kind === 'circle') {
      const d = Math.abs(dist(p, e.c) - e.r)
      if (d <= tol) offerE(d, { id: e.id, part: 'edge', index: 0 })
      if (dist(p, e.c) <= e.r) offerB(areaOf(e) ?? 0, { id: e.id, part: 'body', index: 0 })
    } else if (e.kind === 'arc') {
      const ang = norm360(Math.atan2(p.y - e.c.y, p.x - e.c.x) * 180 / Math.PI), span = norm360(e.a1 - e.a0)
      const d = Math.abs(dist(p, e.c) - e.r)
      if (d <= tol && norm360(ang - e.a0) <= span) offerE(d, { id: e.id, part: 'edge', index: 0 })
    } else if (e.kind === 'text') {
      const lines=e.text.split('\n'), w=Math.max(1,...lines.map(s=>s.length))*e.size*.68
      const q=rotatePoint(p,e.at,-(e.rotation??0)), left=e.at.x-(e.align==='middle'?w/2:e.align==='end'?w:0)
      if (q.x >= left - tol && q.x <= left + w + tol && q.y >= e.at.y - e.size - tol && q.y <= e.at.y + e.size * (.25 + 1.25*(lines.length-1)) + tol) offerB(0, { id: e.id, part: 'body', index: 0 })
    } else if (e.kind === 'free') {
      edgesOfPts(e.pts, false).forEach(([a, b], i) => { if (closestOnSegment(p, a, b).d <= Math.max(tol, e.width / 2)) offerB(0, { id: e.id, part: 'body', index: i }) })
      if (e.pts.length === 1 && dist(p, e.pts[0]) <= Math.max(tol, e.width / 2)) offerB(0, { id: e.id, part: 'body', index: 0 })
    } else {
      const o = e.kind === 'rect' || e.kind === 'wardrobe' ? corners(e) : e.kind === 'poly' && e.closed ? e.pts : null
      if (o && pointInPolygon(p, o)) offerB(areaOf(e) ?? 0, { id: e.id, part: 'body', index: 0 })
    }
  }
  const v = bv as { d: number; h: Hit } | null, ed = be as { d: number; h: Hit } | null, b = bb as { a: number; h: Hit } | null
  return v?.h ?? ed?.h ?? b?.h ?? null
}

/* ================================ 3. snapping ================================ */
export type SnapKind = 'endpoint' | 'midpoint' | 'intersection' | 'center' | 'perpendicular' | 'grid' | 'angle' | 'align-x' | 'align-y' | 'edge' | 'none'
export type SnapOptions = {
  tol: number; exclude?: string[]; from?: Point
  endpoint?: boolean; midpoint?: boolean; intersection?: boolean; center?: boolean
  perpendicular?: boolean; edge?: boolean; grid?: boolean; gridSize?: number; angle?: boolean; angleStep?: number; align?: boolean
}
export type SnapResult = { point: Point; kind: SnapKind; guides: { a: Point; b: Point }[] }

/**
 * Snap `p`. endpoint/midpoint/intersection/center are ON unless `=== false`; perpendicular (needs `from`), align, angle (needs
 * `from`) and grid are ON only when `=== true`. Class priority: endpoint, intersection, midpoint, center, perpendicular, align,
 * angle, grid; inside a class the nearest candidate within `tol` wins (first found on ties, so results are deterministic).
 * Endpoints are rect/wardrobe corners, poly points, arc ends, circle quadrant points and text anchors. Midpoints / intersections /
 * perpendicular feet use straight edges only (rect, wardrobe, poly); intersections are only taken BETWEEN different entities. Angle snaps within 3 degrees of a multiple of `angleStep`
 * (default 45) keeping the distance from `from`. Grid (default 10 cm) ALWAYS rounds when enabled (it is the fallback), so it is
 * not limited by `tol`.
 */
export function snapPoint(doc: Doc, p: Point, o: SnapOptions): SnapResult {
  const { tol } = o, skip = new Set(o.exclude ?? [])
  const ents = doc.entities.filter(e => !skip.has(e.id))
  const verts: Point[] = [], centers: Point[] = [], segs: Seg[] = [], owner: number[] = []
  for (const [ei, e] of ents.entries()) {
    verts.push(...vertsOf(e))
    if (e.kind === 'circle') verts.push({ x: e.c.x + e.r, y: e.c.y }, { x: e.c.x, y: e.c.y + e.r }, { x: e.c.x - e.r, y: e.c.y }, { x: e.c.x, y: e.c.y - e.r })
    if (e.kind === 'text') verts.push(e.at)
    for (const sg of entitySegs(e)) { segs.push(sg); owner.push(ei) }
    if (e.kind === 'circle' || e.kind === 'arc') centers.push(e.c)
    else if (e.kind === 'rect' || e.kind === 'wardrobe' || (e.kind === 'poly' && e.closed)) centers.push(refPoint(e))
  }
  const nearest = (cands: Point[]): Point | null => {
    let best: Point | null = null, bd = Infinity
    for (const c of cands) { const d = dist(c, p); if (d <= tol && d < bd) { best = c; bd = d } }
    return best
  }
  const done = (point: Point, kind: SnapKind, guides: { a: Point; b: Point }[] = []): SnapResult => ({ point: tidyPt(point), kind, guides })
  const on = (v: boolean | undefined) => v !== false, only = (v: boolean | undefined) => v === true

  if (on(o.endpoint)) { const c = nearest(verts); if (c) return done(c, 'endpoint') }
  if (on(o.intersection)) {
    const near = segs.map((sg, i) => ({ sg, o: owner[i] })).filter(({ sg: [a, b] }) => Math.min(a.x, b.x) - tol <= p.x && p.x <= Math.max(a.x, b.x) + tol && Math.min(a.y, b.y) - tol <= p.y && p.y <= Math.max(a.y, b.y) + tol)
    const hits: Point[] = []
    for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) {
      if (near[i].o === near[j].o) continue                           // an entity's own corners are endpoints, not intersections
      const x = segIntersect(near[i].sg[0], near[i].sg[1], near[j].sg[0], near[j].sg[1]); if (x) hits.push(x)
    }
    const c = nearest(hits); if (c) return done(c, 'intersection')
  }
  if (on(o.midpoint)) { const c = nearest(segs.map(([a, b]) => lerp(a, b, 0.5))); if (c) return done(c, 'midpoint') }
  if (on(o.center)) { const c = nearest(centers); if (c) return done(c, 'center') }
  if (only(o.perpendicular) && o.from) {
    const from = o.from, feet: Point[] = []
    for (const [a, b] of segs) { const f = closestOnSegment(from, a, b); if (f.t > EPS && f.t < 1 - EPS && f.d > EPS) feet.push(f.point) }
    const c = nearest(feet); if (c) return done(c, 'perpendicular', [{ a: from, b: c }])
  }
  if (only(o.align)) {
    let bx: Point | null = null, by: Point | null = null
    for (const v of verts) {
      const ox = Math.abs(v.x - p.x), oy = Math.abs(v.y - p.y)
      if (ox <= tol && (!bx || ox < Math.abs(bx.x - p.x) - EPS || (Math.abs(ox - Math.abs(bx.x - p.x)) <= EPS && dist(v, p) < dist(bx, p)))) bx = v
      if (oy <= tol && (!by || oy < Math.abs(by.y - p.y) - EPS || (Math.abs(oy - Math.abs(by.y - p.y)) <= EPS && dist(v, p) < dist(by, p)))) by = v
    }
    if (bx && by) {
      const pt = { x: bx.x, y: by.y }, kind: SnapKind = Math.abs(bx.x - p.x) <= Math.abs(by.y - p.y) ? 'align-x' : 'align-y'
      return done(pt, kind, [{ a: bx, b: pt }, { a: by, b: pt }])
    }
    if (bx) return done({ x: bx.x, y: p.y }, 'align-x', [{ a: bx, b: { x: bx.x, y: p.y } }])
    if (by) return done({ x: p.x, y: by.y }, 'align-y', [{ a: by, b: { x: p.x, y: by.y } }])
  }
  if (only(o.angle) && o.from) {
    const step = o.angleStep && o.angleStep > 0 ? o.angleStep : 45, v = sub(p, o.from), l = len(v)
    if (l > EPS) {
      const ang = Math.atan2(v.y, v.x) * 180 / Math.PI, snapped = Math.round(ang / step) * step
      let diff = Math.abs(ang - snapped); diff = Math.min(diff, 360 - diff)
      if (diff <= 3) {
        const r = snapped * Math.PI / 180, pt = { x: o.from.x + l * Math.cos(r), y: o.from.y + l * Math.sin(r) }
        return done(pt, 'angle', [{ a: o.from, b: tidyPt(pt) }])
      }
    }
  }
  if (o.edge) {
    const edges = doc.entities.filter(e => !o.exclude?.includes(e.id) && (e.role==='room' || e.role==='wall')).flatMap(entitySegs)
    const best = edges.map(([a,b]) => closestOnSegment(p,a,b)).filter(q => q.d <= o.tol).sort((a,b) => a.d-b.d)[0]
    if (best) return done(best.point, 'edge')
  }
  if (only(o.grid)) {
    const g = o.gridSize && o.gridSize > 0 ? o.gridSize : 10
    return done({ x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g }, 'grid')
  }
  return { point: { x: p.x, y: p.y }, kind: 'none', guides: [] }
}

/* ========================= 4. distances between things ========================= */
export type Measure = { pa: Point; pb: Point; dist: number; dx: number; dy: number }
type Prim = { t: 's'; a: Point; b: Point } | { t: 'c'; c: Point; r: number }
type PD = { pa: Point; pb: Point; d: number }

function primsOf(x: Entity | Point): Prim[] {
  const segsOf = (s: Seg[]): Prim[] => s.map(([a, b]) => ({ t: 's', a, b }))
  if (!isEntity(x)) return [{ t: 's', a: x, b: x }]
  switch (x.kind) {
    case 'rect': case 'wardrobe': return segsOf(edgesOfPts(corners(x), true))
    case 'poly': return x.pts.length === 1 ? segsOf([[x.pts[0], x.pts[0]]]) : segsOf(edgesOfPts(x.pts, x.closed))
    case 'free': return x.pts.length === 1 ? segsOf([[x.pts[0], x.pts[0]]]) : segsOf(edgesOfPts(x.pts, false))
    case 'circle': return [{ t: 'c', c: x.c, r: x.r }]
    case 'arc': return segsOf(edgesOfPts(arcPoints(x), false))
    case 'text': return segsOf([[x.at, x.at]])
    default: return [{ t: 's', a: { x: 0, y: 0 }, b: { x: 0, y: 0 } }]       // openings have no geometry of their own
  }
}
function segSeg(a: Point, b: Point, c: Point, d: Point): PD {
  const x = segIntersect(a, b, c, d)
  if (x) return { pa: x, pb: x, d: 0 }
  const cands: PD[] = []
  for (const q of [a, b]) { const f = closestOnSegment(q, c, d); cands.push({ pa: q, pb: f.point, d: f.d }) }
  for (const q of [c, d]) { const f = closestOnSegment(q, a, b); cands.push({ pa: f.point, pb: q, d: f.d }) }
  return cands.reduce((m, q) => q.d < m.d ? q : m)
}
function segCircle(a: Point, b: Point, c: Point, r: number): PD {
  const q = closestOnSegment(c, a, b), dmin = q.d, far = dist(c, a) >= dist(c, b) ? a : b, dmax = dist(c, far)
  if (dmin > r) return { pa: q.point, pb: tidyPt({ x: c.x + (q.point.x - c.x) / dmin * r, y: c.y + (q.point.y - c.y) / dmin * r }), d: dmin - r }
  if (dmax < r) { const u = unit(sub(far, c)); return { pa: far, pb: { x: c.x + u.x * r, y: c.y + u.y * r }, d: r - dmax } }
  const f = sub(a, c), dv = sub(b, a), A = dot(dv, dv), B = 2 * dot(f, dv), C = dot(f, f) - r * r
  let t = 0
  if (A > EPS) { const disc = Math.sqrt(Math.max(0, B * B - 4 * A * C)); const ts = [(-B - disc) / (2 * A), (-B + disc) / (2 * A)].filter(v => v >= -1e-9 && v <= 1 + 1e-9); t = clamp(ts.length ? ts[0] : 0, 0, 1) }
  const x = lerp(a, b, t)
  return { pa: x, pb: x, d: 0 }
}
function circCirc(c1: Point, r1: number, c2: Point, r2: number): PD {
  const d = dist(c1, c2), at = (c: Point, r: number, u: Point): Point => ({ x: c.x + u.x * r, y: c.y + u.y * r })
  if (d < EPS) { const u = { x: 1, y: 0 }; return { pa: at(c1, r1, u), pb: at(c2, r2, u), d: Math.abs(r1 - r2) } }
  const u = { x: (c2.x - c1.x) / d, y: (c2.y - c1.y) / d }
  if (d > r1 + r2) return { pa: at(c1, r1, u), pb: at(c2, r2, { x: -u.x, y: -u.y }), d: d - r1 - r2 }
  if (d < Math.abs(r1 - r2)) {
    const v = r1 > r2 ? u : { x: -u.x, y: -u.y }
    return { pa: at(c1, r1, v), pb: at(c2, r2, v), d: Math.abs(r1 - r2) - d }
  }
  const a = (d * d + r1 * r1 - r2 * r2) / (2 * d), h = Math.sqrt(Math.max(0, r1 * r1 - a * a))
  const x = { x: c1.x + u.x * a - u.y * h, y: c1.y + u.y * a + u.x * h }
  return { pa: x, pb: x, d: 0 }
}
function primDist(p: Prim, q: Prim): PD {
  if (p.t === 's' && q.t === 's') return segSeg(p.a, p.b, q.a, q.b)
  if (p.t === 's' && q.t === 'c') return segCircle(p.a, p.b, q.c, q.r)
  if (p.t === 'c' && q.t === 's') { const r = segCircle(q.a, q.b, p.c, p.r); return { pa: r.pb, pb: r.pa, d: r.d } }
  if (p.t === 'c' && q.t === 'c') return circCirc(p.c, p.r, q.c, q.r)
  return { pa: { x: 0, y: 0 }, pb: { x: 0, y: 0 }, d: 0 }
}

/**
 * 'edge': minimum distance between the OUTLINES (0 when they cross/touch; a body fully inside another gives its clearance to the
 * outline); pa lies on `a`, pb on `b`. 'center' / 'point': between representative points (polygon centroid, circle centre, text
 * anchor, mean of points for open shapes, or the Point itself). Openings have no geometry and measure as a point at (0,0).
 */
export function measureBetween(a: Entity | Point, b: Entity | Point, mode: 'edge' | 'center' | 'point'): Measure {
  let pa: Point, pb: Point
  if (mode === 'edge') {
    const A = primsOf(a), B = primsOf(b)
    let best: PD | null = null
    for (const p of A) for (const q of B) { const r = primDist(p, q); if (!best || r.d < best.d - EPS) best = r }
    pa = best ? best.pa : { x: 0, y: 0 }; pb = best ? best.pb : { x: 0, y: 0 }
  } else { pa = refPoint(a); pb = refPoint(b) }
  pa = tidyPt(pa); pb = tidyPt(pb)
  return { pa, pb, dist: tidy(dist(pa, pb)), dx: tidy(pb.x - pa.x), dy: tidy(pb.y - pa.y) }
}

/**
 * Clear space between two area outlines measured only along `axis` ('x' = horizontal gap). Exact for polygons: the minimum over
 * every vertex of one outline shot along +/- the axis at the edges of the other, keeping only rays whose path is free of the
 * shooter's own body. Two separate bodies give the gap between facing sides; a body nested inside another gives its clearance to
 * the nearest side. null when either has no outline, when the outlines properly cross, or when nothing faces the other along that
 * axis (their projections on the other axis do not overlap). Touching outlines give gap 0. `from` is on `a`, `to` on `b`.
 */
export function gapAlongAxis(a: Entity, b: Entity, axis: 'x' | 'y'): { gap: number; from: Point; to: Point } | null {
  const oa = outlineOf(a), ob = outlineOf(b)
  if (!oa || !ob) return null
  const sw = (p: Point): Point => axis === 'x' ? p : { x: p.y, y: p.x }
  const A = oa.map(sw), B = ob.map(sw)
  const ea = edgesOfPts(A, true), eb = edgesOfPts(B, true)
  for (const [p, q] of ea) for (const [r, s] of eb) if (properCross(p, q, r, s)) return null
  let best: { gap: number; from: Point; to: Point } | null = null
  const shoot = (S: Point[], se: Seg[], te: Seg[], shooterIsA: boolean) => {
    for (const v of S) for (const sx of [1, -1]) {
      let hit: Point | null = null, hd = Infinity
      for (const [c, d] of te) {
        if (Math.abs(c.y - d.y) < EPS) continue
        const u = (v.y - c.y) / (d.y - c.y)
        if (u < -EPS || u > 1 + EPS) continue
        const hx = c.x + u * (d.x - c.x), g = (hx - v.x) * sx
        if (g < -EPS) continue
        if (g < hd) { hd = g; hit = { x: hx, y: v.y } }
      }
      if (!hit) continue
      if (hd > EPS) {
        const mid = lerp(v, hit, 0.5)
        if (pointInPolygon(mid, S)) continue
        if (se.some(([c, d]) => properCross(v, hit as Point, c, d))) continue
      }
      const g = Math.max(0, hd)
      if (!best || g < best.gap - EPS) best = shooterIsA ? { gap: g, from: v, to: hit } : { gap: g, from: hit, to: v }
    }
  }
  shoot(A, ea, eb, true)
  shoot(B, eb, ea, false)
  const r = best as { gap: number; from: Point; to: Point } | null
  return r ? { gap: tidy(r.gap), from: tidyPt(sw(r.from)), to: tidyPt(sw(r.to)) } : null
}

/** Angle at `p1` between rays to p0 and p2, in degrees 0..180 (0 when a ray has zero length). */
export function angleBetween(p0: Point, p1: Point, p2: Point): number {
  const u = sub(p0, p1), v = sub(p2, p1)
  if (len(u) < EPS || len(v) < EPS) return 0
  return Math.atan2(Math.abs(cross(u, v)), dot(u, v)) * 180 / Math.PI
}

/* ============================ 5. editing operations ============================ */
const tidyPts = (pts: readonly Point[]) => pts.map(tidyPt)

/**
 * Insert a vertex on edge `edgeIndex` at `distFromStart` cm from that edge's start. Edge i runs pts[i] -> pts[i+1]; for a closed
 * polygon (`closed` = true) the last edge (n-1) wraps to pts[0] and the new vertex is appended. null when the edge does not exist
 * or the distance is not strictly inside the edge. Total outline length is preserved.
 */
export function splitSegment(pts: readonly Point[], edgeIndex: number, distFromStart: number, closed = false): Point[] | null {
  const n = pts.length
  if (n < 2 || !Number.isInteger(edgeIndex) || edgeIndex < 0 || edgeIndex >= (closed ? n : n - 1)) return null
  const a = pts[edgeIndex], b = pts[(edgeIndex + 1) % n], l = dist(a, b)
  if (!(distFromStart > 1e-6 && distFromStart < l - 1e-6)) return null
  const v = tidyPt(lerp(a, b, distFromStart / l)), out = tidyPts(pts)
  out.splice(edgeIndex + 1, 0, v)
  return out
}

/**
 * Remove the part of edge `edgeIndex` on the clicked side. The edge is cut at every crossing with the `cutters` (open polylines);
 * the span between the nearest crossing before `atPoint` and the nearest after it (or the edge end when there is none) is deleted.
 * Open input -> the remaining pieces (those with >= 2 points; possibly an empty list). Closed input -> one open polyline that
 * starts after the gap and ends before it. null when the edge never crosses a cutter (nothing to trim) or the edge is invalid.
 */
export function trimSegment(pts: readonly Point[], closed: boolean, edgeIndex: number, atPoint: Point, cutters: readonly (readonly Point[])[]): Point[][] | null {
  const n = pts.length
  if (n < 2 || (closed && n < 3) || !Number.isInteger(edgeIndex) || edgeIndex < 0 || edgeIndex >= (closed ? n : n - 1)) return null
  const A = pts[edgeIndex], B = pts[(edgeIndex + 1) % n], ab = sub(B, A), l2 = dot(ab, ab)
  if (l2 < EPS) return null
  const ts: number[] = []
  for (const c of cutters) for (let j = 0; j + 1 < c.length; j++) {
    const x = segIntersect(A, B, c[j], c[j + 1])
    if (x) { const t = dot(sub(x, A), ab) / l2; if (t > 1e-6 && t < 1 - 1e-6) ts.push(t) }
  }
  if (!ts.length) return null
  const tc = closestOnSegment(atPoint, A, B).t
  const before = ts.filter(t => t <= tc), after = ts.filter(t => t > tc)
  const lo = before.length ? Math.max(...before) : null, hi = after.length ? Math.min(...after) : null
  const P = (t: number) => lerp(A, B, t)
  if (closed) {
    const rot = [...pts.slice(edgeIndex + 1), ...pts.slice(0, edgeIndex + 1)]
    return [tidyPts([...(hi !== null ? [P(hi)] : []), ...rot, ...(lo !== null ? [P(lo)] : [])])]
  }
  const left = [...pts.slice(0, edgeIndex + 1), ...(lo !== null ? [P(lo)] : [])]
  const right = [...(hi !== null ? [P(hi)] : []), ...pts.slice(edgeIndex + 1)]
  return [left, right].filter(s => s.length >= 2).map(tidyPts)
}

/**
 * Extend line a-b beyond endpoint `end` along its own direction to the nearest crossing with any target polyline (open
 * polylines; repeat the first point to close one). Returns the new endpoint, or null when nothing is ahead.
 */
export function extendSegment(a: Point, b: Point, end: 'a' | 'b', targets: readonly (readonly Point[])[]): Point | null {
  const o = end === 'a' ? a : b, other = end === 'a' ? b : a
  if (dist(a, b) < EPS) return null
  const dir = unit(sub(o, other))
  let best = Infinity
  for (const t of targets) for (let j = 0; j + 1 < t.length; j++) {
    const c = t[j], s = sub(t[j + 1], c), den = cross(dir, s)
    if (Math.abs(den) <= 1e-12 * Math.max(1, len(s))) continue
    const oc = sub(c, o), k = cross(oc, s) / den, u = cross(oc, dir) / den
    if (k > 1e-7 && u >= -1e-9 && u <= 1 + 1e-9 && k < best) best = k
  }
  return best === Infinity ? null : tidyPt({ x: o.x + dir.x * best, y: o.y + dir.y * best })
}

/**
 * Parallel copy of a simple closed polygon. distance > 0 grows it, < 0 shrinks it, whatever the winding. Corners are mitred.
 * null if the polygon is invalid, if an edge would reverse or vanish (collapse), or if the result self-intersects.
 */
export function offsetPolygon(pts: readonly Point[], distance: number): Point[] | null {
  if (!isSimplePolygon(pts)) return null
  if (distance === 0) return tidyPts(pts)
  const n = pts.length, ccw = signedArea(pts) > 0
  const lines = edgesOfPts(pts, true).map(([a, b]) => {
    const u = unit(sub(b, a)), nrm = ccw ? { x: u.y, y: -u.x } : { x: -u.y, y: u.x }       // outward normal
    return { p: { x: a.x + nrm.x * distance, y: a.y + nrm.y * distance }, u }
  })
  const out: Point[] = []
  for (let i = 0; i < n; i++) {
    const l1 = lines[(i + n - 1) % n], l2 = lines[i], den = cross(l1.u, l2.u)
    if (Math.abs(den) < 1e-9) { out.push(l2.p); continue }                                  // collinear vertex
    const t = cross(sub(l2.p, l1.p), l2.u) / den
    out.push({ x: l1.p.x + l1.u.x * t, y: l1.p.y + l1.u.y * t })
  }
  for (let i = 0; i < n; i++) {
    const a = out[i], b = out[(i + 1) % n], v = sub(b, a)
    if (dot(v, lines[i].u) <= 1e-6) return null
  }
  const res = tidyPts(out)
  if (!isSimplePolygon(res) || signedArea(res) * signedArea(pts) <= 0) return null
  return res
}

/**
 * Parallel copy of line a-b. side 1 is the right-hand side when travelling a -> b on screen (y down), -1 the left.
 * null for a zero-length line.
 */
export function offsetLine(a: Point, b: Point, distance: number, side: 1 | -1): { a: Point; b: Point } | null {
  const d = sub(b, a), l = len(d)
  if (l < EPS) return null
  const nx = -d.y / l * side * distance, ny = d.x / l * side * distance
  return { a: tidyPt({ x: a.x + nx, y: a.y + ny }), b: tidyPt({ x: b.x + nx, y: b.y + ny }) }
}

/**
 * Round the corner prev-corner-next with an arc of `radius`. t0 lies on corner->prev, t1 on corner->next, both `radius/tan(theta/2)`
 * from the corner. `sweep` is the signed arc angle t0 -> t1 in degrees (positive = clockwise on screen); |sweep| = 180 - theta.
 * null for radius <= 0, collinear points, or when the tangent points fall beyond either neighbouring vertex.
 */
export function filletCorner(prev: Point, corner: Point, next: Point, radius: number): { t0: Point; t1: Point; center: Point; sweep: number } | null {
  const l1 = dist(prev, corner), l2 = dist(next, corner)
  if (!(radius > 0) || l1 < EPS || l2 < EPS) return null
  const u1 = unit(sub(prev, corner)), u2 = unit(sub(next, corner))
  const theta = Math.acos(clamp(dot(u1, u2), -1, 1))
  if (theta < 1e-6 || theta > Math.PI - 1e-6) return null
  const t = radius / Math.tan(theta / 2)
  if (t > l1 + 1e-9 || t > l2 + 1e-9) return null
  const bis = unit({ x: u1.x + u2.x, y: u1.y + u2.y }), cd = radius / Math.sin(theta / 2)
  const center = { x: corner.x + bis.x * cd, y: corner.y + bis.y * cd }
  const t0 = { x: corner.x + u1.x * t, y: corner.y + u1.y * t }, t1 = { x: corner.x + u2.x * t, y: corner.y + u2.y * t }
  let sweep = Math.atan2(t1.y - center.y, t1.x - center.x) * 180 / Math.PI - Math.atan2(t0.y - center.y, t0.x - center.x) * 180 / Math.PI
  sweep = ((sweep + 540) % 360) - 180                                                      // (-180, 180]
  return { t0: tidyPt(t0), t1: tidyPt(t1), center: tidyPt(center), sweep: tidy(sweep) }
}

/** Cut the corner: p0 is `d1` cm from the corner towards prev, p1 is `d2` cm towards next. null for d <= 0, collinear, or too long. */
export function chamferCorner(prev: Point, corner: Point, next: Point, d1: number, d2: number): { p0: Point; p1: Point } | null {
  const l1 = dist(prev, corner), l2 = dist(next, corner)
  if (!(d1 > 0) || !(d2 > 0) || l1 < EPS || l2 < EPS || d1 > l1 + 1e-9 || d2 > l2 + 1e-9) return null
  const u1 = unit(sub(prev, corner)), u2 = unit(sub(next, corner)), theta = Math.acos(clamp(dot(u1, u2), -1, 1))
  if (theta < 1e-6 || theta > Math.PI - 1e-6) return null
  return { p0: tidyPt({ x: corner.x + u1.x * d1, y: corner.y + u1.y * d1 }), p1: tidyPt({ x: corner.x + u2.x * d2, y: corner.y + u2.y * d2 }) }
}

/**
 * Merge two polylines whose ends meet within `tol` (reversing as needed). The closest qualifying pairing wins; ties prefer
 * a.end-b.start, a.end-b.end, a.start-b.start, a.start-b.end. The joint is kept once (a's coordinates). null if nothing meets.
 */
export function joinPolylines(a: readonly Point[], b: readonly Point[], tol: number): Point[] | null {
  if (a.length < 2 || b.length < 2) return null
  const ra = [...a].reverse(), rb = [...b].reverse()
  const options: { d: number; first: readonly Point[]; second: readonly Point[] }[] = [
    { d: dist(a[a.length - 1], b[0]), first: a, second: b },
    { d: dist(a[a.length - 1], b[b.length - 1]), first: a, second: rb },
    { d: dist(a[0], b[0]), first: ra, second: b },
    { d: dist(a[0], b[b.length - 1]), first: b, second: a },
  ]
  let best: (typeof options)[number] | null = null
  for (const o of options) if (o.d <= tol && (!best || o.d < best.d - EPS)) best = o
  return best ? tidyPts([...best.first, ...best.second.slice(1)]) : null
}

/* ===================== 6. openings: nearest wall position ===================== */
/** Nearest edge of a wall outline to `p` within `tol`: its index, the distance from that edge's start to the foot of the
 *  perpendicular (cm, along the edge) and the perpendicular distance. null when no edge is within `tol`. Lowest index wins ties. */
export function projectOnWall(pts: readonly Point[], closed: boolean, p: Point, tol: number): { edge: number; offset: number; distance: number } | null {
  let best: { edge: number; offset: number; distance: number } | null = null
  edgesOfPts(pts, closed).forEach(([a, b], i) => {
    const f = closestOnSegment(p, a, b)
    if (f.d <= tol && (!best || f.d < best.distance - EPS)) best = { edge: i, offset: tidy(f.t * dist(a, b)), distance: tidy(f.d) }
  })
  return best
}

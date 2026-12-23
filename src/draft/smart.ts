/**
 * Smart Draw: turns a rough pointer stroke into clean, editable polyline geometry. Pure, no DOM.
 * All coordinates are centimetres; `px` is the size of one screen pixel in cm (1 / zoom), so every
 * tolerance matches what the person saw while drawing, at any zoom level.
 */
import { newPoly, shoelace, tidy, type Doc, type Point, type Poly } from './model'
import { boundaryIssue } from '../roomBoundary'
import { pointInPolygon } from './geom'

export type SmartPrefs = {
  recognize: boolean; snap: boolean; angle: boolean; angle45: boolean; free: boolean; sensitivity: 1 | 2 | 3
}
export const defaultSmart = (): SmartPrefs => ({ recognize: true, snap: true, angle: true, angle45: true, free: false, sensitivity: 2 })
export type Recognized = { pts: Point[]; closed: boolean; certain: boolean }

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const length = (p: readonly Point[]) => p.reduce((s, q, i) => i ? s + dist(p[i - 1], q) : 0, 0)

function resample(p: readonly Point[], step: number): Point[] {
  const out = [p[0]]
  let prev = p[0], carry = 0
  for (let i = 1; i < p.length; i++) {
    let d = dist(prev, p[i])
    while (carry + d >= step) {
      const t = (step - carry) / d
      prev = { x: prev.x + (p[i].x - prev.x) * t, y: prev.y + (p[i].y - prev.y) * t }
      out.push(prev); d = dist(prev, p[i]); carry = 0
    }
    carry += d; prev = p[i]
  }
  const last = p[p.length - 1]
  if (dist(out[out.length - 1], last) > step / 4) out.push(last)
  return out
}
function toSegment(q: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy
  const t = l ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / l)) : 0
  return dist(q, { x: a.x + dx * t, y: a.y + dy * t })
}
/** Ramer-Douglas-Peucker, returning indices into `p`. */
function simplify(p: readonly Point[], eps: number): number[] {
  const keep = new Set([0, p.length - 1]), stack: [number, number][] = [[0, p.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    let at = -1, worst = eps
    for (let i = a + 1; i < b; i++) { const d = toSegment(p[i], p[a], p[b]); if (d > worst) { worst = d; at = i } }
    if (at >= 0) { keep.add(at); stack.push([a, at], [at, b]) }
  }
  return [...keep].sort((a, b) => a - b)
}
const turn = (a: Point, b: Point, c: Point) => {
  const t = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x)
  return Math.abs(Math.atan2(Math.sin(t), Math.cos(t))) * 180 / Math.PI
}

type Line = { x: number; y: number; dx: number; dy: number }
/** Total least squares through the middle of a side, so rounded corners do not tilt the wall. */
function fit(points: readonly Point[]): Line {
  const trim = points.length > 6 ? Math.floor(points.length * .12) : 0
  const p = points.slice(trim, points.length - trim)
  const x = p.reduce((s, q) => s + q.x, 0) / p.length, y = p.reduce((s, q) => s + q.y, 0) / p.length
  let sxx = 0, syy = 0, sxy = 0
  for (const q of p) { sxx += (q.x - x) ** 2; syy += (q.y - y) ** 2; sxy += (q.x - x) * (q.y - y) }
  const a = .5 * Math.atan2(2 * sxy, sxx - syy)
  return { x, y, dx: Math.cos(a), dy: Math.sin(a) }
}
/** Snap a wall heading to 0/90 (and optionally 45) only when it is already close: deliberate diagonals survive. */
function snapHeading(line: Line, o: SmartPrefs): Line {
  if (!o.snap || !o.angle || o.free) return line
  const deg = Math.atan2(line.dy, line.dx) * 180 / Math.PI
  const near = (step: number, tol: number) => { const s = Math.round(deg / step) * step; return Math.abs(deg - s) <= tol ? s : null }
  const s = near(90, 8 + o.sensitivity * 3) ?? (o.angle45 ? near(45, 3 + o.sensitivity * 2) : null)
  if (s === null) return line
  const r = s * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r)
  return { ...line, dx: Math.abs(c) < 1e-9 ? 0 : c, dy: Math.abs(sn) < 1e-9 ? 0 : sn }
}
function meet(a: Line, b: Line): Point | null {
  const det = a.dx * b.dy - a.dy * b.dx
  if (Math.abs(det) < .17) return null
  const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / det
  return { x: a.x + a.dx * t, y: a.y + a.dy * t }
}

/** Drop vertices that do not turn, and stubs shorter than `min`. Keeps the ends of an open path. */
export function cleanCorners(pts: Point[], closed: boolean, min: number, minTurn = 18): Point[] {
  const out = pts.slice()
  for (let changed = true; changed && out.length > (closed ? 3 : 2);) {
    changed = false
    for (let i = closed ? 0 : 1; i < (closed ? out.length : out.length - 1); i++) {
      const n = out.length, a = out[(i + n - 1) % n], b = out[i], c = out[(i + 1) % n]
      if (turn(a, b, c) < minTurn || dist(a, b) < min) { out.splice(i, 1); changed = true; break }
    }
  }
  return out
}

/** Snap nearly equal x (or y) values to one shared value, so opposite arms of a U line up and axis walls stay exact. */
function alignAxes(pts: Point[], targets: Point[], tol: number): Point[] {
  const out = pts.map(p => ({ ...p }))
  for (const k of ['x', 'y'] as const) {
    const fixed = targets.map(t => t[k])
    const order = out.map((_, i) => i).sort((a, b) => out[a][k] - out[b][k])
    for (let i = 0; i < order.length;) {
      let j = i + 1
      while (j < order.length && out[order[j]][k] - out[order[j - 1]][k] <= tol) j++
      const group = order.slice(i, j)
      const mean = group.reduce((s, n) => s + out[n][k], 0) / group.length
      const near = fixed.find(v => Math.abs(v - mean) <= tol)
      for (const n of group) out[n][k] = near ?? mean
      i = j
    }
  }
  return out
}

export function recognize(raw: readonly Point[], px: number, o: SmartPrefs, neighbours: Point[] = [], grid = 0): Recognized | null {
  if (raw.length < 2) return null
  const total = length(raw)
  if (total < 14 * px) return null
  const pts = resample(raw, Math.max(.2, 3 * px))
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y)
  const diag = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
  // Higher sensitivity keeps smaller details.
  const eps = Math.max([14, 10, 7][o.sensitivity - 1] * px, diag * [.035, .025, .017][o.sensitivity - 1])
  const minSide = Math.max(14 * px, diag * [.09, .065, .04][o.sensitivity - 1])

  // A nearly closed outline: the ends meet, or one end runs a little past the other.
  const gap = Math.max(28 * px, Math.min(diag * .16, 70 * px))
  let closed = false, path = pts
  if (total > 3 * gap) {
    let best = gap, from = -1, to = -1
    const head = Math.ceil(pts.length * .12), tail = Math.floor(pts.length * .88)
    for (let i = 0; i < head; i++) for (let j = tail; j < pts.length; j++) {
      const d = dist(pts[i], pts[j])
      if (d < best) { best = d; from = i; to = j }
    }
    if (from >= 0) { closed = true; path = pts.slice(from, to + 1) }
  }

  let idx = simplify(path, eps)
  if (closed) {
    // Restart the loop at a real corner so the seam is not treated as one.
    const far = path.reduce((b, p, i) => dist(p, path[0]) > dist(path[b], path[0]) ? i : b, 0)
    path = [...path.slice(far), ...path.slice(0, far + 1)]
    idx = simplify(path, eps)
  }
  const corners = closed ? idx.slice(0, -1) : idx
  const kept = cleanCorners(corners.map(i => path[i]), closed, minSide, 20)
  if (kept.length < (closed ? 3 : 2)) return null
  const at = kept.map(p => path.indexOf(p))
  const sides = closed ? kept.length : kept.length - 1
  let lines = Array.from({ length: sides }, (_, i) => {
    const a = at[i], b = at[(i + 1) % kept.length]
    const run = b > a ? path.slice(a, b + 1) : [...path.slice(a), ...path.slice(1, b + 1)]
    return snapHeading(fit(run), o)
  })
  const corner = (i: number, before: Line, after: Line) => {
    const p = meet(before, after)
    return p && dist(p, kept[i]) < Math.max(minSide * 2, eps * 4) ? p : kept[i]
  }
  const project = (p: Point, l: Line) => { const t = (p.x - l.x) * l.dx + (p.y - l.y) * l.dy; return { x: l.x + l.dx * t, y: l.y + l.dy * t } }
  let out = kept.map((p, i) => {
    if (closed) return corner(i, lines[(i + sides - 1) % sides], lines[i])
    if (i === 0) return project(p, lines[0])
    if (i === kept.length - 1) return project(p, lines[sides - 1])
    return corner(i, lines[i - 1], lines[i])
  })
  out = cleanCorners(out, closed, minSide * .6, 8)
  if (o.snap && !o.free) out = alignAxes(out, neighbours, Math.max(8 * px, diag * .02))
  const round = grid > 0 ? grid : 1
  out = out.map(p => ({ x: tidy(Math.round(p.x / round) * round), y: tidy(Math.round(p.y / round) * round) }))
  out = out.filter((p, i) => !i || dist(p, out[i - 1]) > .5)
  if (closed && out.length > 1 && dist(out[0], out[out.length - 1]) <= .5) out.pop()

  // How far the clean result strays from what was drawn decides whether to trust it.
  const n = closed ? out.length : out.length - 1
  const stray = path.reduce((m, q) => Math.max(m, Math.min(...Array.from({ length: n }, (_, i) => toSegment(q, out[i], out[(i + 1) % out.length])))), 0)
  const valid = closed ? !boundaryIssue(out) : out.length >= 2
  if (!valid) return null
  return { pts: out, closed, certain: stray <= Math.max(eps * 2.5, diag * .09) && out.length <= 24 }
}

/** Walls are numbered clockwise on screen, starting with the one leaving the top-left corner. */
function fromTopLeft(pts: Point[]): Point[] {
  const list = shoelace(pts) < 0 ? [...pts].reverse() : pts
  const top = Math.min(...list.map(p => p.y))
  const first = list.reduce((best, p, i) => p.y - top < 1 && (list[best].y - top >= 1 || p.x < list[best].x) ? i : best, 0)
  return [...list.slice(first), ...list.slice(0, first)]
}

const isOpenPath = (e: Doc['entities'][number]): e is Poly => e.kind === 'poly' && !e.closed && !e.locked && !e.me.some(Boolean) && (e.role === 'custom' || e.role === 'wall')

/** Attach a recognized open path to open paths that share an endpoint with it, closing the room when both ends meet. */
export function joinStroke(doc: Doc, shape: Recognized, tol: number): { pts: Point[]; closed: boolean; used: string[] } {
  if (shape.closed) return { ...shape, used: [] }
  let pts = shape.pts.slice()
  const used: string[] = []
  for (let found = true; found;) {
    found = false
    for (const e of doc.entities) {
      if (!isOpenPath(e) || used.includes(e.id)) continue
      const a = e.pts[0], b = e.pts[e.pts.length - 1], s = pts[0], t = pts[pts.length - 1]
      let next: Point[] | null = null
      if (dist(b, s) <= tol) next = weld(e.pts, pts)
      else if (dist(a, s) <= tol) next = weld(e.pts.slice().reverse(), pts)
      else if (dist(a, t) <= tol) next = weld(pts, e.pts)
      else if (dist(b, t) <= tol) next = weld(pts, e.pts.slice().reverse())
      if (next) { pts = next; used.push(e.id); found = true; break }
    }
  }
  const closed = pts.length > 3 && dist(pts[0], pts[pts.length - 1]) <= tol
  if (closed) pts = closeLoop(pts)
  const clean = cleanCorners(pts, closed, 1, 6)
  if (closed && boundaryIssue(clean)) return { pts: cleanCorners(shape.pts, false, 1, 6), closed: false, used: [] }
  return { pts: clean, closed, used }
}
/** Make two nearly coincident ends one corner, keeping axis walls on either side exactly axis aligned. */
function weldPoint(before: Point, p: Point, q: Point, after: Point): Point {
  const axis = (a: Point, b: Point) => Math.abs(a.x - b.x) < .01 ? 'v' : Math.abs(a.y - b.y) < .01 ? 'h' : ''
  const u = axis(before, p), v = axis(q, after)
  return {
    x: u === 'v' ? p.x : v === 'v' ? q.x : u === 'h' ? q.x : v === 'h' ? p.x : (p.x + q.x) / 2,
    y: u === 'h' ? p.y : v === 'h' ? q.y : u === 'v' ? q.y : v === 'v' ? p.y : (p.y + q.y) / 2,
  }
}
function weld(first: Point[], second: Point[]): Point[] {
  const m = weldPoint(first[first.length - 2], first[first.length - 1], second[0], second[1])
  return [...first.slice(0, -1), m, ...second.slice(1)]
}
function closeLoop(pts: Point[]): Point[] {
  const n = pts.length
  const m = weldPoint(pts[n - 2], pts[n - 1], pts[0], pts[1])
  return [m, ...pts.slice(1, -1)]
}

export type StrokeResult = { doc: Doc; id: string; note: string; room: boolean } | null

/** Recognize one stroke and add the result to the document. One stroke is one undo step. */
export function applyStroke(doc: Doc, raw: Point[], px: number, o: SmartPrefs, grid = 0): StrokeResult {
  const neighbours = o.snap ? doc.entities.flatMap(e => e.kind === 'poly' ? e.pts : e.kind === 'rect' ? [{ x: e.x, y: e.y }, { x: e.x + e.w, y: e.y + e.d }] : []) : []
  const shape = o.recognize ? recognize(raw, px, o, neighbours, grid) : null
  if (!shape || !shape.certain) {
    if (length(raw) < 14 * px) return null
    const id = newPoly([], false).id
    const free = { kind: 'free' as const, id, name: `Sketch ${doc.entities.length + 1}`, role: 'annotation' as const, pts: simplify(raw, 2 * px).map(i => ({ x: tidy(raw[i].x), y: tidy(raw[i].y) })), width: 2 }
    return { doc: { ...doc, updated: Date.now(), entities: [...doc.entities, free] }, id, room: false, note: o.recognize ? 'Shape not recognised. Your sketch was kept; Undo and draw it again, or use Line.' : 'Sketch added' }
  }
  const joined = o.snap ? joinStroke(doc, shape, Math.max(28 * px, 4)) : { ...shape, used: [] }
  const rest = doc.entities.filter(e => !joined.used.includes(e.id))
  const centre = joined.pts.reduce((s, p) => ({ x: s.x + p.x / joined.pts.length, y: s.y + p.y / joined.pts.length }), { x: 0, y: 0 })
  const insideRoom = rest.some(e => e.role === 'room' && (e.kind === 'poly' ? e.closed && pointInPolygon(centre, e.pts) : e.kind === 'rect' && centre.x > e.x && centre.x < e.x + e.w && centre.y > e.y && centre.y < e.y + e.d))
  const room = joined.closed && !insideRoom
  const count = rest.filter(e => e.kind !== 'door' && e.kind !== 'window').length + 1
  const rooms = rest.filter(e => e.role === 'room').length
  const made = newPoly(joined.closed ? fromTopLeft(joined.pts) : joined.pts, joined.closed, room ? 'room' : joined.closed ? 'furniture' : 'custom', room ? (rooms ? `Room ${rooms + 1}` : 'Room') : joined.closed ? `Object ${count}` : `Wall line ${count}`)
  if (room) made.h = 280
  return { doc: { ...doc, updated: Date.now(), entities: [...rest, made] }, id: made.id, room, note: room ? 'Room outline snapped. Tap Quick Measure to enter real sizes.' : joined.closed ? 'Shape snapped' : 'Line snapped. Keep drawing from its end to close a room.' }
}

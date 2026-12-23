/**
 * Smart Draw: turns a rough pointer stroke into clean, editable polyline geometry. Pure, no DOM.
 * All coordinates are centimetres; `px` is the size of one screen pixel in cm (1 / zoom), so every
 * tolerance matches what the person saw while drawing, at any zoom level.
 */
import { corners, newPoly, shoelace, tidy, tidyPt, type Doc, type Meas, type Point, type Poly } from './model'
import { boundaryIssue } from '../roomBoundary'
import { closestOnSegment } from './geom'
import { detectRooms } from '../apartment/detect'
import { openingGeometry } from './ops'
import { containsShape, edgesOf, interiorOverlap, planarFaces, snapToOutlines, type Segment } from '../apartment/walls'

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

type Outline = { id: string; name: string; pts: Point[] }
/** Every closed room Generate 3D would see, including outlines saved as "custom". */
const roomOutlines = (doc: Doc): Outline[] => detectRooms(doc).rooms.filter(r => !r.lines).map(r => ({ id: r.entity, name: r.name, pts: r.pts }))
const snapToRooms = (p: Point, rooms: Outline[], tol: number, from?: Point) => tidyPt(snapToOutlines(p, rooms.map(r => r.pts), tol, from))

/** Next unused "Room", "Room 2", ... */
function roomName(taken: Set<string>): string {
  let n = 1, name = 'Room'
  while (taken.has(name)) name = `Room ${++n}`
  taken.add(name)
  return name
}
/** Rooms closed by an open path running between the walls of existing rooms (and other loose wall lines). */
function closeAgainstRooms(path: Point[], rooms: Outline[], lines: Poly[]) {
  const segments: Segment[] = [
    ...rooms.flatMap(r => edgesOf(r.pts).map(e => ({ a: e.a, b: e.b, src: '' }))),
    ...path.slice(1).map((b, i) => ({ a: path[i], b, src: 'stroke' })),
    ...lines.flatMap(l => l.pts.slice(1).map((b, i) => ({ a: l.pts[i], b, src: l.id }))),
  ]
  return planarFaces(segments).flatMap(f => {
    if (!f.srcs.some(s => s.includes('stroke'))) return []
    const pts = cleanCorners(f.pts, true, .5, 1)
    if (boundaryIssue(pts) || Math.abs(shoelace(pts)) / 2 < 5000 || rooms.some(r => interiorOverlap(r.pts, pts))) return []
    return [{ pts: fromTopLeft(pts), used: f.srcs.flat().filter(s => s && s !== 'stroke') }]
  })
}

/** Recognize one stroke and add the result to the document. One stroke is one undo step. */
export function applyStroke(doc: Doc, raw: Point[], px: number, o: SmartPrefs, grid = 0): StrokeResult {
  const neighbours = o.snap ? doc.entities.flatMap(e => e.kind === 'poly' ? e.pts : e.kind === 'rect' ? corners(e) : []) : []
  const shape = o.recognize ? recognize(raw, px, o, neighbours, grid) : null
  if (!shape || !shape.certain) {
    if (length(raw) < 14 * px) return null
    const id = newPoly([], false).id
    const free = { kind: 'free' as const, id, name: `Sketch ${doc.entities.length + 1}`, role: 'annotation' as const, pts: simplify(raw, 2 * px).map(i => ({ x: tidy(raw[i].x), y: tidy(raw[i].y) })), width: 2 }
    return { doc: { ...doc, updated: Date.now(), entities: [...doc.entities, free] }, id, room: false, note: o.recognize ? 'Shape not recognised. Your sketch was kept; Undo and draw it again, or use Line.' : 'Sketch added' }
  }
  const joined = o.snap ? joinStroke(doc, shape, Math.max(28 * px, 4)) : { ...shape, used: [] as string[] }
  const rest = doc.entities.filter(e => !joined.used.includes(e.id))
  const rooms = roomOutlines(doc)
  const snapTol = Math.min(35, Math.max(6, 16 * px)), snapping = o.snap && !o.free
  const count = rest.filter(e => e.kind !== 'door' && e.kind !== 'window').length + 1
  const taken = new Set([...rooms.map(r => r.name), ...rest.filter(e => e.role === 'room').map(e => e.name)])
  const add = (made: Poly[], note: string, room: boolean, keep = rest): StrokeResult =>
    ({ doc: { ...doc, updated: Date.now(), entities: [...keep, ...made] }, id: made[0].id, room, note })
  const newRoom = (pts: Point[]) => ({ ...newPoly(pts, true, 'room', roomName(taken)), h: 280 })
  const roomNote = 'Room outline snapped. Tap Quick Measure to enter real sizes.'

  if (joined.closed) {
    let pts = joined.pts
    const object = () => add([newPoly(fromTopLeft(pts), true, 'furniture', `Object ${count}`)], 'Shape snapped', false)
    if (rooms.some(r => containsShape(r.pts, pts, snapTol))) return object()
    if (snapping) {
      const snapped = cleanCorners(pts.map(p => snapToRooms(p, rooms, snapTol)), true, 1, 3)
      if (snapped.length > 2 && !boundaryIssue(snapped)) pts = snapped
    }
    if (rooms.some(r => containsShape(r.pts, pts))) return object()
    const over = rooms.find(r => interiorOverlap(r.pts, pts))
    if (!over) return add([newRoom(fromTopLeft(pts))], roomNote, true)
    if (Math.abs(shoelace(pts)) / 2 < 15000) return object()
    return add([newPoly(fromTopLeft(pts), true, 'custom', `Outline ${count}`)], `This outline overlaps ${over.name}, so it is not a room yet. Move it until they only share walls, or Undo and redraw it.`, false)
  }

  let pts = joined.pts
  if (snapping && rooms.length) {
    const last = pts.length - 1
    pts = pts.map((p, i) => i === 0 ? snapToRooms(p, rooms, snapTol, pts[1]) : i === last ? snapToRooms(p, rooms, snapTol, pts[last - 1]) : snapToRooms(p, rooms, snapTol))
    pts = pts.filter((p, i) => !i || dist(p, pts[i - 1]) > .5)
    if (pts.length < 2) pts = joined.pts
  }
  if (o.snap && rooms.length) {
    const lines = rest.filter((e): e is Poly => isOpenPath(e))
    const faces = closeAgainstRooms(pts, rooms, lines)
    if (faces.length) {
      const used = new Set(faces.flatMap(f => f.used))
      // Measured stroke segments keep their readings.
      const measured = doc.entities.flatMap(e => e.kind === 'poly' && !e.closed ? e.pts.slice(1).map((b, i) => ({ a: e.pts[i], b, me: e.me[i] })) : [])
      const made = faces.map(f => {
        const room = newRoom(f.pts)
        room.me = room.pts.map((a, i): Meas | null => { const b = room.pts[(i + 1) % room.pts.length]; return measured.find(m => m.me && (dist(m.a, a) < 1 && dist(m.b, b) < 1 || dist(m.a, b) < 1 && dist(m.b, a) < 1))?.me ?? null })
        return room
      })
      // A wall line is absorbed only when all of it, and every door or window on it, now belongs to a room.
      const outlines = [...rooms.map(r => r.pts), ...made.map(r => r.pts)]
      const onWall = (p: Point) => outlines.some(o => edgesOf(o).some(e => closestOnSegment(p, e.a, e.b).d <= 1))
      const rehosted = new Map<string, Doc['entities'][number]>()
      const absorbed = new Set([...used, ...joined.used].filter(id => {
        const line = doc.entities.find(e => e.id === id)
        if (!line || line.kind !== 'poly' || !line.pts.every((b, i) => !i || [0, .5, 1].every(t => onWall({ x: line.pts[i - 1].x + (b.x - line.pts[i - 1].x) * t, y: line.pts[i - 1].y + (b.y - line.pts[i - 1].y) * t })))) return false
        return doc.entities.every(op => {
          if (op.kind !== 'door' && op.kind !== 'window' || op.host !== id) return true
          const g = openingGeometry(doc, op)
          for (const room of made) for (const [side, e] of edgesOf(room.pts).entries()) {
            if (!g || closestOnSegment(g.a, e.a, e.b).d > 1 || closestOnSegment(g.b, e.a, e.b).d > 1) continue
            const s = dist(e.a, g.a), t = dist(e.a, g.b)
            rehosted.set(op.id, { ...op, host: room.id, side, offset: tidy(Math.min(s, t)), hinge: s > t ? op.hinge === 'start' ? 'end' : 'start' : op.hinge })
            return true
          }
          return false
        })
      }))
      const keep = doc.entities.filter(e => !absorbed.has(e.id)).map(e => rehosted.get(e.id) ?? e)
      return add(made, 'Room closed along the existing walls. Tap Quick Measure to enter real sizes.', true, keep)
    }
  }
  return add([newPoly(pts, false, 'custom', `Wall line ${count}`)], 'Line snapped. Keep drawing from its end to close a room.', false)
}

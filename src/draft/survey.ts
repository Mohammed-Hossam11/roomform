/**
 * Quick Measure solver. A room outline is walked wall by wall; each physical reading fixes one length.
 * Unmeasured walls are re-estimated so the outline still closes, and confirmed readings never change.
 *
 * Unknowns are the unmeasured lengths, plus the headings of walls that are not horizontal or vertical
 * (and whose angle was not entered). Each step is the smallest weighted change that closes the loop.
 * Pure, no DOM.
 */
import { meas, outlineOf, shoelace, tidy, type Doc, type Entity, type Point, type Poly, type Unit, type Meas } from './model'
import { translate, validateOpening, type Result } from './ops'
import { convertToPoly } from './edit'
import { pointInPolygon } from './geom'
import { boundaryIssue } from '../roomBoundary'
import { detectRooms, type DetectedRoom } from '../apartment/detect'
import { anchorOf, contacts, DEFAULT_TOLERANCE, edgesOf, interiorOverlap, readingsWithin } from '../apartment/walls'

export { DEFAULT_TOLERANCE }

const RAD = Math.PI / 180
type Wall = { len: number; heading: number; fixed: number | null; turnable: boolean; stiff?: boolean }

const isAxis = (heading: number) => Math.abs(Math.sin(2 * heading)) < .002

function walls(p: Poly, me: (Meas | null)[], angles: Record<number, number>): Wall[] {
  return p.pts.map((a, i) => {
    const b = p.pts[(i + 1) % p.pts.length]
    const entered = angles[i]
    const heading = entered !== undefined ? entered * RAD : Math.atan2(b.y - a.y, b.x - a.x)
    return { len: Math.hypot(b.x - a.x, b.y - a.y), heading, fixed: me[i] ? me[i]!.mm / 10 : null, turnable: entered === undefined && !isAxis(heading) }
  })
}
/** Entered angles are keyed by wall number, so an edit that renumbers or turns walls makes them stale. */
function current(p: Poly): Record<number, number> {
  return Object.fromEntries(Object.entries(p.angles ?? {}).filter(([i, degrees]) => {
    const a = p.pts[+i], b = p.pts[(+i + 1) % p.pts.length]
    if (!a) return false
    const off = Math.atan2(b.y - a.y, b.x - a.x) - degrees * RAD
    return Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < .5 * RAD
  }))
}
export const hasAngledWalls = (p: Poly) => walls(p, p.me, {}).some(w => !isAxis(w.heading))

/** Solve a*x = b for a symmetric 2x2 matrix, tolerating rank 1 (all free walls parallel). */
function solve2(a: number, b: number, c: number, u: number, v: number): [number, number] {
  const det = a * c - b * b, scale = a + c
  if (Math.abs(det) > 1e-9 * scale * scale) return [(c * u - b * v) / det, (a * v - b * u) / det]
  if (scale < 1e-12) return [0, 0]
  return [(a * u + b * v) / (scale * scale), (b * u + c * v) / (scale * scale)]
}

/** Lengths and headings that close the loop, or null when the readings cannot form this outline. */
function close(list: Wall[]): { len: number[]; heading: number[] } | null {
  const len = list.map(w => w.fixed ?? w.len), heading = list.map(w => w.heading)
  for (let step = 0; step < 60; step++) {
    let fx = 0, fy = 0
    len.forEach((l, i) => { fx += l * Math.cos(heading[i]); fy += l * Math.sin(heading[i]) })
    if (Math.hypot(fx, fy) < .001) break
    // Jacobian columns with inverse weights: long walls absorb more, angles move reluctantly.
    const cols: { i: number; angle: boolean; x: number; y: number; q: number }[] = []
    list.forEach((w, i) => {
      if (w.fixed === null) cols.push({ i, angle: false, x: Math.cos(heading[i]), y: Math.sin(heading[i]), q: w.stiff ? 1e-3 : Math.max(1, w.len) })
      if (w.turnable) cols.push({ i, angle: true, x: -len[i] * Math.sin(heading[i]), y: len[i] * Math.cos(heading[i]), q: .02 / Math.max(1, len[i]) })
    })
    let a = 0, b = 0, c = 0
    for (const k of cols) { a += k.q * k.x * k.x; b += k.q * k.x * k.y; c += k.q * k.y * k.y }
    const [u, v] = solve2(a, b, c, -fx, -fy)
    for (const k of cols) {
      const delta = k.q * (k.x * u + k.y * v)
      if (k.angle) heading[k.i] += Math.max(-.3, Math.min(.3, delta)); else len[k.i] += delta
    }
  }
  let fx = 0, fy = 0
  len.forEach((l, i) => { fx += l * Math.cos(heading[i]); fy += l * Math.sin(heading[i]) })
  if (Math.hypot(fx, fy) > .05 || len.some(l => !(l >= 1))) return null
  return { len, heading }
}
function points(p: Poly, s: { len: number[]; heading: number[] }): Point[] | null {
  let at = p.pts[0]
  const pts = s.len.map((l, i) => {
    const here = at
    at = { x: at.x + l * Math.cos(s.heading[i]), y: at.y + l * Math.sin(s.heading[i]) }
    return { x: tidy(here.x), y: tidy(here.y) }
  })
  if (boundaryIssue(pts) || Math.sign(shoelace(pts)) !== Math.sign(shoelace(p.pts))) return null
  return pts
}
/** Exact readings first. Failing that, confirmed walls may be drawn up to `tolerance` off; `me` itself is never changed. */
function solve(p: Poly, me: (Meas | null)[], angles: Record<number, number>, tolerance: number): Point[] | null {
  const list = walls(p, me, angles)
  const exact = close(list), pts = exact && points(p, exact)
  if (pts) return pts
  // Confirmed walls become very stiff unknowns, so estimated walls still take up almost all of the change.
  const loose = close(list.map(w => w.fixed === null ? w : { ...w, len: w.fixed, fixed: null, stiff: true }))
  const near = loose && points(p, loose)
  return near && readingsWithin(near, me.map(m => m && m.mm / 10), tolerance) ? near : null
}

/**
 * Walls whose length is already decided by the confirmed readings (for example the wall opposite a
 * measured wall of a rectangle). Only meaningful for walls that are not confirmed themselves.
 */
export function derivedWalls(p: Poly): Set<number> {
  const out = new Set<number>()
  if (!p.closed || !p.me.some(Boolean)) return out
  const list = walls(p, p.me, current(p))
  if (list.some(w => w.turnable)) return out
  const free = list.map((_, i) => i).filter(i => list[i].fixed === null)
  for (const k of free) {
    const dir = (i: number) => ({ x: Math.cos(list[i].heading), y: Math.sin(list[i].heading) })
    const others = free.filter(i => i !== k).map(dir)
    const u = dir(k)
    const inSpan = others.some(o => others.some(q => Math.abs(o.x * q.y - o.y * q.x) > .002)) || others.some(o => Math.abs(o.x * u.y - o.y * u.x) < .002)
    if (!inSpan) out.add(k)
  }
  return out
}

/** Fewest confirmed readings (other than `index`) that must be cleared for the outline to close again. */
function blockers(p: Poly, me: (Meas | null)[], angles: Record<number, number>, index: number, tolerance: number): number[] | null {
  const held = me.map((m, i) => m && i !== index ? i : -1).filter(i => i >= 0)
  const without = (drop: number[]) => solve(p, me.map((m, i) => drop.includes(i) ? null : m), angles, tolerance)
  for (const a of held) if (without([a])) return [a]
  for (let i = 0; i < held.length; i++) for (let j = i + 1; j < held.length; j++) if (without([held[i], held[j]])) return [held[i], held[j]]
  return held.length && without(held) ? held : null
}

const inRoom = (e: Entity, room: DetectedRoom) => { const p = anchorOf(e); return !!p && pointInPolygon(p, room.pts) }
/**
 * After one room changes shape, move the rooms sharing walls with it (rigidly, with their contents) so every shared
 * wall stays shared. Fails, naming the rooms, when they cannot all agree or would overlap.
 */
function reconnect(before: Doc, after: Doc, edited: Poly): Result {
  const rooms = detectRooms(before).rooms, self = rooms.findIndex(r => r.entity === edited.id)
  if (self < 0 || rooms.length < 2) return { ok: true, doc: after }
  const links = rooms.flatMap((a, i) => rooms.flatMap((b, j) => j > i ? contacts(a.pts, b.pts).map(c => ({ a: i, b: j, ...c })) : []))
  const joined = new Set([self])
  for (let grew = true; grew;) { grew = false; for (const l of links) if (joined.has(l.a) !== joined.has(l.b)) { joined.add(l.a); joined.add(l.b); grew = true } }
  const shapes = rooms.map((r, i) => i === self ? edited.pts : r.pts)
  const move = rooms.map(() => ({ x: 0, y: 0 }))
  const active = links.filter(l => joined.has(l.a))
  const failed = (ids: number[], why: string): Result => {
    const list = [...new Set(ids)]
    return { ok: false, ids: list.map(i => rooms[i].entity), message: `${list.map(i => rooms[i].name).join(' and ')} ${why} Check the reading, or separate the rooms before measuring.` }
  }
  const constraints: (typeof links[number] & { n: Point; need: number })[] = []
  for (const l of active) {
    const a = edgesOf(shapes[l.a])[l.i], b = edgesOf(shapes[l.b])[l.j]
    if (Math.abs(a.u.x * b.u.y - a.u.y * b.u.x) > .02) return failed([l.a, l.b], 'would no longer have parallel shared walls.')
    const n = a.out
    constraints.push({ ...l, n, need: l.gap - (n.x * (b.a.x - a.a.x) + n.y * (b.a.y - a.a.y)) })
  }
  const residual = (c: (typeof constraints)[number]) => c.need - (c.n.x * (move[c.b].x - move[c.a].x) + c.n.y * (move[c.b].y - move[c.a].y))
  // Successive projection from zero gives the smallest moves that satisfy every shared wall, loops included.
  for (let step = 0; step < 2000; step++) for (const c of constraints) {
    const free = Number(c.a !== self) + Number(c.b !== self)
    if (!free) continue
    const share = residual(c) / free
    if (c.b !== self) { move[c.b].x += c.n.x * share; move[c.b].y += c.n.y * share }
    if (c.a !== self) { move[c.a].x -= c.n.x * share; move[c.a].y -= c.n.y * share }
  }
  const wrong = constraints.filter(c => Math.abs(residual(c)) > .05)
  if (wrong.length) return failed(wrong.flatMap(c => [c.a, c.b]), 'cannot keep their shared walls with this length.')
  const placed = shapes.map((pts, i) => pts.map(p => ({ x: p.x + move[i].x, y: p.y + move[i].y })))
  for (const l of active) if (!contacts(placed[l.a], placed[l.b]).some(c => c.i === l.i && c.j === l.j)) return failed([l.a, l.b], 'would come apart.')
  for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) {
    if (interiorOverlap(placed[i], placed[j]) && !interiorOverlap(rooms[i].pts, rooms[j].pts)) return failed([i, j], 'would overlap.')
  }
  const moving = rooms.map((_, i) => i).filter(i => i !== self && Math.hypot(move[i].x, move[i].y) > 1e-3)
  if (!moving.length) return { ok: true, doc: after }
  const shift = new Map<string, number>()
  for (const i of moving) {
    const owners = [rooms[i].entity.split('#')[0], ...rooms[i].lines ?? []]
    for (const e of before.entities) {
      if (e.id === edited.id || e.kind === 'door' || e.kind === 'window') continue
      const own = owners.includes(e.id)
      const belongs = own || owners.includes(e.parent ?? '') || e.role !== 'room' && inRoom(e, rooms[i]) && !inRoom(e, rooms[self])
      if (!belongs) continue
      const other = shift.get(e.id)
      if (other !== undefined && Math.hypot(move[other].x - move[i].x, move[other].y - move[i].y) > .05) return failed([other, i], 'share a wall line that would have to move two ways.')
      if (own && e.locked) return failed([i], 'is locked and would have to move.')
      shift.set(e.id, i)
    }
  }
  return { ok: true, doc: { ...after, entities: after.entities.map(e => { const i = shift.get(e.id); return i === undefined ? e : translate(e, move[i].x, move[i].y) }) } }
}

/** For edits made elsewhere (e.g. setMeasurement): keeps the rooms sharing walls with `roomId` attached to it. */
export function keepRoomsConnected(before: Doc, after: Doc, roomId: string): Result {
  const old = before.entities.find(e => e.id === roomId), now = after.entities.find(e => e.id === roomId)
  const corners = (e?: Entity) => e && (e.kind === 'rect' || e.kind === 'poly' && e.closed) ? outlineOf(e) : null
  const a = corners(old), b = corners(now)
  if (!a || !b || a.length !== b.length) return { ok: true, doc: after }
  return reconnect(before, after, { kind: 'poly', id: roomId, name: now!.name, role: 'room', pts: b, closed: true, me: b.map(() => null) })
}

function commitPoints(doc: Doc, room: Poly, next: Poly): Result {
  const changed: Doc = { ...doc, updated: Date.now(), entities: doc.entities.map(e => e.id === room.id ? next : e) }
  const moved = reconnect(doc, changed, next)
  if (!moved.ok) return moved
  const out = moved.doc
  for (const e of out.entities) {
    if ((e.kind === 'door' || e.kind === 'window') && e.host === room.id) {
      const bad = validateOpening(out, e)
      if (bad) return { ok: false, message: `${e.name} would no longer fit in its wall. ${bad}`, ids: [e.id] }
    }
  }
  return { ok: true, doc: out }
}

/** Confirm the measured length of wall `index`. `unlock` first clears the readings that contradict it. */
export function applyReading(doc: Doc, roomId: string, index: number, mm: number, unit: Unit, unlock = false, tolerance = DEFAULT_TOLERANCE): Result {
  let room = doc.entities.find(e => e.id === roomId)
  if (room?.kind === 'rect' && room.role === 'room' && !room.locked) {
    const converted = convertToPoly(doc, roomId)
    if (converted.ok) { doc = converted.doc; room = doc.entities.find(e => e.id === roomId) }
  }
  if (!room || room.kind !== 'poly' || !room.closed) return { ok: false, message: 'Choose a closed room outline.', ids: [] }
  if (room.locked) return { ok: false, message: `${room.name} is locked. Unlock it to measure.`, ids: [room.id] }
  if (!(mm >= 10 && mm <= 1_000_000)) return { ok: false, message: 'Enter a wall length of at least 1 cm.', ids: [] }
  let me = room.pts.map((_, i) => i === index ? meas(mm, unit) : room.me[i] ?? null)
  const angles = current(room)
  let pts = solve(room, me, angles, tolerance)
  if (!pts) {
    const drop = blockers(room, me, angles, index, tolerance)
    if (drop && unlock) { me = me.map((m, i) => drop.includes(i) ? null : m); pts = solve(room, me, angles, tolerance) }
    if (!pts) {
      const which = drop?.map(i => `wall ${i + 1} (${(room.me[i]!.mm / 10).toString()} cm)`).join(' and ')
      return {
        ok: false, ids: [room.id], unlock: drop ? { entity: room.id, edges: drop } : undefined,
        message: which ? `This reading disagrees with ${which}. Re-measure, or clear that reading and apply this one.`
          : hasAngledWalls(room) ? 'These lengths cannot close the outline. Check the reading, or enter the angle of the slanted wall.'
            : 'That length would collapse or cross the outline. Check the reading.',
      }
    }
  }
  const pending = { ...room.pendingReadings }; delete pending[index]
  return commitPoints(doc, room, { ...room, pts, me, angles: Object.keys(angles).length ? angles : undefined, pendingReadings: pending, fillets: undefined })
}

/** Set the true heading of a slanted wall, in degrees clockwise from the plan's +x axis. */
export function applyWallAngle(doc: Doc, roomId: string, index: number, degrees: number, tolerance = DEFAULT_TOLERANCE): Result {
  const room = doc.entities.find(e => e.id === roomId)
  if (!room || room.kind !== 'poly' || !room.closed || room.locked) return { ok: false, message: 'Choose an unlocked closed room.', ids: [] }
  const angles = { ...current(room), [index]: degrees }
  const pts = solve(room, room.me, angles, tolerance)
  if (!pts) return { ok: false, message: 'That angle cannot close the outline with the confirmed lengths.', ids: [room.id] }
  return commitPoints(doc, room, { ...room, pts, angles, fillets: undefined })
}

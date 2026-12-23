/** Room-level helpers of the Draft workspace: what Generate 3D hands over, shared-wall rules and measuring. Pure. */
import type { Door, Project, WindowSpec } from '../model'
import { detectRooms, type DetectedRoom, type Detection, type RoomIssue } from '../apartment/detect'
import { containsShape, edgesOf, interiorOverlap, MAX_GAP } from '../apartment/walls'
import { checkClosure, planApartment, type ApartmentOptions, type ApartmentPlan, type RoomPlan } from './convert'
import { openingGeometry, setMeasurement, type Result, type Target } from './ops'
import { keepRoomsConnected } from './survey'
import { closestOnSegment } from './geom'
import { byId, newPoly, shoelace, tidy, type Doc, type Entity, type Opening, type Point, type Poly, type Unit } from './model'

export const TOLERANCES = [.05, .5, 1, 2]

const isOpening = (e: Entity): e is Opening => e.kind === 'door' || e.kind === 'window'

/* ---------- Generate 3D ---------- */
export type Scope = 'all' | 'selected'
/** "Selected room": every other room is left out, and so are the problems that belong to other drawings. */
export const excludeFor = (selected: string, found: Detection) =>
  [...new Set([...found.rooms.map(r => r.entity), ...found.issues.map(i => i.id ?? '')])].filter(id => id && id !== selected)

export type Closure = ReturnType<typeof checkClosure>
export type Build = {
  ok: boolean; reason: string; issues: RoomIssue[]
  /** Rooms whose confirmed readings disagree with their drawn outline. */
  closures: { id: string; name: string; closure: Closure }[]
  /** Set for a single room (the ordinary room hand-off). */
  single?: RoomPlan
  /** Set for two or more rooms. */
  apartment?: ApartmentPlan
}

export function buildPlan(doc: Doc, found: Detection, scope: Scope, selected: string, options: ApartmentOptions): Build {
  const exclude = scope === 'selected' ? excludeFor(selected, found) : options.exclude ?? []
  const rooms = found.rooms.filter(r => !exclude.includes(r.entity))
  const closures = rooms.flatMap(r => {
    const e = byId(doc, r.entity)
    if (e?.kind !== 'poly' || !e.closed) return []
    const closure = checkClosure(doc, e, options.tolerance)
    return closure.conflicts.length ? [{ id: e.id, name: r.name, closure }] : []
  })
  const result = planApartment(doc, { ...options, exclude })
  const fail = (reason: string): Build => ({ ok: false, reason, issues: result.issues, closures })
  if (scope === 'selected' && !rooms.length) return fail(found.rooms.length ? 'Choose a room.' : 'Mark a closed rectangle or polyline as a Room boundary.')
  if (!result.ok) return fail(result.reason)
  const doors = keepSwing(doc, result.plan.doors, result.plan.spaces)
  if (!result.single) return { ok: true, reason: '', issues: result.issues, closures, apartment: { ...result.plan, doors } }
  // `single` only knows openings drawn on this room's own outline; the plan also has the ones on a shared wall.
  const single: RoomPlan = {
    ...result.single, doors, windows: result.plan.windows,
    warnings: [...new Set([...result.single.warnings, ...result.plan.warnings])],
  }
  return { ok: true, reason: '', issues: result.issues, closures, single }
}

export type Handoff = { room: Project['room']; content: { doors: Door[]; windows: WindowSpec[]; furniture: ApartmentPlan['furniture']; annotations: ApartmentPlan['annotations'] } }
export function handoffOf(b: Build): Handoff | null {
  const p = b.single ?? b.apartment
  if (!p) return null
  const room = b.single
    ? { width: b.single.width, depth: b.single.depth, ceiling: b.single.ceiling, boundary: b.single.boundary }
    : { width: b.apartment!.width, depth: b.apartment!.depth, ceiling: b.apartment!.ceiling, spaces: b.apartment!.spaces, wallThickness: b.apartment!.thickness }
  return { room, content: { doors: p.doors, windows: p.windows, furniture: p.furniture, annotations: p.annotations } }
}

/** A door's swing is relative to its host's inward side; keep it physical when the door moves to another host. */
const opposed = (a: Point, b: Point) => a.x * b.x + a.y * b.y < 0
const flip = (swing: 'in' | 'out') => swing === 'in' ? 'out' as const : 'in' as const
function keepSwing(doc: Doc, doors: Door[], spaces: ApartmentPlan['spaces']): Door[] {
  return doors.map(door => {
    const op = byId(doc, door.id)
    const before = op && isOpening(op) ? openingGeometry(doc, op)?.normal : undefined
    const space = spaces.find(s => s.wallIds.includes(door.edge!))
    if (!before || !space) return door
    const i = space.wallIds.indexOf(door.edge!), a = space.pts[i], b = space.pts[(i + 1) % space.pts.length]
    const sign = Math.sign(shoelace(space.pts)) || 1
    return opposed(before, { x: -sign * (b.y - a.y), y: sign * (b.x - a.x) }) ? { ...door, swing: flip(door.swing) } : door
  })
}

/* ---------- shared walls ---------- */
/** Another door or window physically in the same spot, hosted by a different outline (the other side of a shared wall). */
export function openingClash(doc: Doc, op: Opening): string | null {
  const g = openingGeometry(doc, op)
  if (!g) return null
  const along = (p: Point) => (p.x - g.a.x) * g.dir.x + (p.y - g.a.y) * g.dir.y
  const off = (p: Point) => Math.abs((p.x - g.a.x) * g.dir.y - (p.y - g.a.y) * g.dir.x)
  for (const o of doc.entities) {
    if (!isOpening(o) || o.id === op.id || o.host === op.host && o.side === op.side) continue
    const h = openingGeometry(doc, o)
    if (!h || off(h.a) > MAX_GAP || off(h.b) > MAX_GAP) continue
    const shared = Math.min(op.width, Math.max(along(h.a), along(h.b))) - Math.max(0, Math.min(along(h.a), along(h.b)))
    if (shared > 1 && op.sill < o.sill + o.height - 1e-6 && o.sill < op.sill + op.height - 1e-6) return `${o.name} is already in this wall, seen from the room on the other side.`
  }
  return null
}

/** `setMeasurement`, keeping rooms that share walls with the edited one attached to it. */
export function measureConnected(doc: Doc, t: Target, mm: number, o: { unlock?: boolean; unit?: Unit } = {}): Result {
  const r = setMeasurement(doc, t, mm, o)
  if (!r.ok) return r
  if (t.kind === 'polyEdge' || t.kind === 'rectW' || t.kind === 'rectD') {
    const moved = keepRoomsConnected(doc, r.doc, t.id)
    return moved.ok ? { ...r, doc: moved.doc } : moved
  }
  if (t.kind === 'opOffset' || t.kind === 'opWidth' || t.kind === 'opRemain' || t.kind === 'opHeight' || t.kind === 'opSill') {
    const next = byId(r.doc, t.id), clash = next && isOpening(next) && openingClash(r.doc, next)
    if (clash) return { ok: false, message: clash, ids: [t.id] }
  }
  return r
}

/* ---------- rooms built from separate wall lines ---------- */
/**
 * Turns every room that exists only as separate wall lines into an ordinary room outline, so it can be
 * renamed and measured. Readings are copied; a line is removed only when all of it, with every door or
 * window on it, is now part of a room outline. Returns the id that replaces `room`.
 */
export function adoptRoom(doc: Doc, room: DetectedRoom): { doc: Doc; id: string; dropped: number } {
  if (!room.lines) return { doc, id: room.entity, dropped: 0 }
  const rooms = detectRooms(doc).rooms, built = rooms.filter(r => r.lines)
  const made = built.map(r => ({ from: r.entity, poly: { ...newPoly(r.pts, true, 'room', r.name), me: r.me, h: r.ceiling ?? 280, thickness: r.thickness } as Poly }))
  const outlines = [...rooms.filter(r => !r.lines).map(r => r.pts), ...made.map(m => m.poly.pts)]
  const onWall = (p: Point) => outlines.some(o => edgesOf(o).some(e => closestOnSegment(p, e.a, e.b).d <= 1))
  const rehosted = new Map<string, Entity>(), absorbed = new Set<string>()
  for (const id of new Set(built.flatMap(r => r.lines!))) {
    const line = byId(doc, id)
    if (line?.kind !== 'poly' || !line.pts.every((b, i) => !i || [0, .25, .5, .75, 1].every(t => onWall({ x: line.pts[i - 1].x + (b.x - line.pts[i - 1].x) * t, y: line.pts[i - 1].y + (b.y - line.pts[i - 1].y) * t })))) continue
    const moved: [string, Entity][] = []
    const all = doc.entities.filter(isOpening).filter(op => op.host === id).every(op => {
      const g = openingGeometry(doc, op)
      if (!g) return false
      for (const { poly } of made) for (const [side, e] of edgesOf(poly.pts).entries()) {
        if (closestOnSegment(g.a, e.a, e.b).d > 1 || closestOnSegment(g.b, e.a, e.b).d > 1) continue
        const s = Math.hypot(g.a.x - e.a.x, g.a.y - e.a.y), t = Math.hypot(g.b.x - e.a.x, g.b.y - e.a.y)
        const next: Opening = { ...op, host: poly.id, side, offset: tidy(Math.min(s, t)), hinge: s > t ? op.hinge === 'start' ? 'end' : 'start' : op.hinge }
        const after = openingGeometry({ ...doc, entities: [...doc.entities, poly] }, next)
        moved.push([op.id, after && opposed(g.normal, after.normal) ? { ...next, swing: flip(next.swing) } : next])
        return true
      }
      return false
    })
    if (!all) continue
    absorbed.add(id)
    for (const [k, v] of moved) rehosted.set(k, v)
  }
  const entities = [
    ...doc.entities.filter(e => !absorbed.has(e.id)).map(e => rehosted.get(e.id) ?? (e.role === 'room' && built.some(r => r.lines!.includes(e.id)) && e.kind === 'poly' && !e.closed ? { ...e, role: 'custom' as const } : e)),
    ...made.map(m => m.poly),
  ]
  // Anything pinned to a removed line goes with it, as when the line is deleted.
  const kept = (ref?: { id: string }) => !ref || !absorbed.has(ref.id)
  const dims = doc.dims.filter(d => kept(d.a) && kept(d.b)), angles = doc.angles?.filter(d => kept(d.a) && kept(d.b)), constraints = doc.constraints?.filter(d => kept(d.a) && kept(d.b))
  const dropped = doc.dims.length - dims.length + (doc.angles?.length ?? 0) - (angles?.length ?? 0) + (doc.constraints?.length ?? 0) - (constraints?.length ?? 0)
  return { doc: { ...doc, updated: Date.now(), entities, dims, angles, constraints }, id: made.find(m => m.from === room.entity)!.poly.id, dropped }
}

/** The detected room that a selection or an entity id stands for. */
export const roomOfSelection = (rooms: DetectedRoom[], ids: string[]) =>
  rooms.find(r => ids.includes(r.entity)) ?? rooms.find(r => r.lines?.some(id => ids.includes(id)))

/** A closed shape drawn outside every room, large enough to be one itself. */
export function isNewRoom(doc: Doc, pts: Point[]): boolean {
  if (doc.type !== 'room' && doc.type !== 'house') return false
  const rooms = detectRooms(doc).rooms
  if (!rooms.length) return false
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y)
  const area = Math.abs(edgesOf(pts).reduce((s, e) => s + e.a.x * e.b.y - e.b.x * e.a.y, 0)) / 2
  return area >= 15000 && Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) >= 80
    && !rooms.some(r => containsShape(r.pts, pts, 5) || interiorOverlap(r.pts, pts))
}
export function nextRoomName(doc: Doc): string {
  const taken = new Set([...detectRooms(doc).rooms.map(r => r.name), ...doc.entities.map(e => e.name)])
  let n = 1, name = 'Room'
  while (taken.has(name)) name = `Room ${++n}`
  return name
}
